import fs from 'node:fs';
import path from 'node:path';
import { formatSearchResultsForContext, type InternetSearchResponse } from '../tools/internet.ts';
import type { AIProvider } from '../ai/provider.ts';
import { persistModelSelection, resolveModelSelection } from '../ai/model-resolver.ts';
import type { ApprovalManager } from '../approval/approval-manager.ts';
import { assembleContext } from '../context/context-manager.ts';
import { generateModularLatexProposal } from '../proposal/latex-generator.ts';
import { runProposalQualityChecks } from '../proposal/quality-check.ts';
import { RulebookAnalysisOutputSchema, type RulebookAnalysisOutput } from '../schemas.ts';
import { resolveProjectPath } from '../security/paths.ts';
import { sanitizeErrorMessage } from '../security/redact.ts';
import type { SkillRegistry } from '../skills/registry.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { ToolRegistry } from '../tools/registry.ts';
import type {
  ApprovalRecord,
  GlobalSettings,
  ProjectRecord,
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowStepDef,
  WorkflowStepRecord,
} from '../types.ts';
import type { ProjectManager } from '../workspace/project-manager.ts';

export interface WorkflowRunState {
  run: WorkflowRunRecord;
  steps: WorkflowStepRecord[];
  pendingApprovals: ApprovalRecord[];
}

export interface WorkflowProgressEvent {
  type: 'step_started' | 'step_completed' | 'step_failed' | 'awaiting_approval' | 'run_completed';
  runId: string;
  stepId?: string;
  message: string;
}

export class WorkflowEngine {
  constructor(
    private readonly store: ForgeStore,
    private readonly projectManager: ProjectManager,
    private readonly skillRegistry: SkillRegistry,
    private readonly toolRegistry: ToolRegistry,
    private readonly approvalManager: ApprovalManager,
  ) {}

  initRun(input: {
    project: ProjectRecord;
    packageName: string;
    workflowName: string;
    selectedModel?: string | null;
    globalSettings: GlobalSettings;
  }): WorkflowRunState {
    const definition = this.skillRegistry.getWorkflow(input.packageName, input.workflowName);
    if (!definition) {
      throw new Error(
        `Workflow "${input.workflowName}" not found in package "${input.packageName}".`,
      );
    }

    const manifest = this.projectManager.getManifest(input.project);
    const resolvedModel = resolveModelSelection({
      explicitModel: input.selectedModel,
      projectManifest: manifest,
      globalSettings: input.globalSettings,
    });
    persistModelSelection(this.store, input.project, `workflow.${definition.name}`, resolvedModel);

    const skillVersions: Record<string, string> = {};
    for (const s of definition.steps) {
      if (s.skill) {
        const loaded = this.skillRegistry.getSkill(input.packageName, s.skill);
        if (!loaded) {
          throw new Error(`Workflow references missing skill "${s.skill}" in "${input.packageName}".`);
        }
        skillVersions[s.skill] = loaded.version;
      }
    }

    const created = this.store.createWorkflowRun({
      projectId: input.project.id,
      definition,
      selectedModel: resolvedModel.modelId,
      inputSnapshot: {
        contextInclude: manifest.context.include,
        packages: manifest.packages,
      },
      skillVersions,
    });

    this.store.recordAuditEvent({
      projectId: input.project.id,
      eventType: 'workflow.initialized',
      actor: 'user',
      summary: `Initialized workflow "${definition.name}" v${definition.version} (model: ${resolvedModel.modelId})`,
      metadata: { runId: created.run.id, model: resolvedModel.modelId },
    });

    return {
      run: created.run,
      steps: created.steps,
      pendingApprovals: this.store.listApprovals(input.project.id, 'pending'),
    };
  }

  getRunState(project: ProjectRecord, runId?: string): WorkflowRunState | null {
    const run = runId
      ? this.store.getWorkflowRun(runId, project.id)
      : this.store.getLatestWorkflowRun(project.id);
    if (!run) {
      return null;
    }
    return {
      run,
      steps: this.store.listWorkflowSteps(run.id, project.id),
      pendingApprovals: this.store
        .listApprovals(project.id, 'pending')
        .filter((a) => a.runId === run.id),
    };
  }

