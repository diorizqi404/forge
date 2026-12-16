import fs from 'node:fs';
import path from 'node:path';
import { resolveProjectPath } from '../security/paths.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { ApprovalRecord, ProjectRecord } from '../types.ts';

export function buildUnifiedDiffPreview(
  targetRelPath: string,
  previousContent: string | null,
  nextContent: string,
): string {
  const nextLines = nextContent.split('\n');
  if (previousContent === null) {
    const previewLines = nextLines.slice(0, 45).map((l) => `+ ${l}`);
    const suffix = nextLines.length > 45 ? `\n... (${nextLines.length - 45} more lines)` : '';
    return `--- /dev/null\n+++ ${targetRelPath}\n${previewLines.join('\n')}${suffix}`;
  }

  const prevLines = previousContent.split('\n');
  const maxLines = Math.min(Math.max(prevLines.length, nextLines.length), 60);
  const diffLines: string[] = [`--- a/${targetRelPath}`, `+++ b/${targetRelPath}`];

  for (let i = 0; i < maxLines; i++) {
    const a = prevLines[i];
    const b = nextLines[i];
    if (a === b) {
      if (a !== undefined) {
        diffLines.push(`  ${a}`);
      }
    } else {
      if (a !== undefined) {
        diffLines.push(`- ${a}`);
      }
      if (b !== undefined) {
        diffLines.push(`+ ${b}`);
      }
    }
  }
  if (Math.max(prevLines.length, nextLines.length) > 60) {
    diffLines.push('... (diff truncated for preview)');
  }
  return diffLines.join('\n');
}

export class ApprovalManager {
  constructor(private readonly store: ForgeStore) {}

  stageArtifactAndRequestApproval(input: {
    project: ProjectRecord;
    runId?: string | null;
    stepId?: string | null;
    actionType: ApprovalRecord['actionType'];
    description: string;
    reason: string;
    targetRelPath: string;
    content: string;
    mimeType?: string;
    requireApproval: boolean;
  }): { stagedPath: string; promoted: boolean; approval: ApprovalRecord | null } {
    const safeId = `${input.runId ?? 'manual'}/${input.stepId ?? 'adhoc'}`;
    const stagingRel = `.forge/staging/${safeId}/${input.targetRelPath}`;
    const stagingAbs = resolveProjectPath(input.project.rootPath, stagingRel);
    fs.mkdirSync(path.dirname(stagingAbs), { recursive: true });
    fs.writeFileSync(stagingAbs, input.content, 'utf8');

    const targetAbs = resolveProjectPath(input.project.rootPath, input.targetRelPath);
    const existingTargetContent = fs.existsSync(targetAbs)
      ? fs.readFileSync(targetAbs, 'utf8')
      : null;

    this.store.recordArtifact({
      projectId: input.project.id,
      runId: input.runId,
      stepId: input.stepId,
      relativePath: input.targetRelPath,
      stagingPath: stagingRel,
      status: 'staged',
      content: input.content,
      mimeType: input.mimeType ?? 'text/plain',
    });

    if (!input.requireApproval) {
      fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
      fs.writeFileSync(targetAbs, input.content, 'utf8');
      this.store.updateArtifactStatus(
        input.project.id,
        input.targetRelPath,
        'promoted',
        input.runId,
      );
      return { stagedPath: stagingRel, promoted: true, approval: null };
    }

    const diffPreview = buildUnifiedDiffPreview(
      input.targetRelPath,
      existingTargetContent,
      input.content,
    );
    const approval = this.store.createApproval({
      projectId: input.project.id,
      runId: input.runId,
      stepId: input.stepId,
      actionType: existingTargetContent !== null ? 'file_overwrite' : input.actionType,
      description: input.description,
      reason: input.reason,
      targetPath: input.targetRelPath,
      stagingPath: stagingRel,
      diffPreview,
    });

    this.store.recordAuditEvent({
      projectId: input.project.id,
      eventType: 'approval.requested',
      actor: 'orchestrator',
      summary: `Approval requested for ${input.targetRelPath} (${input.actionType})`,
      metadata: { approvalId: approval.id, runId: input.runId, stepId: input.stepId },
    });

    return { stagedPath: stagingRel, promoted: false, approval };
  }

