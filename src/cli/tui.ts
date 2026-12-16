import readline from 'node:readline';
import {
  createCliRenderer,
  RGBA,
  SyntaxStyle,
  type CliRenderer,
  type InputRenderable,
  type ScrollBoxRenderable,
} from '@opentui/core';
import { createRoot, useKeyboard, useTerminalDimensions } from '@opentui/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { dispatchCommand } from '../core/commands/dispatcher.ts';
import type { ForgeOrchestrator } from '../core/orchestrator.ts';
import { sanitizeErrorMessage } from '../core/security/redact.ts';
import {
  computeCommandSuggestions,
  parseAssistantResponse,
  type ParsedElicitationItem,
} from '../core/terminal/suggestions.ts';
import {
  formatElapsedSeconds,
  getSpinnerFrame,
  summarizeThinkingTail,
} from '../core/terminal/status.ts';

interface TuiEntry {
  id: string;
  role: 'system' | 'user' | 'assistant' | 'error' | 'meta';
  text: string;
  label?: string;
}

interface TuiAppProps {
  orchestrator: ForgeOrchestrator;
  initialProjectSlug: string | null;
  renderer: CliRenderer;
  onExit: () => void;
}

// OpenCode-inspired neutral slate + crisp amber/cyan palette
const THEME = {
  bg: '#0D1117',
  surface: '#131922',
  surfaceAlt: '#161E29',
  userBg: '#161D27',
  border: '#263042',
  borderActive: '#F59E0B',
  borderInfo: '#38BDF8',
  textPrimary: '#E6EDF3',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
  amber: '#F59E0B',
  cyan: '#38BDF8',
  emerald: '#34D399',
  red: '#F87171',
};

function createOpenCodeSyntaxStyle(renderer: CliRenderer): SyntaxStyle {
  return SyntaxStyle.fromStyles(
    {
      default: { fg: RGBA.fromHex(THEME.textPrimary) },
      conceal: { fg: RGBA.fromHex('#484F58') },
      'markup.heading': { fg: RGBA.fromHex('#7DD3FC'), bold: true },
      'markup.heading.1': { fg: RGBA.fromHex('#38BDF8'), bold: true },
      'markup.heading.2': { fg: RGBA.fromHex('#7DD3FC'), bold: true },
      'markup.heading.3': { fg: RGBA.fromHex('#BAE6FD'), bold: true },
      'markup.strong': { fg: RGBA.fromHex('#F8FAFC'), bold: true },
      'markup.italic': { fg: RGBA.fromHex('#CBD5E1'), italic: true },
      'markup.strikethrough': { fg: RGBA.fromHex('#64748B'), strikethrough: true },
      'markup.raw': { fg: RGBA.fromHex('#FBBF24'), bg: RGBA.fromHex('#1A2230') },
      'markup.raw.block': { fg: RGBA.fromHex('#E2E8F0') },
      'markup.list': { fg: RGBA.fromHex('#38BDF8'), bold: true },
      'markup.quote': { fg: RGBA.fromHex('#94A3B8'), italic: true },
      'markup.link': { fg: RGBA.fromHex('#60A5FA'), underline: true },
      'markup.link.label': { fg: RGBA.fromHex('#60A5FA'), underline: true },
      'markup.link.url': { fg: RGBA.fromHex('#64748B') },
      keyword: { fg: RGBA.fromHex('#FF7B72'), bold: true },
      string: { fg: RGBA.fromHex('#A5D6FF') },
      comment: { fg: RGBA.fromHex('#8B949E'), italic: true },
      number: { fg: RGBA.fromHex('#79C0FF') },
      function: { fg: RGBA.fromHex('#D2A8FF') },
      type: { fg: RGBA.fromHex('#FFA657') },
      punctuation: { fg: RGBA.fromHex('#94A3B8') },
    },
    renderer.nativeScene,
  );
}

