import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dispatchCommand } from '../commands/dispatcher.ts';
import { ForgeOrchestrator } from '../orchestrator.ts';
import { matchSkillsForPrompt } from '../skills/router.ts';
import { assertSafePublicHttpUrl, UnsafeNetworkTargetError } from '../tools/internet.ts';
import { ToolPermissionError } from '../tools/registry.ts';

function withTempForgeEnv<T>(fn: (tmpDir: string) => Promise<T>): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-eng-test-'));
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

test('discovers and validates all 8 engineering skills + 3 workflows with zero proposal duplication', async () => {
  await withTempForgeEnv(async () => {
    const orch = new ForgeOrchestrator();
    try {
      const engPkg = orch.skillRegistry.getPackage('engineering');
      assert.ok(engPkg, 'engineering package must be loaded');
      const expectedSkills = [
        'research-intelligence',
        'strategic-ideation',
        'proposal-engineering',
        'impactful-copywriting',
        'research-methodology',
        'market-business-intelligence',
        'critical-reviewer',
        'pitch-presentation-engineering',
      ];
      for (const name of expectedSkills) {
        const skill = engPkg.skills.get(name);
        assert.ok(skill, `Missing engineering skill: ${name}`);
        assert.ok((skill.triggers ?? []).length > 0, `Skill ${name} must define triggers`);
        assert.ok(skill.attribution, `Skill ${name} must document attribution`);
      }

      assert.ok(engPkg.workflows.get('full-innovation-proposal'));
      assert.ok(engPkg.workflows.get('research-validation-sprint'));
      assert.ok(engPkg.workflows.get('pitch-preparation'));

      // Verify redundant duplicate skills were removed from proposal package
      const propPkg = orch.skillRegistry.getPackage('proposal');
      assert.ok(propPkg);
      for (const removed of ['research', 'ideation', 'idea-evaluation', 'business-impact', 'judge-audit']) {
        assert.equal(propPkg.skills.has(removed), false, `Duplicate skill ${removed} must not exist in proposal`);
      }
    } finally {
      orch.close();
    }
  });
});

test('auto-routes natural prompts across all 8 engineering skills and streams skill_activated in chat', async () => {
  await withTempForgeEnv(async () => {
    const orch = new ForgeOrchestrator();
    try {
      orch.updateGlobalSettings({
        use_test_adapter: true,
        default_model: 'test-adapter/reasoning-preview',
      });

      const cases: Array<[string, string]> = [
        ['Tolong lakukan literature review dan verifikasi sumber jurnal triase luring', 'research-intelligence'],
        ['Mari brainstorming dan root cause analysis untuk masalah klinik desa', 'strategic-ideation'],
        ['Susun proposal perlombaan inovasi mahasiswa sesuai pedoman PKM', 'proposal-engineering'],
        ['Perkuat executive summary, headline, dan copywriting ringkasan proposal', 'impactful-copywriting'],
        ['Rancang metodologi penelitian, kuesioner survei, dan protokol wawancara validasi', 'research-methodology'],
        ['Hitung analisis pasar TAM SAM SOM dan peta kompetitor bisnis model ini', 'market-business-intelligence'],
        ['Lakukan critical review untuk audit kelemahan dan asumsi proposal kami', 'critical-reviewer'],
        ['Siapkan struktur pitch deck 10 slide beserta bank Q&A juri', 'pitch-presentation-engineering'],
        ['@critical-reviewer cek draf ini', 'critical-reviewer'],
      ];

      for (const [prompt, expectedSkill] of cases) {
        const routed = matchSkillsForPrompt({
          prompt,
          skillRegistry: orch.skillRegistry,
          activePackages: ['engineering', 'proposal'],
        });
        assert.equal(
          routed.primary?.skill.name,
          expectedSkill,
          `Prompt "${prompt}" routed to "${routed.primary?.skill.name}" instead of "${expectedSkill}"`,
        );
      }

      // Verify streamChat yields skill_activated + agent_tool (approval_required by default)
      const proj = orch.createProject({
        slug: 'auto-route-proj',
        defaultModel: 'test-adapter/reasoning-preview',
      });
      const session = orch.getOrCreateActiveSession(proj);

      const events: Array<{ type: string; [key: string]: unknown }> = [];
      for await (const ev of orch.streamChat({
        project: proj,
        sessionId: session.id,
        userMessage: 'Cari jurnal literature review tentang sistem triase klinik luring',
      })) {
        events.push(ev as { type: string; [key: string]: unknown });
      }

      const skillEv = events.find((e) => e.type === 'skill_activated');
      assert.ok(skillEv, 'Expected skill_activated event');
      const activated = (skillEv.skills as Array<{ name: string }>).map((s) => s.name);
      assert.ok(activated.includes('research-intelligence'));

      const toolEv = events.find((e) => e.type === 'agent_tool');
      assert.ok(toolEv, 'Expected agent_tool event');
      assert.equal(toolEv.status, 'approval_required');
      assert.ok(toolEv.approvalId);
    } finally {
      orch.close();
    }
  });
});

