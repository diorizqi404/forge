import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ModelSelectionRequiredError, resolveModelSelection } from '../ai/model-resolver.ts';
import { assembleContext } from '../context/context-manager.ts';
import { ForgeOrchestrator } from '../orchestrator.ts';
import { PathIsolationError, resolveProjectPath } from '../security/paths.ts';
import { redactSecrets } from '../security/redact.ts';
import type { ForgeYamlManifest, GlobalSettings } from '../types.ts';

function withTempForgeEnv<T>(fn: (tmpDir: string) => Promise<T> | T): Promise<T> | T {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-iso-test-'));
  const prevHome = process.env.FORGE_HOME;
  const prevRoot = process.env.FORGE_WORKSPACE_ROOT;
  process.env.FORGE_HOME = path.join(tmpDir, '.forge');
  process.env.FORGE_WORKSPACE_ROOT = path.join(tmpDir, 'workspaces');

  const cleanup = () => {
    if (prevHome === undefined) delete process.env.FORGE_HOME;
    else process.env.FORGE_HOME = prevHome;
    if (prevRoot === undefined) delete process.env.FORGE_WORKSPACE_ROOT;
    else process.env.FORGE_WORKSPACE_ROOT = prevRoot;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  try {
    const res = fn(tmpDir);
    if (res instanceof Promise) {
      return res.finally(cleanup);
    }
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

test('blocks path traversal, absolute paths, and symlink escapes outside project root', () =>
  withTempForgeEnv((tmpDir) => {
    const projectRoot = path.join(tmpDir, 'workspaces', 'proj-a');
    const outsideFile = path.join(tmpDir, 'secret-outside.txt');
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.writeFileSync(outsideFile, 'TOP_SECRET', 'utf8');

    assert.throws(() => resolveProjectPath(projectRoot, '../secret-outside.txt'), PathIsolationError);
    assert.throws(() => resolveProjectPath(projectRoot, '/etc/passwd'), PathIsolationError);

    const symlinkPath = path.join(projectRoot, 'escape-link.txt');
    fs.symlinkSync(outsideFile, symlinkPath);
    assert.throws(() => resolveProjectPath(projectRoot, 'escape-link.txt'), PathIsolationError);
  }));

test('two projects remain strictly isolated in context assembly and sessions', async () => {
  await withTempForgeEnv(async () => {
    const orch = new ForgeOrchestrator();
    try {
      const projA = orch.createProject({ slug: 'alpha-proj', name: 'Alpha' });
      const projB = orch.createProject({ slug: 'beta-proj', name: 'Beta' });

      await orch.ingestFile(projA, {
        filename: 'alpha-secret.md',
        contentBuffer: Buffer.from('ALPHA_ONLY_TOKEN_XYZ', 'utf8'),
      });
      await orch.ingestFile(projB, {
        filename: 'beta-secret.md',
        contentBuffer: Buffer.from('BETA_ONLY_TOKEN_999', 'utf8'),
      });

      const ctxA = assembleContext({
        project: projA,
        projectManager: orch.projectManager,
        store: orch.store,
      });
      const ctxB = assembleContext({
        project: projB,
        projectManager: orch.projectManager,
        store: orch.store,
      });

      assert.ok(ctxA.compiledSystemPrompt.includes('ALPHA_ONLY_TOKEN_XYZ'));
      assert.equal(ctxA.compiledSystemPrompt.includes('BETA_ONLY_TOKEN_999'), false);
      assert.ok(ctxB.compiledSystemPrompt.includes('BETA_ONLY_TOKEN_999'));
      assert.equal(ctxB.compiledSystemPrompt.includes('ALPHA_ONLY_TOKEN_XYZ'), false);
    } finally {
      orch.close();
    }
  });
});

test('redacts Bearer tokens, API keys, and env secrets from logs/errors', () => {
  const prevKey = process.env.OMNIROUTE_API_KEY;
  process.env.OMNIROUTE_API_KEY = 'omni-super-secret-value';
  try {
    const raw =
      'Authorization: Bearer my-jwt-secret-token-12345 failed with sk-abcdef1234567890 and omni-super-secret-value';
    const redacted = redactSecrets(raw);
    assert.equal(redacted.includes('my-jwt-secret-token-12345'), false);
    assert.equal(redacted.includes('sk-abcdef1234567890'), false);
    assert.equal(redacted.includes('omni-super-secret-value'), false);
    assert.ok(redacted.includes('[REDACTED]'));
  } finally {
    if (prevKey === undefined) delete process.env.OMNIROUTE_API_KEY;
    else process.env.OMNIROUTE_API_KEY = prevKey;
  }
});

test('resolves manual model selection in exact 5-step precedence order', () => {
  const globalSettings: GlobalSettings = {
    ai: {
      provider: 'omniroute',
      base_url: 'http://127.0.0.1:20128/v1',
      api_key_env: 'OMNIROUTE_API_KEY',
      default_model: 'global/model',
    },
    workspace: { root: '~/forge-workspaces' },
    interface: { theme: 'dark', stream: true },
    execution: {
      default_file_write: 'approval',
      default_shell_execute: 'approval',
      default_external_side_effect: 'approval',
    },
  };

  const manifest: ForgeYamlManifest = {
    schema_version: 1,
    project: { id: 'p1', name: 'P1', description: '', created_at: '2026-12-16' },
    packages: ['proposal'],
    models: {
      default: 'project/model',
      overrides: { 'proposal.research': 'step/research-model' },
    },
    context: { include: [], exclude: [] },
    permissions: { file_write: 'approval', shell_execute: 'approval', external_network: 'approval' },
  };

  assert.equal(
    resolveModelSelection({
      explicitModel: 'cli/model',
      stepKey: 'proposal.research',
      projectManifest: manifest,
      globalSettings,
    }).modelId,
    'cli/model',
  );

  assert.equal(
    resolveModelSelection({
      stepKey: 'proposal.research',
      projectManifest: manifest,
      globalSettings,
    }).modelId,
    'step/research-model',
  );

  assert.equal(
    resolveModelSelection({
      stepKey: 'proposal.ideation',
      projectManifest: manifest,
      globalSettings,
    }).modelId,
    'project/model',
  );

  assert.equal(
    resolveModelSelection({
      projectManifest: { ...manifest, models: { default: null, overrides: {} } },
      globalSettings,
    }).modelId,
    'global/model',
  );

  assert.throws(
    () =>
      resolveModelSelection({
        projectManifest: { ...manifest, models: { default: null, overrides: {} } },
        globalSettings: { ...globalSettings, ai: { ...globalSettings.ai, default_model: null } },
      }),
    ModelSelectionRequiredError,
  );
});
