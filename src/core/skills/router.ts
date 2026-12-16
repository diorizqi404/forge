import type { SkillManifest } from '../types.ts';
import type { LoadedPackage, SkillRegistry } from './registry.ts';

export interface MatchedSkill {
  skill: SkillManifest;
  score: number;
  reason: string;
}

export interface SkillRoutingResult {
  primary: MatchedSkill | null;
  secondary: MatchedSkill | null;
  matches: MatchedSkill[];
}

export interface AgentSearchNeed {
  shouldSearch: boolean;
  mode: 'web' | 'scholarly' | 'all';
  query: string;
  reason: string;
}

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'your',
  'our',
  'yang',
  'dan',
  'untuk',
  'dengan',
  'dari',
  'atau',
  'pada',
  'dalam',
  'akan',
  'bisa',
  'saya',
  'kita',
  'tolong',
  'buat',
  'buatkan',
  'tentang',
  'bagaimana',
  'apa',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

export function matchSkillsForPrompt(input: {
  prompt: string;
  skillRegistry: SkillRegistry;
  activePackages?: string[];
}): SkillRoutingResult {
  const raw = input.prompt.trim();
  const lower = raw.toLowerCase();
  if (!raw) {
    return { primary: null, secondary: null, matches: [] };
  }

  const allPackages: LoadedPackage[] = input.skillRegistry.listPackages();
  const preferredPkgSet = new Set(
    input.activePackages && input.activePackages.length > 0
      ? input.activePackages
      : allPackages.map((p) => p.manifest.name),
  );

  const promptTokens = new Set(tokenize(lower));
  const scored: MatchedSkill[] = [];

  for (const pkg of allPackages) {
    const pkgBonus = preferredPkgSet.has(pkg.manifest.name) ? 1 : 0;
    const engineeringBonus = pkg.manifest.name === 'engineering' ? 1 : 0;

    for (const skill of pkg.skills.values()) {
      let score = 0;
      const reasons: string[] = [];

      // 1. Explicit invocation: @skill-name, [skill:skill-name], or pkg/skill-name
      if (
        lower.includes(`@${skill.name}`) ||
        lower.includes(`[skill:${skill.name}]`) ||
        lower.includes(`${pkg.manifest.name}/${skill.name}`)
      ) {
        score += 100;
        reasons.push(`explicit reference "${skill.name}"`);
      }

      // 2. Declared triggers (phrases & keywords)
      for (const trigger of skill.triggers ?? []) {
        const trigLower = trigger.toLowerCase().trim();
        if (!trigLower) continue;
        if (lower.includes(trigLower)) {
          const wordBonus = trigLower.includes(' ') ? 6 : 4;
          score += wordBonus;
          reasons.push(`trigger "${trigger}"`);
        }
      }

      // 3. Skill name overlap
      for (const part of skill.name.split('-')) {
        if (part.length >= 3 && (lower.includes(part) || promptTokens.has(part))) {
          score += 2;
          reasons.push(`name token "${part}"`);
        }
      }

      // 4. Description keyword overlap
      const descTokens = new Set(tokenize(skill.description));
      let descHits = 0;
      for (const tok of promptTokens) {
        if (descTokens.has(tok)) {
          descHits += 1;
        }
      }
      if (descHits >= 2) {
        score += Math.min(descHits, 5);
        reasons.push(`${descHits} description matches`);
      }

      if (score >= 4) {
        scored.push({
          skill,
          score: score + pkgBonus + engineeringBonus,
          reason: [...new Set(reasons)].slice(0, 3).join(', '),
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    primary: scored[0] ?? null,
    secondary: scored[1] && scored[1].score >= 6 ? scored[1] : null,
    matches: scored,
  };
}

export function detectAgentSearchNeed(
  prompt: string,
  primarySkill?: SkillManifest | null,
): AgentSearchNeed {
  const lower = prompt.toLowerCase();

  const scholarlySignals = [
    'jurnal',
    'paper',
    'scholar',
    'arxiv',
    'doi',
    'sitasi',
    'citation',
    'pustaka',
    'literatur',
    'literature review',
    'penelitian terdahulu',
    'state of the art',
    'state-of-the-art',
    'benchmark',
  ];

  const webSignals = [
    'cari di internet',
    'cari di web',
    'search internet',
    'search web',
    'search online',
    'browse',
    'carikan data',
    'cari data',
    'cari info',
    'cek internet',
    'kompetitor',
    'competitor',
    'ukuran pasar',
    'market size',
    'tam sam som',
    'regulasi',
    'terbaru',
    'statistik',
    'bps',
    'fakta',
    'referensi',
  ];

  const hasScholarly = scholarlySignals.some((s) => lower.includes(s));
  const hasWeb = webSignals.some((s) => lower.includes(s));
  const isSearchSkill =
    primarySkill?.name === 'research-intelligence' ||
    primarySkill?.name === 'market-business-intelligence';

  const explicitSearchAsk =
    /\b(cari|carikan|search|lookup|temukan|telusuri|riset|research|verifikasi|verify)\b/i.test(
      lower,
    );

  if (!hasScholarly && !hasWeb && !(isSearchSkill && explicitSearchAsk)) {
    return {
      shouldSearch: false,
      mode: 'all',
      query: '',
      reason: 'Prompt does not require live external web/scholarly search.',
    };
  }

  const mode: 'web' | 'scholarly' | 'all' =
    hasScholarly && !hasWeb
      ? 'scholarly'
      : hasWeb && !hasScholarly
        ? 'web'
        : 'all';

  // Clean conversational filler for focused search query
  const cleaned = prompt
    .replace(/^@[a-z0-9-]+\s*/i, '')
    .replace(
      /\b(tolong|bisa|coba|silakan|please|cari di internet|cari di web|carikan|cari|search online|search web|search|tentang|mengenai)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();

  const query = (cleaned.length >= 6 ? cleaned : prompt.trim()).slice(0, 180);

  return {
    shouldSearch: true,
    mode,
    query,
    reason: hasScholarly
      ? 'Scholarly / literature evidence lookup requested'
      : 'Live web / market intelligence lookup requested',
  };
}