function ForgeOpenTuiApp({
  orchestrator,
  initialProjectSlug,
  renderer,
  onExit,
}: TuiAppProps) {
  const { width, height } = useTerminalDimensions();
  const [activeSlug, setActiveSlug] = useState<string | null>(initialProjectSlug);
  const [inputValue, setInputValue] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState<string>('Thinking...');
  const [thinkingPreview, setThinkingPreview] = useState<string>('');
  const [hasStreamedDelta, setHasStreamedDelta] = useState<boolean>(false);
  const [spinnerTick, setSpinnerTick] = useState<number>(0);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [selectedSuggestionIdx, setSelectedSuggestionIdx] = useState<number>(0);
  const [dismissedSuggestionsFor, setDismissedSuggestionsFor] = useState<string | null>(null);
  const [cachedModels, setCachedModels] = useState<string[]>([]);
  const [latestElicitations, setLatestElicitations] = useState<{
    message: string;
    items: ParsedElicitationItem[];
  } | null>(null);
  const [entries, setEntries] = useState<TuiEntry[]>([
    {
      id: 'welcome',
      role: 'system',
      text: 'FORGE OpenTUI Workspace siap. Ketik prompt langsung, tekan `/` atau `@` untuk saran perintah zsh-style, atau `/help`.',
    },
  ]);

  const abortRef = useRef<AbortController | null>(null);
  const scrollBoxRef = useRef<ScrollBoxRenderable | null>(null);
  const inputRef = useRef<InputRenderable | null>(null);

  const markdownStyle = useMemo(() => createOpenCodeSyntaxStyle(renderer), [renderer]);

  useEffect(() => {
    void orchestrator.discoverModels().then((cat) => {
      if (cat.models.length > 0) {
        setCachedModels(cat.models.map((m) => m.id));
      }
    });
    return () => {
      abortRef.current?.abort();
    };
  }, [orchestrator]);

  const activeProject = useMemo(
    () => (activeSlug ? orchestrator.store.getProjectBySlug(activeSlug) : null),
    [orchestrator, activeSlug, entries.length],
  );
  const activeModel = useMemo(() => {
    if (activeProject) {
      return (
        orchestrator.projectManager.getManifest(activeProject).models.default ??
        orchestrator.getGlobalSettings().ai.default_model ??
        'unset'
      );
    }
    return orchestrator.getGlobalSettings().ai.default_model ?? 'unset';
  }, [orchestrator, activeProject, entries.length]);

  const allSkills = useMemo(() => orchestrator.skillRegistry.listAllSkills(), [orchestrator]);
  const projectSlugs = useMemo(
    () => orchestrator.listProjects().map((p) => p.slug),
    [orchestrator, activeSlug, entries.length],
  );

  const suggestions = useMemo(() => {
    if (!inputValue.trimStart() || dismissedSuggestionsFor === inputValue) {
      return { items: [], inlineGhostSuffix: '', topCommand: null };
    }
    return computeCommandSuggestions({
      query: inputValue,
      history,
      skills: allSkills,
      projectSlugs,
      models: cachedModels,
      limit: 6,
    });
  }, [inputValue, dismissedSuggestionsFor, history, allSkills, projectSlugs, cachedModels]);

  useEffect(() => {
    setSelectedSuggestionIdx(0);
  }, [suggestions.items.length, inputValue]);

  const appendEntry = (entry: Omit<TuiEntry, 'id'>) => {
    setEntries((prev) => [
      ...prev.slice(-80),
      { ...entry, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
    ]);
  };

  // Animated spinner & elapsed timer whenever agent/command is thinking or streaming
  useEffect(() => {
    if (!isBusy) {
      setElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedMs(0);
    const interval = setInterval(() => {
      setSpinnerTick((t) => t + 1);
      setElapsedMs(Date.now() - startedAt);
    }, 90);
    return () => clearInterval(interval);
  }, [isBusy]);

  // Keep scrollbox pinned to latest streamed content including after Yoga height updates
  useEffect(() => {
    scrollBoxRef.current?.scrollTo(1_000_000);
    const timer = setTimeout(() => {
      scrollBoxRef.current?.scrollTo(1_000_000);
    }, 16);
    return () => clearTimeout(timer);
  }, [entries, latestElicitations, isBusy, thinkingPreview]);

  const handleSubmit = async (raw: string) => {
    let line = raw.trim();
    if (!line || isBusy) {
      return;
    }

    // Support quick follow-up selection via /1 .. /9
    const pickMatch = line.match(/^\/([1-9])$/);
    if (pickMatch && latestElicitations) {
      const idx = Number(pickMatch[1]) - 1;
      const chosen = latestElicitations.items[idx];
      if (chosen) {
        line = chosen.query;
      }
    }

    setInputValue('');
    setHistory((prev) => [line, ...prev.filter((h) => h !== line).slice(0, 49)]);
    setHistoryIdx(-1);
    setDismissedSuggestionsFor(null);
    setLatestElicitations(null);

    appendEntry({
      role: 'user',
      label: activeSlug ? `forge@${activeSlug}` : 'forge@global',
      text: line,
    });
    setIsBusy(true);
    setHasStreamedDelta(false);
    setThinkingPreview('');
    setLoadingPhase('Memproses perintah...');

    try {
      const proj = activeSlug ? orchestrator.store.getProjectBySlug(activeSlug) : null;
      const session = proj ? orchestrator.getOrCreateActiveSession(proj) : null;
      const result = await dispatchCommand({
        orchestrator,
        rawLine: line,
        activeProjectSlug: activeSlug,
        activeSessionId: session?.id ?? null,
      });

      if (result.activeProjectSlug !== undefined) {
        setActiveSlug(result.activeProjectSlug ?? null);
      }

      if (result.action === 'clear') {
        setEntries([]);
      } else if (result.action === 'exit') {
        appendEntry({ role: 'system', text: result.output });
        onExit();
        return;
      } else if (result.action === 'chat_stream' && result.chatPrompt) {
        if (!proj || !session) {
          appendEntry({
            role: 'error',
            text: 'No active project. Run `forge new <slug>` or `forge open <slug>` first.',
          });
        } else {
          setLoadingPhase('Menyiapkan skill & konteks...');
          const controller = new AbortController();
          abortRef.current = controller;
          let streamed = '';
          let streamedReasoning = '';
          let activeSkillLabel = '';
          const streamId = `stream-${Date.now()}`;
          let streamCardCreated = false;

          const ensureStreamCard = () => {
            if (!streamCardCreated) {
              streamCardCreated = true;
              setEntries((prev) => [
                ...prev.slice(-80),
                {
                  id: streamId,
                  role: 'assistant',
                  label: activeSkillLabel ? `FORGE · ${activeSkillLabel}` : `FORGE · ${activeModel}`,
                  text: '',
                },
              ]);
            }
          };

          for await (const ev of orchestrator.streamChat({
            project: proj,
            sessionId: session.id,
            userMessage: result.chatPrompt,
            signal: controller.signal,
          })) {
            if (ev.type === 'meta') {
              setLoadingPhase(`Menghubungkan ke ${ev.modelId}...`);
            } else if (ev.type === 'skill_activated') {
              activeSkillLabel = ev.skills.map((s) => `${s.packageName}/${s.name}`).join(', ');
              setLoadingPhase(`Skill ${activeSkillLabel} aktif · Thinking...`);
              appendEntry({
                role: 'meta',
                text: `◆ Auto Skill: ${activeSkillLabel} (${ev.skills[0]?.reason ?? 'matched'})`,
              });
            } else if (ev.type === 'agent_tool') {
              const detail =
                ev.status === 'completed'
                  ? `${ev.count ?? 0} results`
                  : ev.status === 'approval_required'
                    ? `approval required (${ev.approvalId}) — run /approve ${ev.approvalId}`
                    : ev.status;
              if (ev.status === 'running') {
                setLoadingPhase(`Riset internet: "${ev.query.slice(0, 44)}"...`);
              } else {
                setLoadingPhase('Menganalisis hasil & Thinking...');
              }
              appendEntry({
                role: 'meta',
                text: `◆ Agent Tool [${ev.tool}]: ${detail} ("${ev.query}")`,
              });
            } else if (ev.type === 'reasoning') {
              streamedReasoning += ev.text;
              setLoadingPhase('Thinking · Reasoning...');
              setThinkingPreview(summarizeThinkingTail(streamedReasoning, 88));
            } else if (ev.type === 'delta') {
              ensureStreamCard();
              setHasStreamedDelta(true);
              setLoadingPhase('Menulis respons...');
              streamed += ev.text;
              setEntries((prev) =>
                prev.map((item) => (item.id === streamId ? { ...item, text: streamed } : item)),
              );
            } else if (ev.type === 'error') {
              appendEntry({ role: 'error', text: ev.error });
            }
          }

          if (streamed) {
            const parsed = parseAssistantResponse(streamed);
            if (parsed.elicitations) {
              setLatestElicitations(parsed.elicitations);
            }
          }
          abortRef.current = null;
        }
      } else if (result.output) {
        appendEntry({
          role: result.ok ? 'system' : 'error',
          text: result.output,
        });
      }
    } catch (err) {
      appendEntry({ role: 'error', text: sanitizeErrorMessage(err) });
    } finally {
      setIsBusy(false);
      setHasStreamedDelta(false);
      setThinkingPreview('');
    }
  };

  useKeyboard((key) => {
    if (key.ctrl && key.name === 'c') {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        appendEntry({ role: 'meta', text: '[Cancelled active stream]' });
      } else {
        onExit();
      }
      return;
    }

    if (key.ctrl && key.name === 'l') {
      setEntries([]);
      return;
    }

    if (key.name === 'escape' && suggestions.items.length > 0) {
      setDismissedSuggestionsFor(inputValue);
      return;
    }

    // Tab: Zsh-style accept highlighted/top suggestion
    if (key.name === 'tab' && suggestions.items.length > 0) {
      const picked = suggestions.items[selectedSuggestionIdx] ?? suggestions.items[0];
      if (picked) {
        setInputValue(picked.command);
        setDismissedSuggestionsFor(null);
        queueMicrotask(() => {
          if (inputRef.current) {
            inputRef.current.value = picked.command;
            inputRef.current.gotoBufferEnd();
          }
        });
      }
      return;
    }

    // Alt+1..5: quick pick follow-up elicitation
    if (key.option && latestElicitations && /^[1-5]$/.test(key.name)) {
      const chosen = latestElicitations.items[Number(key.name) - 1];
      if (chosen && !isBusy) {
        void handleSubmit(chosen.query);
      }
      return;
    }

    // Navigate suggestion popup or command history
    if (key.name === 'up') {
      if (suggestions.items.length > 0) {
        setSelectedSuggestionIdx((prev) =>
          prev <= 0 ? suggestions.items.length - 1 : prev - 1,
        );
      } else if (history.length > 0) {
        const nextIdx = Math.min(historyIdx + 1, history.length - 1);
        const recalled = history[nextIdx];
        setHistoryIdx(nextIdx);
        setInputValue(recalled);
        queueMicrotask(() => {
          if (inputRef.current) {
            inputRef.current.value = recalled;
            inputRef.current.gotoBufferEnd();
          }
        });
      }
      return;
    }

    if (key.name === 'down') {
      if (suggestions.items.length > 0) {
        setSelectedSuggestionIdx((prev) => (prev + 1) % suggestions.items.length);
      } else if (historyIdx >= 0) {
        if (historyIdx === 0) {
          setHistoryIdx(-1);
          setInputValue('');
        } else {
          const nextIdx = historyIdx - 1;
          const recalled = history[nextIdx];
          setHistoryIdx(nextIdx);
          setInputValue(recalled);
          queueMicrotask(() => {
            if (inputRef.current) {
              inputRef.current.value = recalled;
              inputRef.current.gotoBufferEnd();
            }
          });
        }
      }
      return;
    }

    if (key.name === 'pageup') {
      scrollBoxRef.current?.scrollBy(-8, 'step');
    } else if (key.name === 'pagedown') {
      scrollBoxRef.current?.scrollBy(8, 'step');
    }
  });

  const pendingApprovals = activeProject
    ? orchestrator.store.listApprovals(activeProject.id, 'pending')
    : [];

  return React.createElement(
    'box',
    {
      flexDirection: 'column',
      width,
      height,
      padding: 1,
      backgroundColor: THEME.bg,
    },
    // Top OpenCode-style Header Strip
    React.createElement(
      'box',
      {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexShrink: 0,
        border: true,
        borderColor: THEME.border,
        backgroundColor: THEME.surface,
        paddingX: 1,
        height: 3,
        marginBottom: 1,
      },
      React.createElement(
        'text',
        { fg: THEME.textPrimary },
        `FORGE  ·  project:${activeSlug ?? 'none'}  ·  model:${activeModel}`,
      ),
      React.createElement(
        'text',
        { fg: isBusy ? THEME.amber : pendingApprovals.length > 0 ? THEME.cyan : THEME.emerald },
        isBusy
          ? `${getSpinnerFrame(spinnerTick)} ${hasStreamedDelta ? 'STREAMING' : 'THINKING'} · ${formatElapsedSeconds(elapsedMs)}`
          : pendingApprovals.length > 0
            ? `APPROVAL REQUIRED (${pendingApprovals.length})`
            : 'READY',
      ),
    ),

    // Main Sticky Scrollable Conversation Area
    React.createElement(
      'scrollbox',
      {
        ref: scrollBoxRef,
        flexGrow: 1,
        flexShrink: 1,
        minHeight: 6,
        stickyScroll: true,
        stickyStart: 'bottom',
        scrollY: true,
        border: true,
        borderColor: THEME.border,
        backgroundColor: THEME.bg,
        padding: 1,
      },
      ...entries.map((entry) => {
        if (entry.role === 'user') {
          return React.createElement(
            'box',
            {
              key: entry.id,
              flexDirection: 'column',
              backgroundColor: THEME.userBg,
              border: true,
              borderColor: '#293548',
              paddingX: 1,
              marginBottom: 1,
            },
            React.createElement(
              'text',
              { fg: THEME.cyan },
              `❯ ${entry.label ?? 'you'}: ${entry.text}`,
            ),
          );
        }

        if (entry.role === 'assistant') {
          const parsed = parseAssistantResponse(entry.text);
          const isActiveStream = isBusy && entry.id === entries[entries.length - 1]?.id;
          return React.createElement(
            'box',
            {
              key: entry.id,
              flexDirection: 'column',
              backgroundColor: THEME.surface,
              border: true,
              borderColor: THEME.border,
              paddingX: 1,
              paddingY: 0,
              marginBottom: 1,
            },
            React.createElement(
              'text',
              { fg: THEME.amber },
              isActiveStream
                ? `◆ ${entry.label ?? 'FORGE'}  ·  ${getSpinnerFrame(spinnerTick)} ${formatElapsedSeconds(elapsedMs)}`
                : `◆ ${entry.label ?? 'FORGE'}`,
            ),
            React.createElement('markdown', {
              content: parsed.cleanMarkdown || (isBusy ? '_Generating response..._' : ''),
              syntaxStyle: markdownStyle,
              fg: THEME.textPrimary,
              conceal: true,
              streaming: isActiveStream,
            }),
          );
        }

        if (entry.role === 'meta') {
          return React.createElement(
            'box',
            { key: entry.id, paddingX: 1, marginBottom: 0 },
            React.createElement('text', { fg: THEME.amber }, entry.text),
          );
        }

        if (entry.role === 'error') {
          return React.createElement(
            'box',
            {
              key: entry.id,
              border: true,
              borderColor: THEME.red,
              backgroundColor: '#1E1115',
              paddingX: 1,
              marginBottom: 1,
            },
            React.createElement('text', { fg: THEME.red }, entry.text),
          );
        }

        // System / CLI command output
        return React.createElement(
          'box',
          {
            key: entry.id,
            backgroundColor: THEME.surfaceAlt,
            border: true,
            borderColor: '#1E293B',
            paddingX: 1,
            marginBottom: 1,
          },
          React.createElement('text', { fg: THEME.textSecondary }, entry.text),
        );
      }),
      isBusy &&
        !hasStreamedDelta &&
        React.createElement(
          'box',
          {
            key: 'active-thinking-indicator',
            flexDirection: 'column',
            flexShrink: 0,
            height: thinkingPreview ? 4 : 3,
            border: true,
            borderColor: THEME.borderActive,
            backgroundColor: THEME.surfaceAlt,
            paddingX: 1,
            marginBottom: 1,
          },
          React.createElement(
            'text',
            { fg: THEME.amber, height: 1 },
            `${getSpinnerFrame(spinnerTick)} ${loadingPhase} (${formatElapsedSeconds(elapsedMs)})`,
          ),
          thinkingPreview
            ? React.createElement(
                'text',
                { fg: THEME.textMuted, height: 1 },
                `↳ ${thinkingPreview}`,
              )
            : null,
        ),
    ),

    // Parsed Follow-up Prompt Snippets (replaces raw <ElicitationsGroup> XML)
    latestElicitations &&
      React.createElement(
        'box',
        {
          flexDirection: 'column',
          flexShrink: 0,
          height: Math.min(5, latestElicitations.items.length) + 3,
          border: true,
          borderColor: THEME.borderInfo,
          backgroundColor: THEME.surfaceAlt,
          paddingX: 1,
          marginTop: 1,
        },
        React.createElement('text', { fg: THEME.cyan, height: 1 }, `${latestElicitations.message}  (ketik /1, /2, ... atau Alt+angka)`),
        ...latestElicitations.items.slice(0, 5).map((item, idx) =>
          React.createElement(
            'text',
            { key: `${idx}-${item.label}`, fg: THEME.textPrimary, height: 1 },
            `  [/${idx + 1}] ${item.label}`,
          ),
        ),
      ),

    // Zsh-Style Autocomplete Popover (above prompt bar)
    suggestions.items.length > 0 &&
      React.createElement(
        'box',
        {
          flexDirection: 'column',
          flexShrink: 0,
          height: suggestions.items.length + 2,
          border: true,
          borderColor: '#334155',
          backgroundColor: THEME.surfaceAlt,
          paddingX: 1,
          marginTop: 1,
        },
        ...suggestions.items.map((item, idx) => {
          const isSelected = idx === selectedSuggestionIdx;
          return React.createElement(
            'box',
            {
              key: item.command,
              flexDirection: 'row',
              justifyContent: 'space-between',
              height: 1,
              backgroundColor: isSelected ? '#1E293B' : undefined,
            },
            React.createElement(
              'text',
              { fg: isSelected ? THEME.amber : THEME.textPrimary, height: 1 },
              `${isSelected ? '▸ ' : '  '}${item.command}`,
            ),
            React.createElement(
              'text',
              { fg: THEME.textMuted, height: 1 },
              ` ${item.description.slice(0, Math.max(18, width - 48))}`,
            ),
          );
        }),
      ),

    // Prompt Input Bar + Zsh Ghost Hint
    React.createElement(
      'box',
      {
        flexDirection: 'column',
        flexShrink: 0,
        height: 4,
        border: true,
        borderColor: isBusy ? THEME.amber : THEME.borderActive,
        backgroundColor: THEME.surface,
        marginTop: 1,
        paddingX: 1,
      },
      React.createElement(
        'box',
        { flexDirection: 'row', alignItems: 'center', height: 1 },
        React.createElement(
          'text',
          { fg: THEME.emerald, height: 1 },
          `forge@${activeSlug ?? 'global'} ❯ `,
        ),
        React.createElement('input', {
          ref: inputRef,
          focused: true,
          flexGrow: 1,
          height: 1,
          value: inputValue,
          textColor: THEME.textPrimary,
          backgroundColor: THEME.surface,
          placeholder: 'Tanya sesuatu, ketik / untuk command, @ untuk skill, atau forge ...',
          onInput: (val: string) => {
            setDismissedSuggestionsFor(null);
            setInputValue(val);
          },
          onSubmit: (submitted: string) => {
            void handleSubmit(submitted || inputRef.current?.value || inputValue);
          },
        }),
      ),
      suggestions.inlineGhostSuffix
        ? React.createElement(
            'text',
            { fg: THEME.textMuted, height: 1 },
            `zsh hint [Tab]: ${inputValue}${suggestions.inlineGhostSuffix}`,
          )
        : isBusy
          ? React.createElement(
              'text',
              { fg: THEME.amber, height: 1 },
              `${getSpinnerFrame(spinnerTick)} ${loadingPhase} (${formatElapsedSeconds(elapsedMs)})  ·  Ctrl+C: cancel  ·  PgUp/PgDn: scroll`,
            )
          : React.createElement(
              'text',
              { fg: THEME.textMuted, height: 1 },
              'Tab: accept hint  ·  ↑↓: history/menu  ·  PgUp/PgDn: scroll  ·  Ctrl+C: cancel/exit  ·  /help',
            ),
    ),
  );
}

export async function startInteractiveTerminal(
  orchestrator: ForgeOrchestrator,
  initialProjectSlug: string | null,
): Promise<void> {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
  const canUseOpenTui = isBun && Boolean(process.stdout.isTTY) && process.env.FORGE_PLAIN_REPL !== '1';

  if (canUseOpenTui) {
    try {
      const renderer = await createCliRenderer({ exitOnCtrlC: false });
      const root = createRoot(renderer);
      await new Promise<void>((resolve) => {
        const cleanup = () => {
          root.unmount();
          renderer.destroy();
          resolve();
        };
        root.render(
          React.createElement(ForgeOpenTuiApp, {
            orchestrator,
            initialProjectSlug,
            renderer,
            onExit: cleanup,
          }),
        );
      });
      return;
    } catch {
      // Fallback gracefully to clean ANSI readline REPL if terminal lacks raw capability
    }
  }

  let currentSlug = initialProjectSlug;
  let lastElicitations: ParsedElicitationItem[] = [];
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `forge@${currentSlug ?? 'global'}:~/workspace$ `,
  });

  console.log('FORGE Interactive Terminal (type /help for commands, /exit to quit)');
  rl.prompt();

  for await (const line of rl) {
    let trimmed = line.trim();
    if (!trimmed) {
      rl.prompt();
      continue;
    }

    const pickMatch = trimmed.match(/^\/([1-9])$/);
    if (pickMatch && lastElicitations.length > 0) {
      const chosen = lastElicitations[Number(pickMatch[1]) - 1];
      if (chosen) {
        trimmed = chosen.query;
      }
    }

    const proj = currentSlug ? orchestrator.store.getProjectBySlug(currentSlug) : null;
    const session = proj ? orchestrator.getOrCreateActiveSession(proj) : null;
    const res = await dispatchCommand({
      orchestrator,
      rawLine: trimmed,
      activeProjectSlug: currentSlug,
      activeSessionId: session?.id ?? null,
    });

    if (res.activeProjectSlug !== undefined) {
      currentSlug = res.activeProjectSlug ?? null;
      rl.setPrompt(`forge@${currentSlug ?? 'global'}:~/workspace$ `);
    }

    if (res.action === 'exit') {
      console.log(res.output);
      rl.close();
      break;
    } else if (res.action === 'clear') {
      console.clear();
    } else if (res.action === 'chat_stream' && res.chatPrompt) {
      if (!proj || !session) {
        console.error('No active project. Run `forge new <slug>` or `forge open <slug>` first.');
      } else {
        try {
          let full = '';
          for await (const ev of orchestrator.streamChat({
            project: proj,
            sessionId: session.id,
            userMessage: res.chatPrompt,
          })) {
            if (ev.type === 'skill_activated') {
              console.log(`\n[Auto Skill] ${ev.skills.map((s) => `${s.packageName}/${s.name}`).join(', ')}`);
            } else if (ev.type === 'agent_tool') {
              const detail =
                ev.status === 'completed'
                  ? `${ev.count ?? 0} results`
                  : ev.status === 'approval_required'
                    ? `approval required (${ev.approvalId})`
                    : ev.status;
              console.log(`[Agent Tool] ${ev.tool}: ${detail} ("${ev.query}")`);
            } else if (ev.type === 'delta') {
              full += ev.text;
              process.stdout.write(ev.text);
            } else if (ev.type === 'error') {
              console.error(`\n[Error] ${ev.error}`);
            }
          }
          process.stdout.write('\n');
          const parsed = parseAssistantResponse(full);
          if (parsed.elicitations) {
            lastElicitations = parsed.elicitations.items;
            console.log(`\n${parsed.elicitations.message}`);
            parsed.elicitations.items.forEach((item, i) => {
              console.log(`  [/${i + 1}] ${item.label}`);
            });
          } else {
            lastElicitations = [];
          }
        } catch (err) {
          console.error(sanitizeErrorMessage(err));
        }
      }
    } else if (res.output) {
      console.log(res.output);
    }
    rl.prompt();
  }
}
