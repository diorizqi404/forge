import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dispatchCommand } from '../commands/dispatcher.ts';
import { ForgeOrchestrator } from '../orchestrator.ts';
import { runProposalQualityChecks } from '../proposal/quality-check.ts';
import { RulebookAnalysisOutputSchema } from '../schemas.ts';

function withTempProposalEnv<T>(fn: (tmpDir: string) => Promise<T>): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-prop-test-'));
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

test('executes end-to-end Milestone 3 proposal workflow and produces modular LaTeX passing quality checks', async () => {
  await withTempProposalEnv(async () => {
    const orch = new ForgeOrchestrator();
    try {
      orch.updateGlobalSettings({
        use_test_adapter: true,
        default_model: 'test-adapter/reasoning-preview',
      });

      const created = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge new hackathon-e2e',
      });
      assert.equal(created.ok, true);
      assert.equal(created.activeProjectSlug, 'hackathon-e2e');

      const proj = orch.store.getProjectBySlug('hackathon-e2e')!;
      await orch.ingestFile(proj, {
        filename: 'rulebook.md',
        contentBuffer: Buffer.from('# Rulebook\nMax 12 pages. Rubric: Architecture 30%, Impact 25%.', 'utf8'),
      });

      // Run proposal workflow via CLI dispatcher -> pauses at idea_approval
      const run1 = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge proposal run',
        activeProjectSlug: 'hackathon-e2e',
      });
      assert.equal(run1.ok, true);
      assert.ok(run1.output.includes('AWAITING_APPROVAL'));

      // Approve idea_approval -> advances to technical_architecture (which has before_persisting_output: true)
      const approve1 = await dispatchCommand({
        orchestrator: orch,
        rawLine: '/approve',
        activeProjectSlug: 'hackathon-e2e',
      });
      assert.equal(approve1.ok, true);
      assert.ok(fs.existsSync(path.join(proj.rootPath, 'knowledge/approved-idea.md')));

      // Loop approving remaining gates until latex_compile / pandoc_export complete
      for (let i = 0; i < 6; i++) {
        const pending = orch.store.listApprovals(proj.id, 'pending');
        if (pending.length === 0) break;
        const stepRes = await dispatchCommand({
          orchestrator: orch,
          rawLine: `/approve ${pending[0].id}`,
          activeProjectSlug: 'hackathon-e2e',
        });
        assert.equal(stepRes.ok, true);
      }

      // Verify modular LaTeX files generated dynamically from rulebook analysis
      const mainTexPath = path.join(proj.rootPath, 'artifacts/proposal/proposal/main.tex');
      const preamblePath = path.join(proj.rootPath, 'artifacts/proposal/proposal/preamble.tex');
      const metadataPath = path.join(proj.rootPath, 'artifacts/proposal/proposal/metadata.tex');
      const bibPath = path.join(proj.rootPath, 'artifacts/proposal/proposal/references.bib');
      const auditPath = path.join(proj.rootPath, 'artifacts/proposal/review/rubric-audit.md');

      assert.equal(fs.existsSync(mainTexPath), true);
      assert.equal(fs.existsSync(preamblePath), true);
      assert.equal(fs.existsSync(metadataPath), true);
      assert.equal(fs.existsSync(bibPath), true);
      assert.equal(fs.existsSync(auditPath), true);

      const rbJson = RulebookAnalysisOutputSchema.parse(
        JSON.parse(
          fs.readFileSync(
            path.join(proj.rootPath, 'artifacts/proposal/rulebook-analysis.json'),
            'utf8',
          ),
        ),
      );
      const qc = runProposalQualityChecks(proj, rbJson);
      assert.equal(qc.passed, true);

      const finalState = orch.workflowEngine.getRunState(proj);
      assert.equal(finalState?.run.status, 'succeeded');
    } finally {
      orch.close();
    }
  });
});
