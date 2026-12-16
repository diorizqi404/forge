import readline from 'node:readline';
import { createCliRenderer } from '@opentui/core';
import { createRoot, useKeyboard, useTerminalDimensions } from '@opentui/react';
import React, { useEffect, useRef, useState } from 'react';
import { dispatchCommand } from '../core/commands/dispatcher.ts';
import type { ForgeOrchestrator } from '../core/orchestrator.ts';
import { sanitizeErrorMessage } from '../core/security/redact.ts';

interface TuiLine {
  id: string;
  role: 'system' | 'user' | 'assistant' | 'error';
  text: string;
}

interface TuiAppProps {
  orchestrator: ForgeOrchestrator;
  initialProjectSlug: string | null;
  onExit: () => void;
}

function ForgeOpenTuiApp({ orchestrator, initialProjectSlug, onExit }: TuiAppProps) {
  const { width, height } = useTerminalDimensions();
  const [activeSlug, setActiveSlug] = useState<string | null>(initialProjectSlug);
  const [inputValue, setInputValue] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [lines, setLines] = useState<TuiLine[]>([
    {
      id: 'welcome',
      role: 'system',
      text: 'FORGE OpenTUI Workspace · Type /help for commands, /model to select model, or /exit to quit.',
    },
  ]);
  const abortRef = useRef<AbortController | null>(null);

  const appendLine = (role: TuiLine['role'], text: string) => {
    setLines((prev) => [...prev.slice(-150), { id: `${Date.now()}-${Math.random()}`, role, text }]);
  };

  const handleSubmit = async (raw: string) => {
    const line = raw.trim();
    if (!line || isBusy) {
      return;
    }
    setInputValue('');
    appendLine('user', `${activeSlug ?? 'global'} > ${line}`);
    setIsBusy(true);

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
        setLines([]);
      } else if (result.action === 'exit') {
        appendLine('system', result.output);
        onExit();
        return;
      } else if (result.action === 'chat_stream' && result.chatPrompt) {
        if (!proj || !session) {
          appendLine('error', 'No active project. Run `forge new <slug>` or `forge open <slug>` first.');
        } else {
          const controller = new AbortController();
          abortRef.current = controller;
          let streamed = '';
          const streamId = `stream-${Date.now()}`;
          setLines((prev) => [...prev, { id: streamId, role: 'assistant', text: '...' }]);
          for await (const ev of orchestrator.streamChat({
            project: proj,
            sessionId: session.id,
            userMessage: result.chatPrompt,
            signal: controller.signal,
          })) {
            if (ev.type === 'skill_activated') {
              const summary = ev.skills.map((s) => `${s.packageName}/${s.name}`).join(', ');
              appendLine('system', `[Auto Skill] ${summary}`);
            } else if (ev.type === 'agent_tool') {
              const detail =
                ev.status === 'completed'
                  ? `${ev.count ?? 0} results`
                  : ev.status === 'approval_required'
                    ? `approval required (${ev.approvalId})`
                    : ev.status;
              appendLine('system', `[Agent Tool] ${ev.tool}: ${detail} ("${ev.query}")`);
            } else if (ev.type === 'delta') {
              streamed += ev.text;
              setLines((prev) =>
                prev.map((item) => (item.id === streamId ? { ...item, text: streamed } : item)),
              );
            } else if (ev.type === 'error') {
              appendLine('error', ev.error);
            }
          }
          abortRef.current = null;
        }
      } else if (result.output) {
        appendLine(result.ok ? 'system' : 'error', result.output);
      }
    } catch (err) {
      appendLine('error', sanitizeErrorMessage(err));
    } finally {
      setIsBusy(false);
    }
  };

  useKeyboard((key) => {
    if (key.ctrl && key.name === 'c') {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        appendLine('system', '[Cancelled active stream]');
      } else {
        onExit();
      }
    }
  });

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const visibleLines = lines.slice(-Math.max(8, height - 8));

  return React.createElement(
    'box',
    {
      flexDirection: 'column',
      width,
      height,
      padding: 1,
      backgroundColor: '#0B0F17',
    },
    React.createElement(
      'box',
      {
        border: true,
        borderColor: '#1F2937',
        paddingX: 1,
        marginBottom: 1,
        justifyContent: 'space-between',
      },
      React.createElement('text', { fg: '#F8FAFC' }, `FORGE · Project: ${activeSlug ?? 'none'}`),
      React.createElement('text', { fg: '#D97706' }, isBusy ? 'RUNNING' : 'READY'),
    ),
    React.createElement(
      'scrollbox',
      {
        flexGrow: 1,
        border: true,
        borderColor: '#1F2937',
        padding: 1,
      },
      ...visibleLines.map((l) =>
        React.createElement(
          'text',
          {
            key: l.id,
            fg:
              l.role === 'error'
                ? '#DC2626'
                : l.role === 'user'
                  ? '#D97706'
                  : l.role === 'assistant'
                    ? '#16A34A'
                    : '#CBD5E1',
          },
          l.text,
        ),
      ),
    ),
    React.createElement(
      'box',
      {
        border: true,
        borderColor: '#334155',
        marginTop: 1,
        paddingX: 1,
      },
      React.createElement('input', {
        focused: true,
        value: inputValue,
        placeholder: 'Type prompt, /help, or forge <command>...',
        onInput: (val: string) => setInputValue(val),
        onSubmit: () => {
          void handleSubmit(inputValue);
        },
      }),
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
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: `forge@${currentSlug ?? 'global'}:~/workspace$ `,
  });

  console.log('FORGE Interactive Terminal (type /help for commands, /exit to quit)');
  rl.prompt();

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) {
      rl.prompt();
      continue;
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
              process.stdout.write(ev.text);
            } else if (ev.type === 'error') {
              console.error(`\n[Error] ${ev.error}`);
            }
          }
          process.stdout.write('\n');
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