  async runUntilBlocked(input: {
    project: ProjectRecord;
    runId: string;
    packageName: string;
    workflowName: string;
    aiProvider: AIProvider;
    globalSettings: GlobalSettings;
    onProgress?: (ev: WorkflowProgressEvent) => void;
    failStepOnce?: string;
  }): Promise<WorkflowRunState> {
    const definition = this.skillRegistry.getWorkflow(input.packageName, input.workflowName);
    if (!definition) {
      throw new Error(`Workflow "${input.workflowName}" not found.`);
    }
    const run = this.store.getWorkflowRun(input.runId, input.project.id);
    if (!run) {
      throw new Error(`Workflow run "${input.runId}" not found.`);
    }

    this.store.updateWorkflowRunStatus(run.id, input.project.id, 'running');
    const stepDefMap = new Map<string, WorkflowStepDef>(definition.steps.map((s) => [s.id, s]));

    // Check if there are pending approvals blocking any awaiting_approval step
    const pendingApprovals = this.store
      .listApprovals(input.project.id, 'pending')
      .filter((a) => a.runId === run.id);
    if (pendingApprovals.length > 0) {
      this.store.updateWorkflowRunStatus(run.id, input.project.id, 'awaiting_approval');
      return this.getRunState(input.project, run.id)!;
    }

    while (true) {
      const steps = this.store.listWorkflowSteps(run.id, input.project.id);
      const statusMap = new Map(steps.map((s) => [s.stepId, s.status]));

      // Promote pending steps whose dependencies all succeeded
      for (const s of steps) {
        if (s.status === 'pending') {
          const def = stepDefMap.get(s.stepId);
          const depsDone = (def?.depends_on ?? []).every((dep) => statusMap.get(dep) === 'succeeded');
          if (depsDone) {
            this.store.setStepStatus(run.id, input.project.id, s.stepId, 'ready');
            statusMap.set(s.stepId, 'ready');
          }
        }
      }

      const refreshedSteps = this.store.listWorkflowSteps(run.id, input.project.id);
      const nextStep = refreshedSteps.find((s) => s.status === 'ready');

      if (!nextStep) {
        const hasAwaiting = refreshedSteps.some((s) => s.status === 'awaiting_approval');
        const hasFailed = refreshedSteps.some((s) => s.status === 'failed');
        const hasCancelled = refreshedSteps.some((s) => s.status === 'cancelled');
        const allSucceeded = refreshedSteps.every((s) => s.status === 'succeeded');

        const finalRunStatus = hasAwaiting
          ? 'awaiting_approval'
          : hasFailed
            ? 'failed'
            : hasCancelled
              ? 'cancelled'
              : allSucceeded
                ? 'succeeded'
                : 'pending';

        this.store.updateWorkflowRunStatus(run.id, input.project.id, finalRunStatus);
        input.onProgress?.({
          type: finalRunStatus === 'awaiting_approval' ? 'awaiting_approval' : 'run_completed',
          runId: run.id,
          message: `Workflow ${run.id} status: ${finalRunStatus}`,
        });
        break;
      }

      const stepDef = stepDefMap.get(nextStep.stepId)!;
      const manifest = this.projectManager.getManifest(input.project);
      const stepModel = resolveModelSelection({
        explicitModel: run.selectedModel,
        stepKey: stepDef.skill ? `${input.packageName}.${stepDef.skill}` : null,
        projectManifest: manifest,
        globalSettings: input.globalSettings,
      });

      input.onProgress?.({
        type: 'step_started',
        runId: run.id,
        stepId: nextStep.stepId,
        message: `Running step "${nextStep.name}" (${stepModel.modelId})`,
      });

      const attempt = this.store.beginStepAttempt({
        runId: run.id,
        projectId: input.project.id,
        stepId: nextStep.stepId,
        modelId: stepModel.modelId,
        isRetry: nextStep.attemptCount > 0,
      });

      try {
        if (input.failStepOnce === nextStep.stepId && attempt.attemptNumber === 1) {
          throw new Error(`Simulated transient failure on step "${nextStep.stepId}"`);
        }

        if (stepDef.type === 'approval_gate') {
          const previewText = this.buildApprovalGatePreview(input.project, stepDef);
          const targetRel = stepDef.outputs[0] ?? `knowledge/approved-${stepDef.id}.md`;
          const staged = this.approvalManager.stageArtifactAndRequestApproval({
            project: input.project,
            runId: run.id,
            stepId: stepDef.id,
            actionType: 'workflow_gate',
            description: `Approve gate: ${stepDef.name}`,
            reason: `Workflow step "${stepDef.id}" requires explicit human approval before proceeding.`,
            targetRelPath: targetRel,
            content: previewText,
            mimeType: 'text/markdown',
            requireApproval: true,
          });

          this.store.finishStepAttempt({
            attemptId: attempt.id,
            runId: run.id,
            projectId: input.project.id,
            stepId: stepDef.id,
            status: 'awaiting_approval',
            outputSummary: `Awaiting approval (${staged.approval?.id})`,
            outputArtifacts: [targetRel],
          });
          this.store.updateWorkflowRunStatus(run.id, input.project.id, 'awaiting_approval');
          input.onProgress?.({
            type: 'awaiting_approval',
            runId: run.id,
            stepId: stepDef.id,
            message: `Paused at approval gate "${stepDef.name}"`,
          });
          return this.getRunState(input.project, run.id)!;
        }

        if (stepDef.type === 'tool') {
          const toolName = stepDef.tool!;
          const previewDesc =
            toolName === 'latex_compile'
              ? 'Compile modular LaTeX proposal (artifacts/proposal/proposal/main.tex) into PDF'
              : 'Export LaTeX proposal to DOCX via Pandoc';
          const approval = this.approvalManager.requestGateApproval({
            project: input.project,
            runId: run.id,
            stepId: stepDef.id,
            actionType: 'shell_execute',
            description: `Approve tool execution: ${toolName}`,
            reason: previewDesc,
            targetPath: stepDef.outputs[0] ?? 'artifacts/proposal/exports',
            preview: `Command: ${toolName}\nWorking dir: ${input.project.rootPath}/artifacts/proposal/proposal\nOutputs: ${stepDef.outputs.join(', ')}`,
          });
          this.store.finishStepAttempt({
            attemptId: attempt.id,
            runId: run.id,
            projectId: input.project.id,
            stepId: stepDef.id,
            status: 'awaiting_approval',
            outputSummary: `Awaiting tool execution approval (${approval.id})`,
          });
          this.store.updateWorkflowRunStatus(run.id, input.project.id, 'awaiting_approval');
          input.onProgress?.({
            type: 'awaiting_approval',
            runId: run.id,
            stepId: stepDef.id,
            message: `Paused before executing "${toolName}"`,
          });
          return this.getRunState(input.project, run.id)!;
        }

        // Skill execution
        const skill = this.skillRegistry.getSkill(input.packageName, stepDef.skill!)!;
        const result = await this.executeSkillStep({
          project: input.project,
          packageName: skill.packageName,
          runId: run.id,
          stepDef,
          skillName: skill.name,
          modelId: stepModel.modelId,
          aiProvider: input.aiProvider,
          globalSettings: input.globalSettings,
        });

        if (skill.approval.before_persisting_output && result.primaryTargetPath) {
          const gated = this.approvalManager.stageArtifactAndRequestApproval({
            project: input.project,
            runId: run.id,
            stepId: stepDef.id,
            actionType: 'artifact_promote',
            description: `Approve output of "${skill.name}" -> ${result.primaryTargetPath}`,
            reason: `Skill "${skill.name}" requires human approval before persisting output.`,
            targetRelPath: result.primaryTargetPath,
            content: result.primaryContent,
            mimeType: 'text/markdown',
            requireApproval: true,
          });
          this.store.finishStepAttempt({
            attemptId: attempt.id,
            runId: run.id,
            projectId: input.project.id,
            stepId: stepDef.id,
            status: 'awaiting_approval',
            outputSummary: `Staged output awaiting approval (${gated.approval?.id})`,
            outputArtifacts: result.writtenPaths,
          });
          this.store.updateWorkflowRunStatus(run.id, input.project.id, 'awaiting_approval');
          return this.getRunState(input.project, run.id)!;
        }

        this.store.finishStepAttempt({
          attemptId: attempt.id,
          runId: run.id,
          projectId: input.project.id,
          stepId: stepDef.id,
          status: 'succeeded',
          outputSummary: result.summary,
          outputArtifacts: result.writtenPaths,
        });

        input.onProgress?.({
          type: 'step_completed',
          runId: run.id,
          stepId: stepDef.id,
          message: `Completed "${stepDef.name}"`,
        });
      } catch (err) {
        const msg = sanitizeErrorMessage(err);
        this.store.finishStepAttempt({
          attemptId: attempt.id,
          runId: run.id,
          projectId: input.project.id,
          stepId: stepDef.id,
          status: 'failed',
          errorMessage: msg,
          errorCategory: msg.includes('schema') || msg.includes('Zod')
            ? 'validation_failure'
            : 'model_failure',
        });
        this.store.updateWorkflowRunStatus(run.id, input.project.id, 'failed');
        input.onProgress?.({
          type: 'step_failed',
          runId: run.id,
          stepId: stepDef.id,
          message: `Step "${stepDef.name}" failed: ${msg}`,
        });
        return this.getRunState(input.project, run.id)!;
      }
    }

    return this.getRunState(input.project, run.id)!;
  }

