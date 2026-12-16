import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, FileUp, Layers, Loader2, Play, ShieldAlert, Square } from 'lucide-react';
import { formatElapsedSeconds, summarizeThinkingTail } from '../../core/terminal/status.ts';
import { computeCommandSuggestions } from '../../core/terminal/suggestions.ts';
import { forgeApi } from '../api.ts';
import type { ActiveTab, BootstrapResponse, ProjectDetailResponse, TerminalEntry } from '../types.ts';
import { MarkdownSnippetMessage } from './MarkdownSnippetMessage.tsx';

interface TerminalViewProps {
  activeSlug: string | null;
  bootstrap?: BootstrapResponse | null;
  projectDetail: ProjectDetailResponse | null;
  entries: TerminalEntry[];
  onAppendEntries: (items: TerminalEntry[]) => void;
  onUpdateEntryText: (id: string, text: string) => void;
  onClearEntries: () => void;
  onRefreshProject: (slugOverride?: string | null) => Promise<void>;
  onNavigateTab: (tab: ActiveTab) => void;
}

export function TerminalView({
  activeSlug,
  bootstrap,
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
  const [selectedSuggestionIdx, setSelectedSuggestionIdx] = useState<number>(0);
  const [navigatedSuggestions, setNavigatedSuggestions] = useState<boolean>(false);
  const [dismissedSuggestionsFor, setDismissedSuggestionsFor] = useState<string | null>(null);
  const [isDispatching, setIsDispatching] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState('Thinking...');
  const [thinkingPreview, setThinkingPreview] = useState('');
  const [hasStreamedDelta, setHasStreamedDelta] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [showContextDrawer, setShowContextDrawer] = useState(false);

  const isBusy = isDispatching || isStreaming;

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isPinnedToBottomRef = useRef<boolean>(true);

  const allSkills = useMemo(
    () => (bootstrap?.packages ?? []).flatMap((p) => p.skills),
    [bootstrap?.packages],
  );
  const projectSlugs = useMemo(
    () => (bootstrap?.projects ?? []).map((p) => p.slug),
    [bootstrap?.projects],
  );
  const modelIds = useMemo(
    () => (bootstrap?.discovery.models ?? []).map((m) => m.id),
    [bootstrap?.discovery.models],
  );

  const suggestions = useMemo(() => {
    if (!commandInput.trimStart() || dismissedSuggestionsFor === commandInput) {
      return { items: [], inlineGhostSuffix: '', topCommand: null };
    }
    return computeCommandSuggestions({
      query: commandInput,
      history,
      skills: allSkills,
      projectSlugs,
      models: modelIds,
      limit: 7,
    });
  }, [commandInput, dismissedSuggestionsFor, history, allSkills, projectSlugs, modelIds]);

  useEffect(() => {
    setSelectedSuggestionIdx(0);
    setNavigatedSuggestions(false);
  }, [commandInput]);

  // Live elapsed timer whenever terminal is processing, thinking, or streaming
  useEffect(() => {
    if (!isBusy) {
      setElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedMs(0);
    const interval = setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => clearInterval(interval);
  }, [isBusy]);

  // True auto-scroll to latest streamed chunk or thinking indicator
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (isPinnedToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries, isBusy, thinkingPreview, hasStreamedDelta]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distanceFromBottom < 72;
    isPinnedToBottomRef.current = pinned;
    setShowJumpToLatest(!pinned && entries.length > 0);
  };

  const scrollToLatest = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isPinnedToBottomRef.current = true;
    el.scrollTop = el.scrollHeight;
    setShowJumpToLatest(false);
  };

  const applySuggestion = (command: string) => {
    setCommandInput(command);
    setDismissedSuggestionsFor(null);
    setNavigatedSuggestions(false);
    inputRef.current?.focus();
  };

  const executeLine = async (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed || isBusy) {
      return;
    }

    setHistory((prev) => [trimmed, ...prev.filter((h) => h !== trimmed).slice(0, 49)]);
    setHistoryIndex(-1);
    setCommandInput('');
    setDismissedSuggestionsFor(null);
    setNavigatedSuggestions(false);
    setHasStreamedDelta(false);
    setThinkingPreview('');
    setLoadingPhase('Memproses perintah...');
    setIsDispatching(true);
    isPinnedToBottomRef.current = true;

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
    } finally {
      setIsDispatching(false);
    }
  };

  const streamChatPrompt = async (slug: string, sessionId: string, prompt: string) => {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);
    setHasStreamedDelta(false);
    setThinkingPreview('');
    setLoadingPhase('Menyiapkan skill & konteks...');

    const streamId = `asst-${Date.now()}`;
    let streamCreated = false;
    const ensureStreamEntry = () => {
      if (!streamCreated) {
        streamCreated = true;
        onAppendEntries([{ id: streamId, kind: 'assistant', text: '' }]);
      }
    };

    let accumulated = '';
    let accumulatedReasoning = '';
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
            if (payload.type === 'meta' && payload.modelId) {
              setLoadingPhase(`Menghubungkan ke ${payload.modelId}...`);
            } else if (payload.type === 'skill_activated' && payload.skills?.length) {
              const desc = payload.skills.map((s) => `${s.packageName}/${s.name} (${s.reason})`).join(', ');
              setLoadingPhase(`Skill ${payload.skills[0].name} aktif · Thinking...`);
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
              if (payload.status === 'running') {
                setLoadingPhase(`Riset internet: "${(payload.query ?? '').slice(0, 48)}"...`);
              } else {
                setLoadingPhase('Menganalisis hasil & Thinking...');
              }
              onAppendEntries([
                {
                  id: `tool-${Date.now()}-${Math.random()}`,
                  kind: 'meta',
                  text: `[Agent Tool] ${payload.tool} · ${statusText} · query: "${payload.query ?? ''}"`,
                },
              ]);
            } else if (payload.type === 'reasoning' && payload.text) {
              accumulatedReasoning += payload.text;
              setLoadingPhase('Thinking · Reasoning...');
              setThinkingPreview(summarizeThinkingTail(accumulatedReasoning, 110));
            } else if (payload.type === 'delta' && payload.text) {
              ensureStreamEntry();
              setHasStreamedDelta(true);
              setLoadingPhase('Menulis respons...');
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
      setHasStreamedDelta(false);
      setThinkingPreview('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && suggestions.items.length > 0) {
      e.preventDefault();
      setDismissedSuggestionsFor(commandInput);
      setNavigatedSuggestions(false);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (navigatedSuggestions && suggestions.items[selectedSuggestionIdx]) {
        const picked = suggestions.items[selectedSuggestionIdx].command;
        if (picked.endsWith(' ')) {
          applySuggestion(picked);
          return;
        }
        void executeLine(picked);
        return;
      }
      void executeLine(commandInput);
      return;
    }

    if (e.key === 'ArrowRight' && suggestions.inlineGhostSuffix) {
      const target = e.currentTarget;
      if (
        target.selectionStart === commandInput.length &&
        target.selectionEnd === commandInput.length
      ) {
        e.preventDefault();
        applySuggestion(`${commandInput}${suggestions.inlineGhostSuffix}`);
        return;
      }
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.items.length > 0) {
        setNavigatedSuggestions(true);
        setSelectedSuggestionIdx((prev) =>
          prev <= 0 ? suggestions.items.length - 1 : prev - 1,
        );
        return;
      }
      if (history.length === 0) return;
      const nextIdx = Math.min(historyIndex + 1, history.length - 1);
      setHistoryIndex(nextIdx);
      setCommandInput(history[nextIdx]);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.items.length > 0) {
        setNavigatedSuggestions(true);
        setSelectedSuggestionIdx((prev) => (prev + 1) % suggestions.items.length);
        return;
      }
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
      if (suggestions.items.length > 0) {
        e.preventDefault();
        const picked = suggestions.items[selectedSuggestionIdx] ?? suggestions.items[0];
        if (picked) {
          applySuggestion(picked.command);
        }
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
            disabled={!activeSlug || isBusy}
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
        <div className="relative flex-1 min-w-0 flex flex-col bg-[#0D1117]">
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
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
                  Type a prompt, press <code className="text-amber-400">/</code> or{' '}
                  <code className="text-amber-400">@</code> for zsh-style suggestions, or run{' '}
                  <code className="text-amber-400">forge skill list</code>.
                </p>
              </div>
            )}

            {entries.map((entry, idx) => {
              if (entry.kind === 'command' || entry.kind === 'user') {
                return (
                  <div
                    key={entry.id}
                    className="rounded-md bg-[#131A24] border border-[#1F2937] px-3.5 py-2.5"
                  >
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-sky-400 shrink-0 text-xs">
                        {entry.meta ?? `forge@${activeSlug ?? 'global'}:~/workspace$`}
                      </span>
                      <span className="text-slate-100 whitespace-pre-wrap break-words font-sans text-[13px]">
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
                    className="whitespace-pre-wrap break-words text-red-400 bg-red-950/25 border border-red-900/50 rounded-md px-3.5 py-2.5 text-xs"
                  >
                    {entry.text}
                  </pre>
                );
              }

              if (entry.kind === 'meta') {
                return (
                  <div
                    key={entry.id}
                    className="text-amber-300/90 text-[11px] font-mono bg-[#111620] border border-[#242E3F] rounded px-3 py-1.5"
                  >
                    {entry.text}
                  </div>
                );
              }

              if (entry.kind === 'assistant') {
                const isLastAssistant = isStreaming && idx === entries.length - 1;
                return (
                  <div
                    key={entry.id}
                    className="bg-[#131922] border border-[#242E3F] rounded-md px-4 py-3.5 font-sans"
                  >
                    <MarkdownSnippetMessage
                      rawText={entry.text}
                      isStreaming={isLastAssistant}
                      onSelectFollowUp={(query) => void executeLine(query)}
                    />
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

            {/* Animated Thinking / Loading Card before first streamed token arrives */}
            {isBusy && !hasStreamedDelta && (
              <div
                role="status"
                aria-live="polite"
                data-testid="terminal-thinking-indicator"
                className="rounded-md bg-[#131922] border border-amber-500/35 px-4 py-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs font-sans text-amber-300 font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    <span>{loadingPhase}</span>
                    <span className="inline-flex items-center gap-1 ml-0.5" aria-hidden="true">
                      <span className="w-1 h-1 bg-amber-400 animate-pulse" />
                      <span className="w-1 h-1 bg-amber-400/75 animate-pulse [animation-delay:150ms]" />
                      <span className="w-1 h-1 bg-amber-400/50 animate-pulse [animation-delay:300ms]" />
                    </span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                    {formatElapsedSeconds(elapsedMs)}
                  </span>
                </div>
                {thinkingPreview && (
                  <p className="text-[11px] font-mono text-slate-400 truncate pl-6">
                    ↳ {thinkingPreview}
                  </p>
                )}
              </div>
            )}
          </div>

          {showJumpToLatest && (
            <button
              type="button"
              onClick={scrollToLatest}
              className="absolute bottom-24 right-6 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161E29] hover:bg-[#1E293B] border border-[#334155] text-xs font-medium text-sky-300 shadow-lg"
            >
              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Jump to latest</span>
            </button>
          )}

          {/* Zsh-style Command & Skill Autocomplete Palette */}
          {suggestions.items.length > 0 && (
            <div
              role="listbox"
              aria-label="Command suggestions"
              className="mx-4 sm:mx-5 mb-1 rounded-md border border-[#2D3A4F] bg-[#131922] shadow-xl overflow-hidden"
            >
              {suggestions.items.map((item, idx) => {
                const active = idx === selectedSuggestionIdx;
                return (
                  <button
                    key={item.command}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseDown={(ev) => {
                      ev.preventDefault();
                      applySuggestion(item.command);
                    }}
                    className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-4 text-xs font-mono transition-colors ${
                      active ? 'bg-[#1D2636] text-amber-300' : 'text-slate-200 hover:bg-[#18202E]'
                    }`}
                  >
                    <span className="truncate font-medium">{item.command}</span>
                    <span className="text-slate-400 font-sans truncate text-[11px]">
                      {item.description}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Interactive Shell Input Bar with Zsh Inline Ghost Hint */}
          <div className="border-t border-[#1F2937] bg-[#0F1520] px-4 sm:px-5 py-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 font-mono text-[13px]">
              <label
                htmlFor="forge-terminal-input"
                className="text-sky-400 whitespace-nowrap shrink-0 text-xs sm:text-[13px]"
              >
                forge@{activeSlug ?? 'global'}:~/workspace$
              </label>
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 min-w-0 flex items-center">
                  {/* Inline Zsh Ghost Completion Layer */}
                  {suggestions.inlineGhostSuffix && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center whitespace-pre overflow-hidden font-mono text-[13px]"
                    >
                      <span className="invisible">{commandInput}</span>
                      <span className="text-slate-500/75">{suggestions.inlineGhostSuffix}</span>
                    </div>
                  )}
                  <input
                    ref={inputRef}
                    id="forge-terminal-input"
                    type="text"
                    value={commandInput}
                    onChange={(e) => {
                      setDismissedSuggestionsFor(null);
                      setCommandInput(e.target.value);
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder="Type prompt, /help, @skill, or forge <command>..."
                    className="relative z-10 w-full bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none min-h-[36px]"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={() => abortControllerRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-200 bg-red-950/70 hover:bg-red-900/80 border border-red-700/50 rounded-md whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : isDispatching ? (
                  <button
                    type="button"
                    disabled
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-200 bg-[#1B2432] border border-amber-500/40 rounded-md whitespace-nowrap shrink-0"
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Thinking</span>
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
