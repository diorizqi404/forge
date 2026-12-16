import React, { useEffect, useRef, useState } from 'react';
import { FileUp, Layers, Play, ShieldAlert, Square } from 'lucide-react';
import { forgeApi } from '../api.ts';
import type { ActiveTab, ProjectDetailResponse, TerminalEntry } from '../types.ts';

interface TerminalViewProps {
  activeSlug: string | null;
  projectDetail: ProjectDetailResponse | null;
  entries: TerminalEntry[];
  onAppendEntries: (items: TerminalEntry[]) => void;
  onUpdateEntryText: (id: string, text: string) => void;
  onClearEntries: () => void;
  onRefreshProject: (slugOverride?: string | null) => Promise<void>;
  onNavigateTab: (tab: ActiveTab) => void;
}

const AUTOCOMPLETE_COMMANDS = [
  '/help',
  '/status',
  '/model',
  '/skills',
  '/search ',
  '/context',
  '/workflow',
  '/approve',
  '/reject',
  '/clear',
  'forge new ',
  'forge open ',
  'forge list',
  'forge status',
  'forge skill list',
  'forge skill run ',
  'forge workflow list',
  'forge workflow run engineering/full-innovation-proposal',
  'forge search ',
  'forge permission external_network allow',
  'forge context inspect',
  'forge proposal init',
  'forge proposal run',
  'forge proposal status',
  'forge proposal resume',
  'forge proposal review',
  'forge proposal export --format pdf',
  'forge doctor',
];

