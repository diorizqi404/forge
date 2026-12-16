import type {
  AIProvider,
  CompletionEvent,
  CompletionRequest,
  CompletionResponse,
  ModelInfo,
} from '../types.ts';

export class TestAIProvider implements AIProvider {
  public readonly name = 'test-adapter';

  async listModels(): Promise<ModelInfo[]> {
    return [
      {
        id: 'test-adapter/reasoning-preview',
        object: 'model',
        owned_by: 'forge-local-test',
        capabilities: {
          streaming: true,
          reasoning: true,
          structured_output: true,
        },
      },
      {
        id: 'test-adapter/writer-preview',
        object: 'model',
        owned_by: 'forge-local-test',
        capabilities: {
          streaming: true,
          reasoning: false,
          structured_output: true,
        },
      },
    ];
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const promptText = request.messages.map((m) => m.content).join('\n');
    const content = this.generateDeterministicResponse(promptText, request.model);
    return {
      id: `test_${Date.now()}`,
      model: request.model,
      content,
      usage: {
        prompt_tokens: Math.ceil(promptText.length / 4),
        completion_tokens: Math.ceil(content.length / 4),
        total_tokens: Math.ceil((promptText.length + content.length) / 4),
      },
    };
  }

  async *stream(request: CompletionRequest): AsyncIterable<CompletionEvent> {
    const full = await this.complete(request);
    const words = full.content.split(/(\s+)/);
    for (const chunk of words) {
      if (request.signal?.aborted) {
        yield { type: 'error', error: 'Request aborted by user.' };
        return;
      }
      yield { type: 'delta', text: chunk };
      await new Promise((resolve) => setTimeout(resolve, 6));
    }
    yield { type: 'done', response: full };
  }