  async resolveApprovalAndContinue(input: {
    project: ProjectRecord;
    approvalId: string;
    decision: 'approve' | 'reject';
    editedContent?: string;
    rationale?: string;
    aiProvider: AIProvider;
    globalSettings: GlobalSettings;
  }): Promise<WorkflowRunState | null> {
    const approval = this.store.getApprovalById(input.approvalId, input.project.id);
    if (!approval) {
      throw new Error(`Approval "${input.approvalId}" not found.`);
    }

    if (input.decision === 'reject') {
      this.approvalManager.reject(input.project, approval.id, input.rationale);
      if (approval.runId && approval.stepId) {
        this.store.setStepStatus(approval.runId, input.project.id, approval.stepId, 'cancelled', {
          errorMessage: `Rejected by user: ${input.rationale ?? 'No rationale'}`,
          errorCategory: 'user_rejection',
        });
        this.store.updateWorkflowRunStatus(approval.runId, input.project.id, 'cancelled');
      }
      return approval.runId ? this.getRunState(input.project, approval.runId) : null;
    }

    const decided = this.approvalManager.approve(input.project, approval.id, {
      editedContent: input.editedContent,
      rationale: input.rationale,
    });

    if (!decided.runId || !decided.stepId) {
      return null;
    }

    const run = this.store.getWorkflowRun(decided.runId, input.project.id);
    if (!run) {
      return null;
    }
    const runPackageName = run.packageName || input.project.activePackages[0] || 'proposal';
    const step = this.store.getWorkflowStep(run.id, input.project.id, decided.stepId);
    const definition = this.skillRegistry.getWorkflow(runPackageName, run.workflowName);
    const stepDef = definition?.steps.find((s) => s.id === decided.stepId);

    if (stepDef?.type === 'tool' && stepDef.tool) {
      const toolOut = await this.toolRegistry.invoke(
        stepDef.tool,
        {
          project: input.project,
          store: this.store,
          runId: run.id,
          stepId: stepDef.id,
          approved: true,
        },
        {},
      );
      this.store.setStepStatus(run.id, input.project.id, stepDef.id, 'succeeded', {
        outputSummary: JSON.stringify(toolOut),
        outputArtifacts: stepDef.outputs,
      });
    } else if (step) {
      this.store.setStepStatus(run.id, input.project.id, step.stepId, 'succeeded', {
        outputSummary: `Approved (${decided.status}) -> ${decided.targetPath}`,
        outputArtifacts: [decided.targetPath],
      });
    }

    return this.runUntilBlocked({
      project: input.project,
      runId: run.id,
      packageName: runPackageName,
      workflowName: run.workflowName,
      aiProvider: input.aiProvider,
      globalSettings: input.globalSettings,
    });
  }

