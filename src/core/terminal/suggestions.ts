import type { SkillManifest } from '../types.ts';

export interface CommandSuggestionItem {
  command: string;
  description: string;
  category: 'slash' | 'cli' | 'skill' | 'history' | 'project' | 'model';
}

export interface CommandSuggestionsResult {
  items: CommandSuggestionItem[];
  inlineGhostSuffix: string;
  topCommand: string | null;
}

export interface ParsedElicitationItem {
  label: string;
  query: string;
}

export interface ParsedAssistantResponse {
  cleanMarkdown: string;
  elicitations: {
    message: string;
    items: ParsedElicitationItem[];
  } | null;
}

const BASE_SLASH_COMMANDS: CommandSuggestionItem[] = [
  { command: '/help', description: 'Show all interactive and CLI commands', category: 'slash' },
  { command: '/status', description: 'Show active project, model, workflow, and approvals', category: 'slash' },
  { command: '/model ', description: 'List OmniRoute models or set active model', category: 'slash' },
  { command: '/skills', description: 'List loaded engineering & proposal skill packages', category: 'slash' },
  { command: '/search ', description: 'Live web & scholarly literature search (--scholarly / --web)', category: 'slash' },
  { command: '/context', description: 'Inspect 6-layer scoped prompt context', category: 'slash' },
  { command: '/workflow', description: 'Inspect active workflow run steps and status', category: 'slash' },
  { command: '/approve ', description: 'Approve pending gate, search, or staged artifact', category: 'slash' },
  { command: '/reject ', description: 'Reject pending approval without changing canonical files', category: 'slash' },
  { command: '/clear', description: 'Clear terminal scrollback history', category: 'slash' },
  { command: '/exit', description: 'Close interactive terminal session', category: 'slash' },
];

const BASE_CLI_COMMANDS: CommandSuggestionItem[] = [
  { command: 'forge new ', description: 'Create an isolated workspace under ~/forge-workspaces/', category: 'cli' },
  { command: 'forge open ', description: 'Switch to an existing project workspace', category: 'cli' },
  { command: 'forge list', description: 'List all isolated projects', category: 'cli' },
  { command: 'forge status', description: 'Inspect project summary, model, and approvals', category: 'cli' },
  { command: 'forge skill list', description: 'List all available skills and triggers', category: 'cli' },
  { command: 'forge skill run ', description: 'Execute any engineering or proposal skill standalone', category: 'cli' },
  { command: 'forge workflow list', description: 'List available deterministic workflows', category: 'cli' },
  { command: 'forge workflow run engineering/full-innovation-proposal', description: 'Run full 9-step engineering proposal workflow', category: 'cli' },
  { command: 'forge workflow run engineering/research-validation-sprint', description: 'Run 3-step research & methodology validation sprint', category: 'cli' },
  { command: 'forge workflow run engineering/pitch-preparation', description: 'Run 3-step copywriting & pitch deck preparation', category: 'cli' },
  { command: 'forge search ', description: 'Search web and scholarly sources (OpenAlex, Crossref, arXiv)', category: 'cli' },
  { command: 'forge search --scholarly ', description: 'Search peer-reviewed journals & arXiv papers', category: 'cli' },
  { command: 'forge permission external_network allow', description: 'Allow autonomous internet search in active project', category: 'cli' },
  { command: 'forge permission external_network approval', description: 'Require manual /approve for internet search (default)', category: 'cli' },
  { command: 'forge context add ', description: 'Ingest PDF, MD, or TXT rulebook/brief into project context', category: 'cli' },
  { command: 'forge context inspect', description: 'Inspect token count & layers of scoped context', category: 'cli' },
  { command: 'forge proposal init', description: 'Initialize standard 11-step LaTeX proposal workflow', category: 'cli' },
  { command: 'forge proposal run', description: 'Run or resume proposal workflow until next approval gate', category: 'cli' },
  { command: 'forge proposal status', description: 'Show proposal DAG steps & pending approvals', category: 'cli' },
  { command: 'forge proposal resume', description: 'Resume paused proposal workflow', category: 'cli' },
  { command: 'forge proposal review', description: 'Run pre-export LaTeX & citation quality checks', category: 'cli' },
  { command: 'forge proposal export --format pdf', description: 'Request PDF compilation approval gate', category: 'cli' },
  { command: 'forge doctor', description: 'Check Bun, Node, SQLite, OmniRoute, XeLaTeX, and Pandoc', category: 'cli' },
];