  requestGateApproval(input: {
    project: ProjectRecord;
    runId: string;
    stepId: string;
    actionType: ApprovalRecord['actionType'];
    description: string;
    reason: string;
    targetPath: string;
    preview: string;
  }): ApprovalRecord {
    const approval = this.store.createApproval({
      projectId: input.project.id,
      runId: input.runId,
      stepId: input.stepId,
      actionType: input.actionType,
      description: input.description,
      reason: input.reason,
      targetPath: input.targetPath,
      stagingPath: null,
      diffPreview: input.preview,
    });

    this.store.recordAuditEvent({
      projectId: input.project.id,
      eventType: 'approval.requested',
      actor: 'workflow-engine',
      summary: `Workflow approval gate paused at ${input.stepId}: ${input.description}`,
      metadata: { approvalId: approval.id, runId: input.runId, stepId: input.stepId },
    });

    return approval;
  }

  approve(
    project: ProjectRecord,
    approvalId: string,
    options?: { editedContent?: string; rationale?: string },
  ): ApprovalRecord {
    const approval = this.store.getApprovalById(approvalId, project.id);
    if (!approval) {
      throw new Error(`Approval "${approvalId}" not found for project "${project.slug}".`);
    }
    if (approval.status !== 'pending') {
      throw new Error(`Approval "${approvalId}" is already ${approval.status}.`);
    }

    let finalStatus: 'approved' | 'edited' = 'approved';
    if (approval.stagingPath || options?.editedContent !== undefined) {
      const targetAbs = resolveProjectPath(project.rootPath, approval.targetPath);
      let contentToWrite = options?.editedContent;
      if (contentToWrite === undefined && approval.stagingPath) {
        const stagingAbs = resolveProjectPath(project.rootPath, approval.stagingPath);
        if (fs.existsSync(stagingAbs)) {
          contentToWrite = fs.readFileSync(stagingAbs, 'utf8');
        }
      }
      if (contentToWrite !== undefined) {
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        fs.writeFileSync(targetAbs, contentToWrite, 'utf8');
        if (options?.editedContent !== undefined) {
          finalStatus = 'edited';
        }
        this.store.recordArtifact({
          projectId: project.id,
          runId: approval.runId,
          stepId: approval.stepId,
          relativePath: approval.targetPath,
          stagingPath: approval.stagingPath,
          status: 'promoted',
          content: contentToWrite,
        });
      }
    }

    const updated = this.store.decideApproval(
      approvalId,
      project.id,
      finalStatus,
      options?.rationale ?? 'Approved by user',
    );

    this.store.recordAuditEvent({
      projectId: project.id,
      eventType: `approval.${finalStatus}`,
      actor: 'user',
      summary: `Approved "${approval.targetPath}" (${approval.actionType})`,
      metadata: { approvalId, runId: approval.runId, stepId: approval.stepId },
    });

    return updated;
  }

  reject(
    project: ProjectRecord,
    approvalId: string,
    rationale?: string,
  ): ApprovalRecord {
    const approval = this.store.getApprovalById(approvalId, project.id);
    if (!approval) {
      throw new Error(`Approval "${approvalId}" not found for project "${project.slug}".`);
    }
    if (approval.status !== 'pending') {
      throw new Error(`Approval "${approvalId}" is already ${approval.status}.`);
    }

    if (approval.targetPath) {
      this.store.updateArtifactStatus(project.id, approval.targetPath, 'rejected', approval.runId);
    }

    const updated = this.store.decideApproval(
      approvalId,
      project.id,
      'rejected',
      rationale ?? 'Rejected by user',
    );

    this.store.recordAuditEvent({
      projectId: project.id,
      eventType: 'approval.rejected',
      actor: 'user',
      summary: `Rejected "${approval.targetPath}": ${rationale ?? 'No rationale provided'}`,
      metadata: { approvalId, runId: approval.runId, stepId: approval.stepId },
    });

    return updated;
  }
}