test('blocks SSRF targets, enforces ToolPermissionError, and executes live search after permission/approval', async () => {
  await withTempForgeEnv(async () => {
    const blockedUrls = [
      'http://127.0.0.1:3000/api/bootstrap',
      'http://localhost:8080/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/secret',
      'http://192.168.1.1/',
      'file:///etc/passwd',
    ];
    for (const url of blockedUrls) {
      await assert.rejects(() => assertSafePublicHttpUrl(url), UnsafeNetworkTargetError);
    }

    const orch = new ForgeOrchestrator();
    const originalFetch = globalThis.fetch;
    try {
      orch.updateGlobalSettings({
        use_test_adapter: true,
        default_model: 'test-adapter/reasoning-preview',
      });
      const proj = orch.createProject({
        slug: 'net-guard-proj',
        defaultModel: 'test-adapter/reasoning-preview',
      });

      // ToolRegistry must block unapproved network calls
      await assert.rejects(
        () =>
          orch.toolRegistry.invoke(
            'internet_search',
            { project: proj, store: orch.store, approved: false },
            { query: 'offline triage telemetry' },
          ),
        ToolPermissionError,
      );

      // Mock external HTTP endpoints for deterministic offline unit testing
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('openalex.org')) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 'https://openalex.org/W123',
                  doi: 'https://doi.org/10.1000/triage.2025',
                  title: 'Offline Clinic Telemetry Sync Architecture',
                  publication_year: 2025,
                  primary_location: { source: { display_name: 'Journal of Rural Health Informatics' } },
                  authorships: [{ author: { display_name: 'A. Pratama' } }],
                  abstract_inverted_index: { Offline: [0], clinic: [1], sync: [2], study: [3] },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ message: { items: [] }, RelatedTopics: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      // Update project permission via CLI command and verify chat triggers completed search
      const permRes = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge permission external_network allow',
        activeProjectSlug: 'net-guard-proj',
      });
      assert.equal(permRes.ok, true);
      assert.equal(orch.projectManager.getManifest(proj).permissions.external_network, 'allow');

      const searchCmd = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge search --scholarly "offline clinic telemetry"',
        activeProjectSlug: 'net-guard-proj',
      });
      assert.equal(searchCmd.ok, true);
      assert.ok(searchCmd.output.includes('Offline Clinic Telemetry Sync Architecture'));
      assert.ok(fs.existsSync(path.join(proj.rootPath, 'artifacts/research/last-search.md')));

      const session = orch.getOrCreateActiveSession(proj);
      const chatEvents: Array<{ type: string; status?: string; count?: number }> = [];
      for await (const ev of orch.streamChat({
        project: proj,
        sessionId: session.id,
        userMessage: 'Cari referensi jurnal tentang offline clinic telemetry',
      })) {
        chatEvents.push(ev as { type: string; status?: string; count?: number });
      }
      const completedTool = chatEvents.find((e) => e.type === 'agent_tool' && e.status === 'completed');
      assert.ok(completedTool, 'Expected completed agent_tool event when external_network is allow');
      assert.ok((completedTool.count ?? 0) >= 1);
    } finally {
      globalThis.fetch = originalFetch;
      orch.close();
    }
  });
});

test('supports standalone forge skill run and composable engineering workflow execution', async () => {
  await withTempForgeEnv(async () => {
    const orch = new ForgeOrchestrator();
    try {
      orch.updateGlobalSettings({
        use_test_adapter: true,
        default_model: 'test-adapter/reasoning-preview',
      });
      const proj = orch.createProject({
        slug: 'eng-workflow-proj',
        defaultModel: 'test-adapter/reasoning-preview',
      });
      await orch.ingestFile(proj, {
        filename: 'brief.md',
        contentBuffer: Buffer.from('# Brief\nSistem triase luring puskesmas terpencil.', 'utf8'),
      });

      // Standalone skill without persistence gate (promotes directly)
      const directRes = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge skill run strategic-ideation "Evaluasi konsep triase luring"',
        activeProjectSlug: 'eng-workflow-proj',
      });
      assert.equal(directRes.ok, true);
      assert.ok(directRes.output.includes('Saved artifact'));
      assert.equal(fs.existsSync(path.join(proj.rootPath, 'artifacts/ideation/idea-candidates.md')), true);

      // Standalone skill with persistence gate (stages & requires approval before canonical write)
      const gatedRes = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge skill run proposal-engineering "Susun draf proposal PKM NusaMesh"',
        activeProjectSlug: 'eng-workflow-proj',
      });
      assert.equal(gatedRes.ok, true);
      assert.ok(gatedRes.output.includes('Staged artifact'));
      assert.equal(fs.existsSync(path.join(proj.rootPath, 'artifacts/proposal/proposal-draft.md')), false);

      const pendingApr = orch.store.listApprovals(proj.id, 'pending')[0];
      assert.ok(pendingApr);
      const approveRes = await dispatchCommand({
        orchestrator: orch,
        rawLine: `/approve ${pendingApr.id}`,
        activeProjectSlug: 'eng-workflow-proj',
      });
      assert.equal(approveRes.ok, true);
      assert.equal(fs.existsSync(path.join(proj.rootPath, 'artifacts/proposal/proposal-draft.md')), true);

      // Composable engineering workflow
      const wfRun = await dispatchCommand({
        orchestrator: orch,
        rawLine: 'forge workflow run engineering/research-validation-sprint',
        activeProjectSlug: 'eng-workflow-proj',
      });
      assert.equal(wfRun.ok, true);
      const runState = orch.workflowEngine.getRunState(proj);
      assert.equal(runState?.run.packageName, 'engineering');
      assert.equal(runState?.run.workflowName, 'research-validation-sprint');
      assert.equal(runState?.run.status, 'succeeded');
      assert.equal(fs.existsSync(path.join(proj.rootPath, 'artifacts/review/critical-review.md')), true);
    } finally {
      orch.close();
    }
  });
});