export function computeCommandSuggestions(input: {
  query: string;
  history?: string[];
  skills?: Array<Pick<SkillManifest, 'packageName' | 'name' | 'description'>>;
  projectSlugs?: string[];
  models?: string[];
  limit?: number;
}): CommandSuggestionsResult {
  const raw = input.query;
  const trimmedStart = raw.trimStart();
  const lower = trimmedStart.toLowerCase();
  const limit = input.limit ?? 7;

  if (!trimmedStart) {
    return { items: [], inlineGhostSuffix: '', topCommand: null };
  }

  const catalog: CommandSuggestionItem[] = [];

  // 1. Recent user history (most recent first, zsh-style)
  const seenCommands = new Set<string>();
  for (const h of input.history ?? []) {
    const clean = h.trim();
    if (!clean || clean === trimmedStart || seenCommands.has(clean.toLowerCase())) continue;
    seenCommands.add(clean.toLowerCase());
    catalog.push({
      command: clean,
      description: 'Recent command from history',
      category: 'history',
    });
  }

  // 2. Dynamic skills (`@skill` and `forge skill run <skill>`)
  for (const skill of input.skills ?? []) {
    catalog.push({
      command: `@${skill.name} `,
      description: `${skill.packageName}/${skill.name} — ${skill.description.slice(0, 72)}`,
      category: 'skill',
    });
    catalog.push({
      command: `forge skill run ${skill.name} `,
      description: `Standalone: ${skill.description.slice(0, 70)}`,
      category: 'skill',
    });
  }

  // 3. Dynamic projects (`forge open <slug>`) and models (`/model <id>`)
  for (const slug of input.projectSlugs ?? []) {
    catalog.push({
      command: `forge open ${slug}`,
      description: `Switch active workspace to "${slug}"`,
      category: 'project',
    });
  }
  for (const modelId of input.models ?? []) {
    catalog.push({
      command: `/model ${modelId}`,
      description: `Select OmniRoute model "${modelId}"`,
      category: 'model',
    });
    catalog.push({
      command: `forge model ${modelId}`,
      description: `Select OmniRoute model "${modelId}"`,
      category: 'model',
    });
  }

  // 4. Built-in slash & CLI commands
  catalog.push(...BASE_SLASH_COMMANDS, ...BASE_CLI_COMMANDS);

  // Score matches: prefix matches rank strictly ahead of substring matches
  const deduped: Array<CommandSuggestionItem & { score: number }> = [];
  const added = new Set<string>();

  for (const item of catalog) {
    const cmdLower = item.command.toLowerCase();
    if (added.has(cmdLower)) continue;
    if (cmdLower === lower) continue;

    let score = 0;
    if (cmdLower.startsWith(lower)) {
      score = item.category === 'history' ? 120 : 100;
    } else if (
      (lower.startsWith('/') && item.category === 'slash' && cmdLower.includes(lower.slice(1))) ||
      (lower.startsWith('@') && item.category === 'skill' && cmdLower.includes(lower.slice(1))) ||
      (lower.startsWith('forge ') &&
        (item.category === 'cli' || item.category === 'skill' || item.category === 'project' || item.category === 'model') &&
        cmdLower.includes(lower.slice(6).trim())) ||
      (lower.length >= 2 &&
        (cmdLower.includes(lower) || item.description.toLowerCase().includes(lower)))
    ) {
      score = item.category === 'history' ? 55 : 40;
    }

    if (score > 0) {
      added.add(cmdLower);
      deduped.push({ ...item, score });
    }
  }

  deduped.sort((a, b) => b.score - a.score || a.command.length - b.command.length);
  const items = deduped.slice(0, limit).map(({ score: _s, ...rest }) => rest);

  // Compute zsh-style inline ghost completion suffix ONLY for exact prefix match
  let inlineGhostSuffix = '';
  const prefixMatch = items.find((it) => it.command.toLowerCase().startsWith(lower));
  if (prefixMatch && raw === trimmedStart) {
    inlineGhostSuffix = prefixMatch.command.slice(raw.length);
  }

  return {
    items,
    inlineGhostSuffix,
    topCommand: prefixMatch?.command ?? items[0]?.command ?? null,
  };
}

