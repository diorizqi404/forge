import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { TestAIProvider } from '../ai/test-provider.ts';
import { ForgeOrchestrator } from '../orchestrator.ts';
import { SkillRegistry, SkillValidationError } from '../skills/registry.ts';
import { ToolPermissionError } from '../tools/registry.ts';

function withTempWorkspace<T>(fn: (tmpDir: string) => Promise<T>): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-wf-test-'));
  const prevHome = process.env.FORGE_HOME;
  const prevRoot = process.env.FORGE_WORKSPACE_ROOT;
  process.env.FORGE_HOME = path.join(tmpDir, '.forge');
  process.env.FORGE_WORKSPACE_ROOT = path.join(tmpDir, 'workspaces');

  return fn(tmpDir).finally(() => {
    if (prevHome === undefined) delete process.env.FORGE_HOME;
    else process.env.FORGE_HOME = prevHome;
    if (prevRoot === undefined) delete process.env.FORGE_WORKSPACE_ROOT;
    else process.env.FORGE_WORKSPACE_ROOT = prevRoot;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
}

test('rejects invalid skill package manifest via Zod validation', async () => {
  await withTempWorkspace(async (tmpDir) => {
    const badPkg = path.join(tmpDir, 'bad-pkg');
    fs.mkdirSync(badPkg, { recursive: true });
    fs.writeFileSync(path.join(badPkg, 'package.yaml'), 'name: INVALID NAME!\n', 'utf8');
    const reg = new SkillRegistry();
    assert.throws(() => reg.loadPackageFromDir(badPkg), SkillValidationError);
  });
});

test('rejects mutating tool execution without explicit approval', async () => {
  await withTempWorkspace(async () => {
    const orch = new ForgeOrchestrator();
    try {
      const proj = orch.createProject({
        slug: 'tool-gate-proj',
        defaultModel: 'test-adapter/reasoning-preview',
      });
      await assert.rejects(
        () =>
          orch.toolRegistry.invoke(
            'project_file_write',
            { project: proj, store: orch.store, approved: false },
            { relativePath: 'artifacts/proposal/unapproved.md', content: 'blocked' },
          ),
        ToolPermissionError,
      );
      assert.equal(
        fs.existsSync(path.join(proj.rootPath, 'artifacts/proposal/unapproved.md')),
        false,
      );
    } finally {
      orch.close();
    }
  });
});

test('workflow engine supports pause/resume, step retry preserving attempts, rejection safety, and downstream invalidation on rerun', async () => {
  await withTempWorkspace(async () => {
    const orch = new ForgeOrchestrator();
    try {
      orch.updateGlobalSettings({ use_test_adapter: true, default_model: 'test-adapter/reasoning-preview' });
      const proj = orch.createProject({
        slug: 'wf-engine-proj',
        defaultModel: 'test-adapter/reasoning-preview',
      });
      await orch.ingestFile(proj, {
        filename: 'brief.md',
        contentBuffer: Buffer.from('# Brief\nOffline clinic telemetry.', 'utf8'),
      });

      const init = orch.workflowEngine.initRun({
        project: proj,
        packageName: 'proposal',
        workflowName: 'standard-proposal',
        globalSettings: orch.getGlobalSettings(),
      });

      // 1. Simulate failure on `research` step (step 2)
      const provider = new TestAIProvider();
      const failedState = await orch.workflowEngine.runUntilBlocked({
        project: proj,
        runId: init.run.id,
        packageName: 'proposal',
        workflowName: 'standard-proposal',
        aiProvider: provider,
        globalSettings: orch.getGlobalSettings(),
        failStepOnce: 'research',
      });
      assert.equal(failedState.run.status, 'failed');
      assert.equal(failedState.steps.find((s) => s.stepId === 'rulebook_analysis')?.status, 'succeeded');
      assert.equal(failedState.steps.find((s) => s.stepId === 'research')?.status, 'failed');

      // 2. Retry `research` -> pauses at `idea_approval` gate without rerunning `rulebook_analysis`
      orch.workflowEngine.retryStep(proj, init.run.id, 'research');
      const gateState = await orch.workflowEngine.runUntilBlocked({
        project: proj,
        runId: init.run.id,
        packageName: 'proposal',
        workflowName: 'standard-proposal',
        aiProvider: provider,
        globalSettings: orch.getGlobalSettings(),
      });
      assert.equal(gateState.run.status, 'awaiting_approval');
      assert.equal(gateState.pendingApprovals.length, 1);

      const rbAttempts = orch.store.listStepAttempts(init.run.id, proj.id, 'rulebook_analysis');
      const researchAttempts = orch.store.listStepAttempts(init.run.id, proj.id, 'research');
      assert.equal(rbAttempts.length, 1);
      assert.equal(researchAttempts.length, 2);

      // 3. Reject approval -> verify canonical knowledge/approved-idea.md was NOT written!
      const approvalId = gateState.pendingApprovals[0].id;
      const rejectedState = await orch.workflowEngine.resolveApprovalAndContinue({
        project: proj,
        approvalId,
        decision: 'reject',
        rationale: 'Need more ideation depth',
        aiProvider: provider,
        globalSettings: orch.getGlobalSettings(),
      });
      assert.equal(rejectedState?.run.status, 'cancelled');
      assert.equal(fs.existsSync(path.join(proj.rootPath, 'knowledge/approved-idea.md')), false);

      // 4. Rerun `ideation` -> invalidates ONLY downstream (`idea_approval`, `technical_architecture`, ...), keeping `rulebook_analysis` and `research` succeeded!
      const rerunRes = orch.workflowEngine.rerunStepAndInvalidateDownstream(
        proj,
        init.run.id,
        'proposal',
        'standard-proposal',
        'ideation',
      );
      assert.ok(rerunRes.invalidatedSteps.includes('idea_approval'));
      assert.ok(rerunRes.invalidatedSteps.includes('technical_architecture'));
      assert.equal(rerunRes.invalidatedSteps.includes('research'), false);
      assert.equal(
        rerunRes.state.steps.find((s) => s.stepId === 'research')?.status,
        'succeeded',
      );
    } finally {
      orch.close();
    }
  });
});