export function TerminalView({
  activeSlug,
  projectDetail,
  entries,
  onAppendEntries,
  onUpdateEntryText,
  onClearEntries,
  onRefreshProject,
  onNavigateTab,
}: TerminalViewProps) {
  const [commandInput, setCommandInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [isStreaming, setIsStreaming] = useState(false);
  const [showContextDrawer, setShowContextDrawer] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [entries.length, isStreaming]);

  const executeLine = async (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed || isStreaming) {
      return;
    }

    setHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIndex(-1);
    setCommandInput('');

    const promptPrefix = `forge@${activeSlug ?? 'global'}:~/workspace$`;
    const isLikelyCommand = trimmed.startsWith('/') || trimmed.startsWith('forge ') || trimmed === 'forge';

    onAppendEntries([
      {
        id: `cmd-${Date.now()}-${Math.random()}`,
        kind: isLikelyCommand ? 'command' : 'user',
        text: trimmed,
        meta: promptPrefix,
      },
    ]);

    try {
      const res = await forgeApi.runCommand(
        trimmed,
        activeSlug,
        projectDetail?.activeSession.id ?? null,
      );

      if (res.action === 'clear') {
        onClearEntries();
        return;
      }

      if (res.action === 'chat_stream' && res.chatPrompt) {
        if (!activeSlug || !projectDetail?.activeSession) {
          onAppendEntries([
            {
              id: `err-${Date.now()}`,
              kind: 'error',
              text: 'No active project. Create one with `forge new <slug>` or click New Project.',
            },
          ]);
          return;
        }

        await streamChatPrompt(activeSlug, projectDetail.activeSession.id, res.chatPrompt);
        return;
      }

      if (res.output) {
        onAppendEntries([
          {
            id: `out-${Date.now()}-${Math.random()}`,
            kind: res.ok ? 'output' : 'error',
            text: res.output,
          },
        ]);
      }

      if (res.action === 'refresh' || res.activeProjectSlug !== activeSlug) {
        await onRefreshProject(res.activeProjectSlug ?? activeSlug);
      }
    } catch (err) {
      onAppendEntries([
        {
          id: `err-${Date.now()}`,
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      ]);
    }
  };

  const streamChatPrompt = async (slug: string, sessionId: string, prompt: string) => {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);

    const streamId = `asst-${Date.now()}`;
    let streamCreated = false;
    const ensureStreamEntry = () => {
      if (!streamCreated) {
        streamCreated = true;
        onAppendEntries([{ id: streamId, kind: 'assistant', text: '' }]);
      }
    };

    let accumulated = '';
    try {
      const response = await fetch('/api/terminal/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectSlug: slug, sessionId, prompt }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const errBody = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        throw new Error((errBody as { error?: string }).error || 'Streaming failed');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const block of events) {
          const lines = block.split('\n');
          const dataLine = lines.find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim()) as {
              type: string;
              text?: string;
              error?: string;
              modelId?: string;
              skills?: Array<{ packageName: string; name: string; reason: string }>;
              tool?: string;
              status?: string;
              query?: string;
              count?: number;
              approvalId?: string;
            };
            if (payload.type === 'skill_activated' && payload.skills?.length) {
              const desc = payload.skills.map((s) => `${s.packageName}/${s.name} (${s.reason})`).join(', ');
              onAppendEntries([
                { id: `skill-${Date.now()}-${Math.random()}`, kind: 'meta', text: `[Auto Skill] ${desc}` },
              ]);
            } else if (payload.type === 'agent_tool' && payload.tool) {
              const statusText =
                payload.status === 'completed'
                  ? `completed (${payload.count ?? 0} results)`
                  : payload.status === 'approval_required'
                    ? `approval required (id: ${payload.approvalId})`
                    : payload.status ?? 'running';
              onAppendEntries([
                {
                  id: `tool-${Date.now()}-${Math.random()}`,
                  kind: 'meta',
                  text: `[Agent Tool] ${payload.tool} · ${statusText} · query: "${payload.query ?? ''}"`,
                },
              ]);
            } else if (payload.type === 'delta' && payload.text) {
              ensureStreamEntry();
              accumulated += payload.text;
              onUpdateEntryText(streamId, accumulated);
            } else if (payload.type === 'error' && payload.error) {
              onAppendEntries([
                { id: `err-${Date.now()}`, kind: 'error', text: payload.error },
              ]);
            }
          } catch {
            // Ignore malformed SSE event
          }
        }
      }

      await onRefreshProject(slug);
    } catch (err) {
      ensureStreamEntry();
      if ((err as Error).name === 'AbortError') {
        onUpdateEntryText(streamId, `${accumulated}\n[Cancelled by user (Ctrl+C)]`);
      } else {
        onUpdateEntryText(
          streamId,
          `Error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } finally {
      abortControllerRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void executeLine(commandInput);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(historyIndex + 1, history.length - 1);
      setHistoryIndex(nextIdx);
      setCommandInput(history[nextIdx]);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setCommandInput('');
      } else {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setCommandInput(history[nextIdx]);
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const match = AUTOCOMPLETE_COMMANDS.find((c) => c.startsWith(commandInput));
      if (match) {
        setCommandInput(match);
      }
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'c' && isStreaming) {
      e.preventDefault();
      abortControllerRef.current?.abort();
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      onClearEntries();
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeSlug) return;
    e.target.value = '';

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      const res = await forgeApi.ingestContextFile(activeSlug, file.name, base64, 'base64');
      onAppendEntries([
        {
          id: `ing-${Date.now()}`,
          kind: 'output',
          text: `Ingested "${res.originalRelativePath}" -> "${res.extractedRelativePath}"${res.totalPages ? ` (${res.totalPages} pages)` : ''}${res.warnings.length ? `\nWarnings: ${res.warnings.join('; ')}` : ''}`,
        },
      ]);
      await onRefreshProject(activeSlug);
    } catch (err) {
      onAppendEntries([
        {
          id: `ing-err-${Date.now()}`,
          kind: 'error',
          text: `Context ingestion failed: ${err instanceof Error ? err.message : String(err)}`,
        },
      ]);
    }
  };

  const pendingApprovals = projectDetail?.pendingApprovals ?? [];
  const contextLayers = projectDetail?.contextInspection.layers ?? [];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-5 py-3 border-b border-[#1F2937] bg-[#131A24]">
        <div className="flex items-center gap-3 text-xs text-slate-400 min-w-0">
          <span className="font-medium text-slate-200 truncate">
            {projectDetail ? `${projectDetail.project.name} (${projectDetail.project.slug})` : 'No Active Project'}
          </span>
          {projectDetail && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-400 whitespace-nowrap">
                {projectDetail.manifest.context.include.length} context files
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.md,.txt,.tex,.yaml,.yml,.json"
            onChange={handleFileUpload}
            className="hidden"
            aria-label="Upload rulebook or brief"
          />
          <button
            type="button"
            disabled={!activeSlug}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#1B2432] hover:bg-[#232F41] border border-[#2A374A] disabled:opacity-40 rounded-md whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Context</span>
          </button>

          <button
            type="button"
            disabled={!activeSlug}
            onClick={() => setShowContextDrawer((v) => !v)}
            aria-expanded={showContextDrawer}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#1B2432] hover:bg-[#232F41] border border-[#2A374A] disabled:opacity-40 rounded-md whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Inspect Context</span>
          </button>

          <button
            type="button"
            disabled={!activeSlug || isStreaming}
            onClick={() => void executeLine('forge proposal run')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 rounded-md whitespace-nowrap shrink-0 min-h-[36px]"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Run Proposal</span>
          </button>
        </div>
      </div>

      {/* Pending Approval Gate Banner */}
      {pendingApprovals.length > 0 && (
        <div className="px-5 py-3 bg-amber-950/35 border-b border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>
              <strong>Approval Required:</strong> {pendingApprovals[0].description} (
              <code className="font-mono text-amber-100">{pendingApprovals[0].targetPath}</code>)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('workflows')}
              className="px-3 py-1.5 text-xs font-medium text-amber-100 bg-amber-900/50 hover:bg-amber-900/80 border border-amber-500/40 rounded-md whitespace-nowrap"
            >
              Review Diff
            </button>
            <button
              type="button"
              onClick={() => void executeLine(`/approve ${pendingApprovals[0].id}`)}
              className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 rounded-md whitespace-nowrap"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => void executeLine(`/reject ${pendingApprovals[0].id}`)}
              className="px-3 py-1.5 text-xs font-medium text-red-200 bg-red-950/60 hover:bg-red-900/70 border border-red-700/50 rounded-md whitespace-nowrap"
            >
              Reject
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Terminal Scrollback Buffer */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#0B0F17]">
          <div
            role="log"
            aria-label="Forge terminal output"
            aria-live="polite"
            className="flex-1 overflow-y-auto px-5 py-4 space-y-3 font-mono text-[13px] leading-relaxed"
          >
            {entries.length === 0 && (
              <div className="text-slate-400 space-y-2 py-4">
                <p className="text-slate-200 font-semibold">
                  FORGE Local-First Engineering Terminal
                </p>
                <p>
                  Type a prompt to discuss the active project, or run explicit commands such as{' '}
                  <code className="text-amber-400">/help</code>,{' '}
                  <code className="text-amber-400">forge status</code>,{' '}
                  <code className="text-amber-400">forge proposal run</code>, or{' '}
                  <code className="text-amber-400">forge doctor</code>.
                </p>
              </div>
            )}

            {entries.map((entry) => {
              if (entry.kind === 'command' || entry.kind === 'user') {
                return (
                  <div key={entry.id} className="pt-1">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-emerald-400 shrink-0">
                        {entry.meta ?? `forge@${activeSlug ?? 'global'}:~/workspace$`}
                      </span>
                      <span className="text-slate-100 whitespace-pre-wrap break-words">
                        {entry.text}
                      </span>
                    </div>
                  </div>
                );
              }

              if (entry.kind === 'error') {
                return (
                  <pre
                    key={entry.id}
                    className="whitespace-pre-wrap break-words text-red-400 bg-red-950/25 border border-red-900/50 rounded-md px-3 py-2 text-xs"
                  >
                    {entry.text}
                  </pre>
                );
              }

              if (entry.kind === 'meta') {
                return (
                  <div
                    key={entry.id}
                    className="text-amber-300/90 text-[11px] font-mono border-l-2 border-amber-500/50 pl-2.5 py-0.5"
                  >
                    {entry.text}
                  </div>
                );
              }

              if (entry.kind === 'assistant') {
                return (
                  <div
                    key={entry.id}
                    className="whitespace-pre-wrap break-words text-slate-200 bg-[#131A24] border border-[#1F2937] rounded-md px-4 py-3 text-[13px]"
                  >
                    {entry.text || (isStreaming ? 'Streaming response...' : '')}
                  </div>
                );
              }

              return (
                <pre
                  key={entry.id}
                  className="whitespace-pre-wrap break-words text-slate-300 text-xs leading-relaxed"
                >
                  {entry.text}
                </pre>
              );
            })}
            <div ref={scrollEndRef} />
          </div>

          {/* Interactive Shell Input Bar */}
          <div className="border-t border-[#1F2937] bg-[#0F1520] px-4 sm:px-5 py-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 font-mono text-[13px]">
              <label
                htmlFor="forge-terminal-input"
                className="text-emerald-400 whitespace-nowrap shrink-0 text-xs sm:text-[13px]"
              >
                forge@{activeSlug ?? 'global'}:~/workspace$
              </label>
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <input
                  id="forge-terminal-input"
                  type="text"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Type prompt, /help, or forge <command>..."
                  className="flex-1 min-w-0 bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none min-h-[36px]"
                  autoComplete="off"
                  spellCheck={false}
                />
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={() => abortControllerRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-200 bg-red-950/70 hover:bg-red-900/80 border border-red-700/50 rounded-md whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void executeLine(commandInput)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#1B2432] hover:bg-[#243042] border border-[#2A374A] rounded-md whitespace-nowrap shrink-0"
                  >
                    Run
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Collapsible 6-Layer Context Inspector Drawer */}
        {showContextDrawer && projectDetail && (
          <aside
            aria-label="Context layer inspector"
            className="w-80 shrink-0 border-l border-[#1F2937] bg-[#131A24] p-4 overflow-y-auto space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-200">
                6-Layer Context Stack
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                ~{projectDetail.contextInspection.totalEstimatedTokens} tok
              </span>
            </div>
            <ul className="space-y-2.5">
              {contextLayers.map((layer, idx) => (
                <li
                  key={`${layer.layer}-${layer.source}-${idx}`}
                  className="p-2.5 rounded-md bg-[#0B0F17] border border-[#1F2937] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-amber-400 truncate">{layer.layer}</span>
                    <span className={layer.included ? 'text-emerald-400' : 'text-slate-500'}>
                      {layer.included ? 'INCLUDED' : 'EXCLUDED'}
                    </span>
                  </div>
                  <p className="text-xs font-mono text-slate-300 break-all">{layer.source}</p>
                  <p className="text-[11px] text-slate-500">
                    {layer.chars} chars · {layer.reason}
                  </p>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}