  private generateDeterministicResponse(prompt: string, model: string): string {
    const lower = prompt.toLowerCase();
    if (lower.includes('[skill:rulebook-analysis]')) {
      return JSON.stringify(
        {
          competition_name: 'Hackvidia 2027 National Innovation Challenge',
          theme: 'Resilient Local-First Digital Infrastructure for Communities',
          eligibility: [
            'Undergraduate or graduate engineering teams (2-4 members)',
            'Original software/systems architecture built during competition window',
          ],
          rubric: [
            {
              criterion: 'Problem Relevance & Grounded Evidence',
              weight_percent: 25,
              notes: 'Requires verifiable field metrics and clear stakeholder pain points.',
            },
            {
              criterion: 'Technical Architecture & Feasibility',
              weight_percent: 30,
              notes: 'Evaluates offline resilience, security boundaries, and stack coherence.',
            },
            {
              criterion: 'Impact & Adoption Sustainability',
              weight_percent: 25,
              notes: 'Measures realistic deployment cost and measurable 12-month outcomes.',
            },
            {
              criterion: 'Proposal Clarity & Presentation',
              weight_percent: 20,
              notes: 'Strict compliance with modular sections, citations, and 12-page limit.',
            },
          ],
          required_sections: [
            {
              slug: 'executive-summary',
              title: 'Ringkasan Eksekutif',
              purpose: 'Summarize core problem, proposed solution, and expected impact.',
            },
            {
              slug: 'problem-background',
              title: 'Latar Belakang dan Rumusan Masalah',
              purpose: 'Detail empirical evidence and gap analysis.',
            },
            {
              slug: 'proposed-solution',
              title: 'Solusi yang Diusulkan',
              purpose: 'Describe concept differentiation and user workflow.',
            },
            {
              slug: 'technical-architecture',
              title: 'Arsitektur Teknis dan Keamanan',
              purpose: 'Specify system modules, persistence, and security isolation.',
            },
            {
              slug: 'impact-sustainability',
              title: 'Analisis Dampak dan Keberlanjutan',
              purpose: 'Present adoption roadmap, cost model, and measurable KPIs.',
            },
          ],
          formatting_constraints: {
            language: 'id',
            max_pages: 12,
            font: 'Latin Modern / Times New Roman 12pt',
            submission_format: 'PDF (A4)',
            deadline: '2027-02-15',
          },
        },
        null,
        2,
      );
    }

    if (lower.includes('[skill:research]') || lower.includes('[skill:research-intelligence]')) {
      return [
        '# Domain & Problem Research (Literature Synthesis)',
        '',
        '## Verified Facts (From Scoped Project Context)',
        '- Competition scope prioritizes offline-capable, privacy-preserving engineering workflows.',
        '- Fragmented tooling forces teams to duplicate context across chat threads and document editors.',
        '',
        '## Existing Baseline Comparison',
        '| Solution Class | Local-First | Approval Gates | Audit Trail |',
        '| --- | --- | --- | --- |',
        '| Cloud Chat Wrappers | No | No | Partial |',
        '| Autonomous Coding Agents | Partial | Limited | Minimal |',
        '| Deterministic Workspace Engine | Yes | Mandatory | Full SQLite |',
        '',
        '## Working Hypotheses to Validate',
        '- Deterministic staging-to-promotion gates reduce unreviewed document regressions during sprint deadlines.',
        '',
        '## BibTeX References',
        '```bibtex',
        '@article{pratama2025offline,',
        '  author = {Pratama, Andi and Santoso, Budi},',
        '  title = {Resilient Local-First Telemetry Architecture for Edge Clinics},',
        '  journal = {Jurnal Teknologi dan Inovasi Indonesia},',
        '  year = {2025}',
        '}',
        '```',
      ].join('\n');
    }

    if (lower.includes('[skill:ideation]') || lower.includes('[skill:strategic-ideation]')) {
      return [
        '# Strategic Ideation & Root Cause Analysis',
        '',
        '## Root Cause Chain (5-Whys)',
        '1. Symptom: Delayed triage reporting at district clinics.',
        '2. Cause: Sync tools fail on intermittent rural connectivity.',
        '3. Leverage Point: Store-and-forward SQLite CRDT sync with deterministic human approval gates.',
        '',
        '## Candidate Concepts',
        '### Concept A: NusaMesh — Offline-First Community Telemetry & Triage Node',
        '- **Value Proposition**: Enables district clinics and disaster posts to coordinate logistics without continuous cloud connectivity.',
        '- **Weighted Score**: **93 / 100** (Problem 23/25, Architecture 28/30, Impact 23/25, Clarity 19/20).',
        '',
        '### Concept B: LenteraGrid — Micro-Grid Load Balancer for Rural Clinics',
        '- **Weighted Score**: **86 / 100**.',
        '',
        '### Concept C: AksaraAudit — Transparent Municipal Procurement Verifier',
        '- **Weighted Score**: **83 / 100**.',
        '',
        '## Recommended Selection',
        '**Selected Concept**: **Concept A (NusaMesh)** — balanced architectural feasibility and verifiable 12-week MVP.',
      ].join('\n');
    }

    if (lower.includes('[skill:idea-evaluation]')) {
      return [
        '# Rubric Idea Evaluation',
        '',
        '| Concept | Problem (25%) | Architecture (30%) | Impact (25%) | Clarity (20%) | Weighted Total |',
        '| --- | --- | --- | --- | --- | --- |',
        '| Concept A: NusaMesh | 23 | 28 | 23 | 19 | 93 / 100 |',
        '| Concept B: LenteraGrid | 22 | 25 | 22 | 17 | 86 / 100 |',
        '| Concept C: AksaraAudit | 21 | 24 | 20 | 18 | 83 / 100 |',
        '',
        '## Recommended Selection',
        '**Selected Concept**: **Concept A (NusaMesh)** — Offline-First Community Telemetry & Triage Node.',
        '- Balances deterministic edge architecture with verifiable field deployment milestones within a 12-week MVP.',
      ].join('\n');
    }

    if (lower.includes('[skill:technical-architecture]')) {
      return [
        '# Technical Architecture — NusaMesh',
        '',
        '## 1. System Components',
        '- **Edge Node Runtime**: Lightweight Linux daemon storing triage records in local SQLite WAL mode.',
        '- **Store-and-Forward Sync**: Content-addressed delta bundles exchanged when intermittent links appear.',
        '- **Approval & Audit Layer**: Signed operator approvals before dispatching external resource requests.',
        '',
        '## 2. Security Boundaries',
        '- Per-clinic isolated workspace keys; zero cross-tenant implicit reads.',
        '- Parameterized SQLite queries and strict path confinement for attachment storage.',
      ].join('\n');
    }

    if (lower.includes('[skill:business-impact]') || lower.includes('[skill:market-business-intelligence]')) {
      return [
        '# Market & Business Intelligence',
        '',
        '## Bottom-Up TAM / SAM / SOM',
        '- **TAM**: 10,400+ Puskesmas & regional health units across Indonesia `[PERLU VALIDASI]`.',
        '- **SAM**: ~2,100 clinics in intermittent-connectivity regencies.',
        '- **SOM (Year 1 Pilot)**: 12 pilot clinics (< USD 180 Commodity Edge Hardware / unit).',
        '',
        '## Competitor Battle Matrix',
        '| Alternatif | Offline Sync | Audit Trail | Biaya Lisensi Tahunan |',
        '| --- | --- | --- | --- |',
        '| Spreadsheet Manual | Ya | Tidak | Rendah (rawan duplikasi) |',
        '| SaaS Cloud EHR | Tidak | Parsial | Tinggi per-seat |',
        '| NusaMesh (Usulan) | Ya (SQLite CRDT) | Penuh + Approval | Zero per-seat fee |',
        '',
        '## 12-Month Measurable Outcomes',
        '- Target 45% reduction in duplicate patient transfer forms across 12 pilot clinics.',
      ].join('\n');
    }

    if (lower.includes('[skill:research-methodology]')) {
      return [
        '# Metodologi Penelitian & Validasi',
        '',
        '## Desain Studi (Mixed-Methods & Experimental R&D)',
        '- **Tahap 1 (Kualitatif)**: Wawancara semi-terstruktur (*The Mom Test*) kepada 12 koordinator triase Puskesmas.',
        '- **Tahap 2 (Eksperimen Teknis)**: Uji simulasi *packet loss* & *sync convergence latency* pada node SQLite.',
        '- **Tahap 3 (Evaluasi Kegunaan)**: Kuesioner *System Usability Scale* (SUS, skala Likert 1–5 bebas bias).',
      ].join('\n');
    }

    if (lower.includes('[skill:impactful-copywriting]')) {
      return [
        '# Messaging Framework & Ringkasan Eksekutif',
        '',
        '## 3 Opsi Headline',
        '1. **Analitis**: Sinkronisasi Triase Klinik Daerah 3T Tanpa Ketergantungan Internet Berkelanjutan.',
        '2. **Berbasis Dampak**: Pangkas Duplikasi Rujukan Medis hingga 45% pada Jaringan Konektivitas Terbatas.',
        '3. **Pitch Ringkas**: Infrastruktur Triase *Local-First* untuk Layanan Kesehatan Tangguh Bencana.',
        '',
        '## Ringkasan Eksekutif',
        'Fasilitas kesehatan tingkat pertama di wilayah rentan bencana sering kehilangan sinkronisasi data rujukan saat jaringan terputus. Solusi ini menyediakan simpul triase berbasis SQLite lokal dengan sinkronisasi *store-and-forward* dan kendali persetujuan manusia agar koordinasi medis tetap akurat.',
      ].join('\n');
    }

    if (lower.includes('[skill:proposal-engineering]')) {
      return [
        '# Draf Proposal Inovasi (Bahasa Indonesia Baku — EYD V)',
        '',
        '## Asumsi Format & Sistematika',
        '- Mengikuti sistematika standar akademik Indonesia (Pendahuluan, Tinjauan Pustaka, Metodologi, RAB & Jadwal, Daftar Pustaka) dengan gaya sitasi APA/IEEE.',
        '',
        '## BAB 1. Pendahuluan',
        'Ketergantungan sistem pencatatan medis pada koneksi awan (*cloud*) menimbulkan kegagalan koordinasi saat gangguan jaringan terjadi.',
        '',
        '## BAB 2. Tinjauan Pustaka',
        'Pendekatan *local-first* dengan basis data tersemat meningkatkan ketahanan layanan dibandingkan aplikasi sinkronisasi daring konvensional (Pratama & Santoso, 2025).',
        '',
        '## BAB 3. Metodologi Pelaksanaan',
        'Pengembangan menerapkan siklus iteratif rekayasa perangkat lunak serta uji reliabilitas sinkronisasi dan evaluasi kegunaan berbasis SUS.',
        '',
        '## BAB 4. Rencana Anggaran Biaya (RAB) & Jadwal',
        '- Perangkat Uji Node Lokal (2 unit): Rp 4.800.000; Uji Lapangan & Diseminasi: Rp 2.200.000.',
        '',
        '## Daftar Pustaka',
        '- Pratama, A., & Santoso, B. (2025). *Resilient Local-First Telemetry Architecture for Edge Clinics*. Jurnal Teknologi dan Inovasi Indonesia.',
      ].join('\n');
    }

    if (lower.includes('[skill:judge-audit]') || lower.includes('[skill:critical-reviewer]')) {
      return [
        '# Critical Review & Rubric Audit Report',
        '',
        '## Verdict: REVISE (Score: 87 / 100)',
        '',
        '## Findings Triage (P0 / P1 / P2)',
        '- **[P1 - Evidence]**: Cantumkan sumber statistik resmi Kementerian Kesehatan terkait angka keterlambatan rujukan pada Bab 1.',
        '- **[P2 - Clarity]**: Pastikan seluruh istilah asing (*local-first*, *store-and-forward*) dicetak miring konsisten sesuai EYD V.',
        '',
        '## Pre-Export Checklist',
        '- Zero unresolved TODO/TBD markers.',
        '- All bibliography citations verified against `references.bib`.',
      ].join('\n');
    }

    if (lower.includes('[skill:pitch-presentation-engineering]')) {
      return [
        '# Pitch Deck Blueprint (10 Slides · 7 Menit) & Q&A Prep',
        '',
        '## Slide 1 — Judul & Hook',
        '- **Headline**: Koordinasi Triase Medis Tetap Berjalan Meski Jaringan Terputus.',
        '- **Speaker Notes (30s)**: Mulai dari skenario gangguan koneksi di posko bencana dan klinik 3T.',
        '',
        '## Adversarial Q&A Bank',
        '- **Q**: *Bagaimana mencegah konflik data jika dua klinik mengedit pasien yang sama saat offline?*',
        '- **A (30s)**: Setiap perubahan ditandatangani dengan *deterministic merge rules* dan ditandai untuk verifikasi operator sebelum sinkronisasi final.',
      ].join('\n');
    }

    const snippet = prompt.trim().slice(-140);
    return [
      `[${model}] Scoped project response:`,
      '',
      `Processed scoped context (${snippet}${prompt.length > 140 ? '...' : ''}).`,
      'Active project isolation and approval policies are enforced. Use `/context` to inspect included project layers or `forge skill list` / `forge proposal run` to invoke skills and workflows.',
    ].join('\n');
  }
}
