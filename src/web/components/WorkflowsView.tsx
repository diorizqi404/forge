import { useState } from 'react';
import { Check, Play, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { forgeApi } from '../api.ts';
import type { ProjectDetailResponse } from '../types.ts';

interface WorkflowsViewProps {
  projectDetail: ProjectDetailResponse | null;
  onRefresh: () => Promise<void>;
}

export function WorkflowsView({ projectDetail, onRefresh }: WorkflowsViewProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rationale, setRationale] = useState('');
  const [editingApprovalId, setEditingApprovalId] = useState<string | null>(null);
  const [editedContent, setEditedContent] = useState('');

  if (!projectDetail) {
    return (
      <div className="p-8 text-sm text-slate-400">
        Select or create a project to inspect and run deterministic workflows.
      </div>
    );
  }

  const slug = projectDetail.project.slug;
  const wfState = projectDetail.workflowState;
  const pendingApprovals = projectDetail.pendingApprovals;
  const qualityChecks = projectDetail.qualityChecks;

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setError(null);
    setBusyAction(label);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1F2937] pb-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">
            Proposal Workflow Engine
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            {projectDetail.project.name} ·{' '}
            {wfState
              ? `Run ${wfState.run.id} · Status: ${wfState.run.status.toUpperCase()} · Model: ${wfState.run.selectedModel ?? 'unset'}`
              : 'Not initialized'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!wfState && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('init', () => forgeApi.workflowInit(slug))}
              className="px-4 py-2 text-xs font-medium text-slate-200 bg-[#1B2432] hover:bg-[#253145] border border-[#2A374A] rounded-md min-h-[40px]"
            >
              Initialize Workflow
            </button>
          )}

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runAction('run', () => forgeApi.workflowRun(slug))}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md min-h-[40px]"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{busyAction === 'run' ? 'Executing...' : wfState ? 'Run / Resume' : 'Init & Run'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-md bg-red-950/35 border border-red-900/60 text-xs text-red-300"
        >
          {error}
        </div>
      )}

      {/* Pending Human Approval Gates */}
      {pendingApprovals.length > 0 && (
        <section aria-label="Pending human approvals" className="space-y-4">
          {pendingApprovals.map((apr) => {
            const isEditing = editingApprovalId === apr.id;
            return (
              <div
                key={apr.id}
                className="bg-[#131A24] border border-amber-500/50 rounded-lg p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-amber-400 text-xs font-semibold uppercase tracking-wide">
                      <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      <span>Awaiting Human Approval · {apr.actionType}</span>
                    </div>
                    <h2 className="text-sm font-semibold text-slate-100">{apr.description}</h2>
                    <p className="text-xs text-slate-400">
                      Target: <code className="font-mono text-slate-200">{apr.targetPath}</code> · Reason: {apr.reason}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-400">{apr.id}</span>
                </div>

                {isEditing ? (
                  <div className="space-y-2">
                    <label htmlFor={`edit-apr-${apr.id}`} className="block text-xs text-slate-300">
                      Edit Approved Content
                    </label>
                    <textarea
                      id={`edit-apr-${apr.id}`}
                      rows={10}
                      value={editedContent}
                      onChange={(e) => setEditedContent(e.target.value)}
                      className="w-full bg-[#0B0F17] border border-[#1F2937] rounded-md p-3 font-mono text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
                    />
                  </div>
                ) : (
                  <pre className="bg-[#0B0F17] border border-[#1F2937] rounded-md p-3 font-mono text-xs text-slate-300 overflow-x-auto max-h-64 whitespace-pre-wrap">
                    {apr.diffPreview}
                  </pre>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <input
                    type="text"
                    value={rationale}
                    onChange={(e) => setRationale(e.target.value)}
                    placeholder="Optional decision rationale for audit log..."
                    aria-label="Approval rationale"
                    className="flex-1 min-w-[220px] bg-[#0B0F17] border border-[#1F2937] rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
                  />

                  <div className="flex items-center gap-2 shrink-0">
                    {!isEditing ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingApprovalId(apr.id);
                          setEditedContent(apr.diffPreview);
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-200 bg-[#1B2432] hover:bg-[#243044] border border-[#2A374A] rounded-md min-h-[38px]"
                      >
                        Edit Content
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingApprovalId(null)}
                        className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#1B2432] rounded-md min-h-[38px]"
                      >
                        Cancel Edit
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('reject', () =>
                          forgeApi.decideApproval(slug, apr.id, 'reject', undefined, rationale || 'Rejected in Workflows view'),
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-200 bg-red-950/60 hover:bg-red-900/70 border border-red-800/60 rounded-md min-h-[38px]"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reject</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('approve', async () => {
                          await forgeApi.decideApproval(
                            slug,
                            apr.id,
                            'approve',
                            isEditing ? editedContent : undefined,
                            rationale || 'Approved in Workflows view',
                          );
                          setEditingApprovalId(null);
                          setRationale('');
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 rounded-md min-h-[38px]"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isEditing ? 'Save & Approve' : 'Approve & Continue'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Deterministic Step DAG Table */}
      <section className="bg-[#131A24] border border-[#1F2937] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1F2937] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">
            Standard Proposal DAG Steps
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            {wfState ? `${wfState.steps.filter((s) => s.status === 'succeeded').length}/${wfState.steps.length} succeeded` : '0 steps'}
          </span>
        </div>

        {!wfState ? (
          <div className="p-6 text-xs text-slate-400">
            Click <strong>Init & Run</strong> to start the 12-step proposal pipeline from your ingested rulebook and brief.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1F2937] text-slate-400 bg-[#0F1520]">
                  <th className="py-2.5 px-4 font-medium">#</th>
                  <th className="py-2.5 px-4 font-medium">Step</th>
                  <th className="py-2.5 px-4 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Attempts</th>
                  <th className="py-2.5 px-4 font-medium">Model</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {wfState.steps.map((step, idx) => {
                  const statusTone =
                    step.status === 'succeeded'
                      ? 'text-emerald-400'
                      : step.status === 'awaiting_approval'
                        ? 'text-amber-400'
                        : step.status === 'failed' || step.status === 'cancelled'
                          ? 'text-red-400'
                          : 'text-slate-400';

                  return (
                    <tr key={step.id} className="hover:bg-[#17202D]">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-200">{step.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{step.stepId}</div>
                        {step.outputSummary && (
                          <div className="text-[11px] text-slate-400 mt-0.5 truncate max-w-md">
                            {step.outputSummary}
                          </div>
                        )}
                        {step.errorMessage && (
                          <div className="text-[11px] text-red-400 mt-0.5">{step.errorMessage}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-400">{step.stepType}</td>
                      <td className={`py-2.5 px-4 font-mono uppercase text-[11px] font-semibold ${statusTone}`}>
                        {step.status}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-300">
                        {step.attemptCount}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400 truncate max-w-[160px]">
                        {step.modelId ?? '-'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {step.status === 'failed' && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runAction(`retry-${step.stepId}`, () =>
                                forgeApi.workflowRetry(slug, wfState.run.id, step.stepId),
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-300 bg-amber-950/40 hover:bg-amber-900/50 border border-amber-700/40 rounded mr-1.5"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            <span>Retry</span>
                          </button>
                        )}
                        {(step.status === 'succeeded' || step.status === 'cancelled') && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void runAction(`rerun-${step.stepId}`, () =>
                                forgeApi.workflowRerun(slug, wfState.run.id, step.stepId),
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 bg-[#1B2432] hover:bg-[#253145] border border-[#2A374A] rounded"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            <span>Rerun</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pre-Export Quality Check Report */}
      {qualityChecks && (
        <section className="bg-[#131A24] border border-[#1F2937] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-200">
              Document Quality Checks
            </h2>
            <span
              className={`font-mono text-xs font-semibold ${
                qualityChecks.passed ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {qualityChecks.passed ? 'PASSED' : 'FAILED'}
            </span>
          </div>
          <ul className="divide-y divide-[#1F2937]">
            {qualityChecks.checks.map((c) => (
              <li key={c.name} className="py-2 flex items-center justify-between gap-4 text-xs">
                <div>
                  <span className="font-medium text-slate-200">{c.name}</span>
                  <p className="text-slate-400 text-[11px]">{c.details}</p>
                </div>
                <span className={`font-mono font-semibold ${c.passed ? 'text-emerald-400' : 'text-red-400'}`}>
                  {c.passed ? 'PASS' : 'FAIL'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
