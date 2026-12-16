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

    if (lower.includes('[skill:research]')) {
      return [
        '# Domain & Problem Research',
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
      ].join('\n');
    }

    if (lower.includes('[skill:ideation]')) {
      return [
        '# Solution Concepts',
        '',
        '## Concept A: NusaMesh — Offline-First Community Telemetry & Triage Node',
        '- **Value Proposition**: Enables district clinics and disaster posts to coordinate logistics without continuous cloud connectivity.',
        '- **Mechanism**: Local SQLite CRDT sync over intermittent Wi-Fi/LoRa relays with cryptographic signing.',
        '- **Rubric Fit**: High technical feasibility and strong community resilience alignment.',
        '',
        '## Concept B: LenteraGrid — Micro-Grid Load Balancer for Rural Clinics',
        '- **Value Proposition**: Prevents battery brownouts on solar medical cold-chains.',
        '- **Mechanism**: Edge microcontroller forecasting paired with deterministic relay shedding.',
        '',
        '## Concept C: AksaraAudit — Transparent Municipal Procurement Verifier',
        '- **Value Proposition**: Flags specification anomalies in public tender PDFs.',
        '- **Mechanism**: Rule-based PDF table parser plus rubric consistency scoring.',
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

    if (lower.includes('[skill:business-impact]')) {
      return [
        '# Business & Impact Analysis',
        '',
        '## Target Stakeholders',
        '- Regional Puskesmas clinics, disaster response coordinators, and municipal health offices.',
        '',
        '## Cost & Sustainability Model',
        '- Commodity mini-PC or existing clinic workstation hardware (< USD 180 per node).',
        '- Zero recurring per-seat SaaS dependency for core offline triage workflows.',
        '',
        '## 12-Month Measurable Outcomes',
        '- Target 45% reduction in duplicate patient transfer forms across 12 pilot clinics.',
      ].join('\n');
    }

    if (lower.includes('[skill:judge-audit]')) {
      return [
        '# Rubric Audit Report',
        '',
        '## Criterion Review',
        '- **Problem Relevance (25%)**: Grounded in project brief and rulebook context. Pass.',
        '- **Technical Architecture (30%)**: Clear edge SQLite + store-and-forward boundaries. Pass.',
        '- **Impact & Sustainability (25%)**: Concrete unit cost and 12-month pilot KPIs included. Pass.',
        '- **Proposal Clarity (20%)**: Modular LaTeX chapters match all 5 required sections from rulebook analysis. Pass.',
        '',
        '## Pre-Export Checklist',
        '- Zero unresolved TODO/TBD markers.',
        '- All bibliography citations verified against `references.bib`.',
      ].join('\n');
    }

    const snippet = prompt.trim().slice(-140);
    return [
      `[${model}] Scoped project response:`,
      '',
      `Processed scoped context (${snippet}${prompt.length > 140 ? '...' : ''}).`,
      'Active project isolation and approval policies are enforced. Use `/context` to inspect included project layers or `forge proposal run` to execute the deterministic proposal workflow.',
    ].join('\n');
  }
}
