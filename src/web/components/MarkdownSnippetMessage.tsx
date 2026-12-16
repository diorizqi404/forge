import React, { useState } from 'react';
import { ArrowRight, Check, Copy, Loader2 } from 'lucide-react';
import { parseAssistantResponse } from '../../core/terminal/suggestions.ts';

interface MarkdownSnippetMessageProps {
  rawText: string;
  isStreaming?: boolean;
  onSelectFollowUp?: (query: string) => void;
}

type Segment =
  | { type: 'text'; body: string }
  | { type: 'code'; lang: string; code: string };

function splitCodeBlocks(markdown: string): Segment[] {
  const segments: Segment[] = [];
  const fenceRegex = /```([a-z0-9_-]*)\n([\s\S]*?)```/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(markdown)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', body: markdown.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      lang: match[1] || 'snippet',
      code: match[2].replace(/\n$/, ''),
    });
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < markdown.length) {
    segments.push({ type: 'text', body: markdown.slice(lastIndex) });
  }
  return segments;
}

function renderInlineMarkdown(line: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  // Match **bold** or `inline code`
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRegex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      parts.push(line.slice(lastIdx, m.index));
    }
    const token = m[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={`${m.index}-b`} className="font-semibold text-slate-100">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`${m.index}-c`}
          className="font-mono text-[12px] text-amber-300 bg-[#0B0F17] px-1.5 py-0.5 rounded border border-[#242E3F]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts;
}

function CodeSnippetCard({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-2.5 rounded-md border border-[#242E3F] bg-[#0B0F17] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#101621] border-b border-[#1E2736] text-[11px] font-mono text-slate-400">
        <span>{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto font-mono text-[12px] leading-relaxed text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownSnippetMessage({
  rawText,
  isStreaming,
  onSelectFollowUp,
}: MarkdownSnippetMessageProps) {
  const parsed = parseAssistantResponse(rawText);
  const segments = splitCodeBlocks(parsed.cleanMarkdown);

  return (
    <div className="space-y-2.5 text-[13px] leading-relaxed text-slate-200">
      {segments.length === 0 && isStreaming && (
        <div className="inline-flex items-center gap-2 text-amber-300 font-mono text-xs">
          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          <span>Menunggu respons...</span>
        </div>
      )}

      {segments.map((seg, idx) => {
        if (seg.type === 'code') {
          return <CodeSnippetCard key={`code-${idx}`} lang={seg.lang} code={seg.code} />;
        }

        const lines = seg.body.split('\n');
        return (
          <div key={`txt-${idx}`} className="space-y-1.5">
            {lines.map((line, lineIdx) => {
              const trimmed = line.trim();
              if (!trimmed) {
                return <div key={`sp-${lineIdx}`} className="h-1" />;
              }
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={`h3-${lineIdx}`} className="text-xs font-semibold text-sky-300 pt-1">
                    {renderInlineMarkdown(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={`h2-${lineIdx}`} className="text-sm font-semibold text-sky-300 pt-1.5">
                    {renderInlineMarkdown(trimmed.slice(3))}
                  </h3>
                );
              }
              if (trimmed.startsWith('# ')) {
                return (
                  <h2 key={`h1-${lineIdx}`} className="text-sm font-bold text-amber-300 pt-1.5">
                    {renderInlineMarkdown(trimmed.slice(2))}
                  </h2>
                );
              }
              if (/^(\*|-)\s+/.test(trimmed)) {
                return (
                  <div key={`li-${lineIdx}`} className="flex items-start gap-2 pl-2">
                    <span className="text-sky-400 select-none shrink-0">•</span>
                    <div className="min-w-0 flex-1">{renderInlineMarkdown(trimmed.replace(/^(\*|-)\s+/, ''))}</div>
                  </div>
                );
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
                return (
                  <div key={`ol-${lineIdx}`} className="flex items-start gap-2 pl-2">
                    <span className="text-sky-400 font-mono text-xs select-none shrink-0 pt-0.5">
                      {numMatch?.[1]}
                    </span>
                    <div className="min-w-0 flex-1">{renderInlineMarkdown(numMatch?.[2] ?? trimmed)}</div>
                  </div>
                );
              }
              return <p key={`p-${lineIdx}`}>{renderInlineMarkdown(line)}</p>;
            })}
          </div>
        );
      })}

      {parsed.elicitations && (
        <div className="mt-3 pt-3 border-t border-[#242E3F] space-y-2">
          <p className="text-xs font-medium text-sky-300">{parsed.elicitations.message}</p>
          <div className="flex flex-col gap-1.5">
            {parsed.elicitations.items.map((item, idx) => (
              <button
                key={`${idx}-${item.label}`}
                type="button"
                onClick={() => onSelectFollowUp?.(item.query)}
                className="w-full text-left flex items-center justify-between gap-3 px-3 py-2 rounded-md bg-[#0F1520] hover:bg-[#192233] border border-[#263042] hover:border-sky-400/50 text-xs text-slate-200 transition-colors"
              >
                <span className="min-w-0 flex-1">{item.label}</span>
                <ArrowRight className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
      {isStreaming && segments.length > 0 && (
        <div className="inline-flex items-center gap-2 pt-1 text-[11px] font-mono text-amber-300/90">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          <span>Menulis respons</span>
          <span className="inline-block w-1.5 h-3.5 bg-amber-400 animate-pulse" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
