import { createCliRenderer } from '@opentui/core';
import { createRoot } from '@opentui/react';
import { ForgeOrchestrator } from '../core/orchestrator.ts';

async function runSpike() {
  console.log('=== FORGE Milestone 0 Technical Spike Verification ===');
  console.log(`Runtime: ${typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' ? 'Bun' : 'Node'} | Platform: ${process.platform}/${process.arch}`);

  // 1. Verify OpenTUI Core & React exports
  console.log('[1/4] Verifying @opentui/core & @opentui/react bindings...');
  console.log(`  createCliRenderer: ${typeof createCliRenderer}, createRoot: ${typeof createRoot}`);

  // 2. Verify SQLite migrations & Orchestrator initialization
  console.log('[2/4] Verifying SQLite store & migrations...');
  const orchestrator = new ForgeOrchestrator(':memory:');
  const pkgs = orchestrator.skillRegistry.listPackages();
  console.log(`  Loaded packages: ${pkgs.map((p) => `${p.manifest.name}@${p.manifest.version} (${p.skills.size} skills)`).join(', ')}`);

  // 3. Verify AIProvider (OmniRoute probe + TestAdapter streaming)
  console.log('[3/4] Verifying AIProvider & OmniRoute discovery...');
  const discovery = await orchestrator.discoverModels();
  console.log(`  Provider: ${discovery.provider} | BaseURL: ${discovery.baseUrl} | Models: ${discovery.models.length}`);
  if (discovery.warning) {
    console.log(`  Note: ${discovery.warning}`);
  }

  // 4. Verify forge doctor (TeX / Pandoc binaries)
  console.log('[4/4] Running forge doctor...');
  const report = await orchestrator.runDoctor();
  for (const chk of report.checks) {
    console.log(`  [${chk.available ? 'OK' : 'MISSING'}] ${chk.name}: ${chk.version ?? chk.path ?? chk.installHint ?? 'not found'}`);
  }

  orchestrator.close();
  console.log('=== Spike verification complete ===');
}

runSpike().catch((err) => {
  console.error('Spike verification failed:', err);
  process.exit(1);
});