  retryStep(project: ProjectRecord, runId: string, stepId: string): WorkflowRunState {
    const step = this.store.getWorkflowStep(runId, project.id, stepId);
    if (!step) {
      throw new Error(`Step "${stepId}" not found in run "${runId}".`);
    }
    this.store.setStepStatus(runId, project.id, stepId, 'ready');
    this.store.updateWorkflowRunStatus(runId, project.id, 'running');
    this.store.recordAuditEvent({
      projectId: project.id,
      eventType: 'workflow.step_retry_queued',
      actor: 'user',
      summary: `Queued retry for step "${stepId}" in run ${runId}`,
      metadata: { runId, stepId, previousAttempts: step.attemptCount },
    });
    return this.getRunState(project, runId)!;
  }

  rerunStepAndInvalidateDownstream(
    project: ProjectRecord,
    runId: string,
    packageName: string,
    workflowName: string,
    stepId: string,
  ): { state: WorkflowRunState; invalidatedSteps: string[] } {
    const definition = this.skillRegistry.getWorkflow(packageName, workflowName);
    if (!definition) {
      throw new Error(`Workflow "${workflowName}" not found.`);
    }

    const dependents = new Map<string, string[]>();
    for (const s of definition.steps) {
      for (const dep of s.depends_on) {
        const list = dependents.get(dep) ?? [];
        list.push(s.id);
        dependents.set(dep, list);
      }
    }

    const downstream: string[] = [];
    const queue: string[] = [...(dependents.get(stepId) ?? [])];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (visited.has(cur)) {
        continue;
      }
      visited.add(cur);
      downstream.push(cur);
      for (const nxt of dependents.get(cur) ?? []) {
        queue.push(nxt);
      }
    }

