import { FolderGit2, ShieldAlert } from 'lucide-react';
import type { ModelInfo, ProjectRecord } from '../../core/types.ts';
import type { ActiveTab, ProjectDetailResponse } from '../types.ts';

interface SidebarProps {
  projects: ProjectRecord[];
  activeSlug: string | null;
  projectDetail: ProjectDetailResponse | null;
  availableModels: ModelInfo[];
  isOpen: boolean;
  onClose?: () => void;
  onSelectProject: (slug: string) => void;
  onSelectModel: (modelId: string) => void;
  onNavigateTab: (tab: ActiveTab) => void;
}

export function Sidebar({
  projects,
  activeSlug,
  projectDetail,
  availableModels,
  isOpen,
  onClose,
  onSelectProject,
  onSelectModel,
  onNavigateTab,
}: SidebarProps) {
  if (!isOpen) {
    return null;
  }

  const currentModel =
    projectDetail?.manifest.models.default ??
    projectDetail?.activeSession.modelId ??
    '';

  const pendingCount = projectDetail?.pendingApprovals.length ?? 0;
  const steps = projectDetail?.workflowState?.steps ?? [];

  return (
    <>
      {onClose && (
        <button
          type="button"
          aria-label="Close workspace sidebar"
          onClick={onClose}
          className="fixed inset-0 top-14 z-30 bg-black/60 md:hidden"
        />
      )}
      <aside
        aria-label="Workspace navigation"
        className="fixed md:static inset-y-0 top-14 md:top-0 left-0 z-40 w-60 shrink-0 bg-[#131A24] border-r border-[#1F2937] flex flex-col justify-between overflow-y-auto"
      >
      <div className="p-4 space-y-6">
        <section>
          <h2 className="text-xs font-semibold text-slate-400 tracking-wide mb-2.5">
            Isolated Projects
          </h2>
          {projects.length === 0 ? (
            <p className="text-xs text-slate-500 leading-relaxed">
              No workspaces initialized. Create one with New Project or run{' '}
              <code className="text-slate-300">forge new</code>.
            </p>
          ) : (
            <ul className="space-y-1">
              {projects.map((p) => {
                const isActive = p.slug === activeSlug;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onSelectProject(p.slug)}
                      className={`w-full text-left px-2.5 py-2 rounded-md text-xs transition-colors flex items-center gap-2 min-h-[36px] ${
                        isActive
                          ? 'bg-[#1C2533] text-slate-100 font-medium border border-[#2D3B4E]'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-[#18212E] border border-transparent'
                      }`}
                    >
                      <FolderGit2 className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="truncate">{p.slug}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {projectDetail && (
          <section className="pt-4 border-t border-[#1F2937] space-y-2.5">
            <label
              htmlFor="sidebar-model-select"
              className="block text-xs font-semibold text-slate-400 tracking-wide"
            >
              Manual Model Selection
            </label>
            <select
              id="sidebar-model-select"
              value={currentModel}
              onChange={(e) => {
                if (e.target.value) {
                  onSelectModel(e.target.value);
                }
              }}
              className="w-full bg-[#0B0F17] border border-[#1F2937] rounded-md px-2.5 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
            >
              <option value="" disabled>
                Select model...
              </option>
              {currentModel &&
                !availableModels.some((m) => m.id === currentModel) && (
                  <option value={currentModel}>{currentModel}</option>
                )}
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 leading-snug">
              Explicit user control · No auto-routing
            </p>
          </section>
        )}

        {projectDetail && (
          <section className="pt-4 border-t border-[#1F2937] space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-400 tracking-wide">
                Proposal Steps
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('workflows')}
                className="text-xs text-amber-500 hover:text-amber-400 whitespace-nowrap shrink-0"
              >
                Inspect
              </button>
            </div>
            {steps.length === 0 ? (
              <p className="text-xs text-slate-500">
                Not initialized. Run <code className="text-slate-300">forge proposal init</code>.
              </p>
            ) : (
              <ul className="space-y-1 font-mono text-[11px] tabular-nums">
                {steps.map((s, idx) => {
                  const statusColor =
                    s.status === 'succeeded'
                      ? 'text-emerald-400'
                      : s.status === 'awaiting_approval'
                        ? 'text-amber-400'
                        : s.status === 'failed' || s.status === 'cancelled'
                          ? 'text-red-400'
                          : 'text-slate-500';
                  return (
                    <li
                      key={s.id}
                      className="flex items-center justify-between gap-2 py-0.5 text-slate-300"
                    >
                      <span className="truncate">
                        {String(idx + 1).padStart(2, '0')}. {s.stepId}
                      </span>
                      <span className={`${statusColor} shrink-0 uppercase text-[10px]`}>
                        {s.status === 'awaiting_approval' ? 'GATE' : s.status}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </div>

      {pendingCount > 0 && (
        <div className="p-4 border-t border-[#1F2937] bg-[#161E2B]">
          <button
            type="button"
            onClick={() => onNavigateTab('workflows')}
            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md bg-amber-600/15 border border-amber-500/40 text-amber-300 hover:bg-amber-600/25 text-xs font-medium transition-colors"
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Pending Approvals</span>
            </span>
            <span className="font-mono tabular-nums font-semibold">{pendingCount}</span>
          </button>
        </div>
      )}
      </aside>
    </>
  );
}
