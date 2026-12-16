import { ForgeOrchestrator } from '../orchestrator.ts';

export async function ensureStarterDemoProject(orchestrator: ForgeOrchestrator): Promise<void> {
  const existing = orchestrator.listProjects();
  if (existing.length > 0) {
    return;
  }

  // Enable test adapter default only if no OMNIROUTE_API_KEY and no default model configured yet
  const settings = orchestrator.getGlobalSettings();
  if (!process.env.OMNIROUTE_API_KEY && !settings.ai.default_model) {
    orchestrator.updateGlobalSettings({
      use_test_adapter: true,
      default_model: 'test-adapter/reasoning-preview',
    });
  }

  const project = orchestrator.createProject({
    slug: 'hackvidia-2027',
    name: 'Hackvidia 2027 — NusaMesh',
    description: 'Offline-first community clinic telemetry & triage coordination proposal',
    defaultModel: orchestrator.getGlobalSettings().ai.default_model ?? 'test-adapter/reasoning-preview',
  });

  const sampleRulebook = [
    '# Hackvidia 2027 Official Rulebook',
    '',
    '## Tema Kompetisi',
    'Resilient Local-First Digital Infrastructure for Communities',
    '',
    '## Kriteria Penilaian (Scoring Rubric)',
    '1. Problem Relevance & Grounded Evidence (25%)',
    '2. Technical Architecture & Feasibility (30%)',
    '3. Impact & Adoption Sustainability (25%)',
    '4. Proposal Clarity & Presentation (20%)',
    '',
    '## Struktur Bab Wajib Proposal',
    '- Ringkasan Eksekutif',
    '- Latar Belakang dan Rumusan Masalah',
    '- Solusi yang Diusulkan',
    '- Arsitektur Teknis dan Keamanan',
    '- Analisis Dampak dan Keberlanjutan',
    '',
    '## Ketentuan Format',
    '- Format pengiriman: PDF (ukuran A4, maksimum 12 halaman)',
    '- Bahasa: Bahasa Indonesia atau Inggris',
  ].join('\n');

  const sampleBrief = [
    '# Project Brief: NusaMesh',
    '',
    '## Konteks Masalah',
    'Klinik daerah dan posko tanggap darurat sering mengalami putus koneksi internet saat koordinasi logistik medis dan rujukan pasien.',
    '',
    '## Tujuan MVP',
    'Membangun node koordinasi lokal berbasis SQLite yang tetap beroperasi penuh secara luring dan melakukan sinkronisasi delta terverifikasi ketika konektivitas pulih.',
  ].join('\n');

  await orchestrator.ingestFile(project, {
    filename: 'hackvidia-rulebook.md',
    contentBuffer: Buffer.from(sampleRulebook, 'utf8'),
  });
  await orchestrator.ingestFile(project, {
    filename: 'project-brief.md',
    contentBuffer: Buffer.from(sampleBrief, 'utf8'),
  });
}