function decodeXmlAttr(val: string): string {
  return val
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

export function parseAssistantResponse(rawText: string): ParsedAssistantResponse {
  if (!rawText) {
    return { cleanMarkdown: '', elicitations: null };
  }

  // Match complete or partial-streaming <ElicitationsGroup> block
  const fullGroupRegex = /<ElicitationsGroup\b([^>]*)>([\s\S]*?)<\/ElicitationsGroup>/i;
  const openTagIndex = rawText.search(/<ElicitationsGroup\b/i);

  let cleanMarkdown = rawText;
  let elicitations: ParsedAssistantResponse['elicitations'] = null;

  const fullMatch = rawText.match(fullGroupRegex);
  if (fullMatch) {
    const attrs = fullMatch[1] ?? '';
    const inner = fullMatch[2] ?? '';
    const msgMatch = attrs.match(/message\s*=\s*["']([^"']*)["']/i);
    const groupMsg = msgMatch ? decodeXmlAttr(msgMatch[1]) : 'Suggested next steps';

    const items: ParsedElicitationItem[] = [];
    const itemRegex = /<Elicitation\b([^>]*?)\/?>/gi;
    let itemMatch: RegExpExecArray | null;
    while ((itemMatch = itemRegex.exec(inner)) !== null) {
      const itemAttrs = itemMatch[1] ?? '';
      const labelMatch = itemAttrs.match(/label\s*=\s*["']([^"']*)["']/i);
      const queryMatch = itemAttrs.match(/query\s*=\s*["']([^"']*)["']/i);
      const label = labelMatch ? decodeXmlAttr(labelMatch[1]) : '';
      const query = queryMatch ? decodeXmlAttr(queryMatch[1]) : label;
      if (label) {
        items.push({ label, query });
      }
    }

    cleanMarkdown = rawText.replace(fullGroupRegex, '').trimEnd();
    if (items.length > 0) {
      elicitations = { message: groupMsg, items };
    }
  } else if (openTagIndex !== -1) {
    // Streaming incomplete XML tag — hide raw XML while streaming until closed,
    // or parse any already-complete <Elicitation .../> items inside!
    const head = rawText.slice(0, openTagIndex).trimEnd();
    const tail = rawText.slice(openTagIndex);
    const msgMatch = tail.match(/<ElicitationsGroup\b[^>]*message\s*=\s*["']([^"']*)["']/i);
    const groupMsg = msgMatch ? decodeXmlAttr(msgMatch[1]) : 'Suggested next steps';
    const items: ParsedElicitationItem[] = [];
    const itemRegex = /<Elicitation\b([^>]*?)\/>/gi;
    let itemMatch: RegExpExecArray | null;
    while ((itemMatch = itemRegex.exec(tail)) !== null) {
      const itemAttrs = itemMatch[1] ?? '';
      const labelMatch = itemAttrs.match(/label\s*=\s*["']([^"']*)["']/i);
      const queryMatch = itemAttrs.match(/query\s*=\s*["']([^"']*)["']/i);
      const label = labelMatch ? decodeXmlAttr(labelMatch[1]) : '';
      const query = queryMatch ? decodeXmlAttr(queryMatch[1]) : label;
      if (label) {
        items.push({ label, query });
      }
    }
    cleanMarkdown = head;
    if (items.length > 0) {
      elicitations = { message: groupMsg, items };
    }
  }

  return { cleanMarkdown, elicitations };
}