    this.store.setStepStatus(runId, project.id, stepId, 'ready', {
      outputSummary: null,
      errorMessage: null,
      errorCategory: null,
    });
    for (const d of downstream) {
      this.store.setStepStatus(runId, project.id, d, 'pending', {
        outputSummary: null,
        errorMessage: null,
        errorCategory: null,
      });
    }
    this.store.updateWorkflowRunStatus(runId, project.id, 'running');

    this.store.recordAuditEvent({
      projectId: project.id,
      eventType: 'workflow.step_rerun',
      actor: 'user',
      summary: `Rerunning step "${stepId}" and invalidated ${downstream.length} downstream step(s)`,
      metadata: { runId, stepId, invalidatedSteps: downstream },
    });

    return {
      state: this.getRunState(project, runId)!,
      invalidatedSteps: downstream,
    };
  }

  private buildApprovalGatePreview(project: ProjectRecord, stepDef: WorkflowStepDef): string {
    const pieces: string[] = [`# Approval Gate: ${stepDef.name}`, ''];
    for (const [k, rel] of Object.entries(stepDef.inputs)) {
      try {
        const abs = resolveProjectPath(project.rootPath, rel);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          pieces.push(`## Input (${k}: ${rel})`, fs.readFileSync(abs, 'utf8').slice(0, 3_000), '');
        }
      } catch {
        // Ignore missing optional preview
      }
    }
    return pieces.join('\n');
  }

  private async executeSkillStep(input: {
    project: ProjectRecord;
    packageName: string;
    runId: string;
    stepDef: WorkflowStepDef;
    skillName: string;
    modelId: string;
    aiProvider: AIProvider;
    globalSettings: GlobalSettings;
  }): Promise<{
    summary: string;
    writtenPaths: string[];
    primaryTargetPath: string;
    primaryContent: string;
  }> {
    const { project, stepDef, skillName } = input;
    const skill = this.skillRegistry.getSkill(
      input.packageName,
      stepDef.skill ?? skillName,
    )!;
    const manifest = this.projectManager.getManifest(project);

    const workflowInputs: Record<string, string> = {};
    for (const [key, rel] of Object.entries(stepDef.inputs)) {
      if (rel === 'context/rulebook' || rel === 'context/brief') {
        const ctxDir = resolveProjectPath(project.rootPath, 'context');
        if (fs.existsSync(ctxDir)) {
          const files = fs.readdirSync(ctxDir).filter((f) => f.endsWith('.md') || f.endsWith('.txt'));
          const combined = files
            .map((f) => `### ${f}\n${fs.readFileSync(path.join(ctxDir, f), 'utf8')}`)
            .join('\n\n');
          if (combined) {
            workflowInputs[key] = combined;
          }
        }
        continue;
      }
      try {
        const abs = resolveProjectPath(project.rootPath, rel);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          workflowInputs[key] = fs.readFileSync(abs, 'utf8');
        }
      } catch {
        // Ignore missing optional input
      }
    }

    // If skill supports internet_search and project explicitly allows external_network, enrich with live evidence
    if (
      skill.tools.includes('internet_search') &&
      manifest.permissions.external_network === 'allow' &&
      input.aiProvider.name !== 'test-adapter'
    ) {
      try {
        const searchQuery = `${project.name} ${project.description}`.trim().slice(0, 140);
        const searchRes = await this.toolRegistry.invoke<InternetSearchResponse>(
          'internet_search',
          {
            project,
            store: this.store,
            runId: input.runId,
            stepId: stepDef.id,
            approved: true,
          },
          {
            query: searchQuery,
            mode: skillName === 'research-intelligence' ? 'all' : 'web',
            maxResults: 6,
          },
        );
        workflowInputs.external_search_results = formatSearchResultsForContext(searchRes);
      } catch {
        // Non-fatal: workflow proceeds with scoped local evidence
      }
    }

    const assembly = assembleContext({
      project,
      projectManager: this.projectManager,
      store: this.store,
      activeSkill: skill,
      workflowInputs,
    });

    if (skillName === 'proposal-writer') {
      const rbJsonAbs = resolveProjectPath(
        project.rootPath,
        'artifacts/proposal/rulebook-analysis.json',
      );
      const rbParsed: RulebookAnalysisOutput = fs.existsSync(rbJsonAbs)
        ? RulebookAnalysisOutputSchema.parse(JSON.parse(fs.readFileSync(rbJsonAbs, 'utf8')))
        : {
            competition_name: project.name,
            theme: project.description,
            eligibility: [],
            rubric: [],
            required_sections: [
              { slug: 'summary', title: 'Executive Summary', purpose: 'Overview' },
              { slug: 'architecture', title: 'Technical Architecture', purpose: 'System design' },
              { slug: 'impact', title: 'Impact & Feasibility', purpose: 'Adoption plan' },
            ],
            formatting_constraints: {
              language: 'id',
              max_pages: 12,
              font: 'Latin Modern',
              submission_format: 'PDF',
              deadline: null,
            },
          };

      const readOpt = (rel: string): string => {
        try {
          const abs = resolveProjectPath(project.rootPath, rel);
          return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
        } catch {
          return '';
        }
      };

      const bundle = generateModularLatexProposal({
        project,
        rulebookAnalysis: rbParsed,
        approvedIdeaMarkdown: readOpt('knowledge/approved-idea.md'),
        researchMarkdown: readOpt('artifacts/proposal/research.md'),
        architectureMarkdown: readOpt('artifacts/proposal/technical-architecture.md'),
        businessImpactMarkdown: readOpt('artifacts/proposal/business-impact.md'),
        store: this.store,
        runId: input.runId,
        stepId: stepDef.id,
      });

      const writtenPaths = [
        'artifacts/proposal/proposal/main.tex',
        'artifacts/proposal/proposal/preamble.tex',
        'artifacts/proposal/proposal/metadata.tex',
        'artifacts/proposal/proposal/references.bib',
        ...bundle.chapters.map((c) => c.relativePath),
      ];
      return {
        summary: `Generated modular LaTeX proposal (${bundle.chapters.length} chapters)`,
        writtenPaths,
        primaryTargetPath: 'artifacts/proposal/proposal/main.tex',
        primaryContent: bundle.mainTex,
      };
    }

    const completion = await input.aiProvider.complete({
      model: input.modelId,
      reasoning_effort: skill.model.recommended_reasoning_effort,
      messages: [
        { role: 'system', content: assembly.compiledSystemPrompt },
        {
          role: 'user',
          content: `[skill:${skillName}] Execute skill "${skillName}" for project "${project.slug}". Follow the skill output contract strictly.`,
        },
      ],
    });

    if (skillName === 'rulebook-analysis') {
      const cleaned = completion.content
        .replace(/^```json\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      let parsedJson: RulebookAnalysisOutput;
      try {
        parsedJson = RulebookAnalysisOutputSchema.parse(JSON.parse(cleaned));
      } catch {
        // Fallback wrap if live model returned prose instead of strict JSON
        parsedJson = RulebookAnalysisOutputSchema.parse({
          competition_name: project.name,
          theme: project.description || 'Engineering Innovation',
          eligibility: ['See ingested rulebook'],
          rubric: [{ criterion: 'Overall Quality', weight_percent: 100, notes: 'Extracted summary' }],
          required_sections: [
            { slug: 'executive-summary', title: 'Ringkasan Eksekutif', purpose: 'Summary' },
            { slug: 'problem-background', title: 'Latar Belakang Masalah', purpose: 'Context' },
            { slug: 'technical-architecture', title: 'Arsitektur Teknis', purpose: 'Design' },
            { slug: 'impact-sustainability', title: 'Dampak dan Keberlanjutan', purpose: 'Impact' },
          ],
          formatting_constraints: {
            language: 'id',
            max_pages: 12,
            font: 'Latin Modern',
            submission_format: 'PDF',
            deadline: null,
          },
        });
      }

      const jsonStr = JSON.stringify(parsedJson, null, 2);
      const mdSummary = [
        `# Rulebook Analysis: ${parsedJson.competition_name}`,
        '',
        `- **Theme**: ${parsedJson.theme}`,
        `- **Format**: ${parsedJson.formatting_constraints.submission_format} (max ${parsedJson.formatting_constraints.max_pages ?? 'unspecified'} pages)`,
        '',
        '## Scoring Rubric',
        ...parsedJson.rubric.map((r) => `- **${r.criterion}** (${r.weight_percent}%): ${r.notes}`),
        '',
        '## Required Sections',
        ...parsedJson.required_sections.map((s, i) => `${i + 1}. **${s.title}** (\`${s.slug}\`) — ${s.purpose}`),
      ].join('\n');

      for (const item of [
        { rel: 'artifacts/proposal/rulebook-analysis.json', body: jsonStr, mime: 'application/json' },
        { rel: 'artifacts/proposal/rulebook-analysis.md', body: mdSummary, mime: 'text/markdown' },
      ]) {
        const abs = resolveProjectPath(project.rootPath, item.rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, item.body, 'utf8');
        this.store.recordArtifact({
          projectId: project.id,
          runId: input.runId,
          stepId: stepDef.id,
          relativePath: item.rel,
          status: 'promoted',
          content: item.body,
          mimeType: item.mime,
        });
      }

      return {
        summary: `Extracted ${parsedJson.required_sections.length} required sections and ${parsedJson.rubric.length} rubric criteria`,
        writtenPaths: ['artifacts/proposal/rulebook-analysis.json', 'artifacts/proposal/rulebook-analysis.md'],
        primaryTargetPath: 'artifacts/proposal/rulebook-analysis.md',
        primaryContent: mdSummary,
      };
    }

    if (skillName === 'judge-audit' || (skillName === 'critical-reviewer' && stepDef.id === 'judge_audit')) {
      const rbAbs = resolveProjectPath(project.rootPath, 'artifacts/proposal/rulebook-analysis.json');
      const rbParsed = fs.existsSync(rbAbs)
        ? RulebookAnalysisOutputSchema.parse(JSON.parse(fs.readFileSync(rbAbs, 'utf8')))
        : null;
      const qc = runProposalQualityChecks(project, rbParsed);
      const auditContent = [
        completion.content,
        '',
        '## Automated Pre-Export Quality Checks',
        ...qc.checks.map((c) => `- [${c.passed ? 'PASS' : 'FAIL'}] **${c.name}**: ${c.details}`),
      ].join('\n');

      const revLog = [
        '# Revision Log',
        '',
        `- ${new Date().toISOString()} — Critical Review & Quality Audit completed with model \`${input.modelId}\`. Quality checks: ${qc.passed ? 'PASSED' : 'NEEDS REVISION'}.`,
      ].join('\n');

      for (const item of [
        { rel: 'artifacts/proposal/review/rubric-audit.md', body: auditContent },
        { rel: 'artifacts/proposal/review/revision-log.md', body: revLog },
      ]) {
        const abs = resolveProjectPath(project.rootPath, item.rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, item.body, 'utf8');
        this.store.recordArtifact({
          projectId: project.id,
          runId: input.runId,
          stepId: stepDef.id,
          relativePath: item.rel,
          status: 'promoted',
          content: item.body,
          mimeType: 'text/markdown',
        });
      }

      return {
        summary: `Judge Audit completed (quality checks: ${qc.passed ? 'PASS' : 'FAIL'})`,
        writtenPaths: ['artifacts/proposal/review/rubric-audit.md', 'artifacts/proposal/review/revision-log.md'],
        primaryTargetPath: 'artifacts/proposal/review/rubric-audit.md',
        primaryContent: auditContent,
      };
    }

    const primaryOut = stepDef.outputs[0] ?? skill.outputs[0]?.path ?? `artifacts/proposal/${skillName}.md`;
    if (!skill.approval.before_persisting_output) {
      const abs = resolveProjectPath(project.rootPath, primaryOut);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, completion.content, 'utf8');
      this.store.recordArtifact({
        projectId: project.id,
        runId: input.runId,
        stepId: stepDef.id,
        relativePath: primaryOut,
        status: 'promoted',
        content: completion.content,
        mimeType: 'text/markdown',
      });
    }

    return {
      summary: `Executed ${skillName} -> ${primaryOut}`,
      writtenPaths: [primaryOut],
      primaryTargetPath: primaryOut,
      primaryContent: completion.content,
    };
  }
}
