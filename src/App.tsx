/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { PanelLeft, Plus } from 'lucide-react';
import { forgeApi } from './web/api.ts';
import { ArtifactsView } from './web/components/ArtifactsView.tsx';
import { NewProjectModal } from './web/components/NewProjectModal.tsx';
import { SettingsView } from './web/components/SettingsView.tsx';
import { Sidebar } from './web/components/Sidebar.tsx';
import { TerminalView } from './web/components/TerminalView.tsx';
import { WorkflowsView } from './web/components/WorkflowsView.tsx';
import type {
  ActiveTab,
  BootstrapResponse,
  ProjectDetailResponse,
  TerminalEntry,
} from './web/types.ts';

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [projectDetail, setProjectDetail] = useState<ProjectDetailResponse | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('terminal');
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entriesByProject, setEntriesByProject] = useState<Record<string, TerminalEntry[]>>({});

  const refreshBootstrapAndProject = useCallback(async (slugOverride?: string | null) => {
    try {
      const boot = await forgeApi.bootstrap();
      setBootstrap(boot);
      const targetSlug =
        slugOverride !== undefined
          ? slugOverride
          : activeSlug && boot.projects.some((p) => p.slug === activeSlug)
            ? activeSlug
            : boot.projects[0]?.slug ?? null;

      setActiveSlug(targetSlug);
      if (targetSlug) {
        const detail = await forgeApi.getProject(targetSlug);
        setProjectDetail(detail);
        setEntriesByProject((prev) => {
          if (prev[targetSlug]) return prev;
          const hydrated: TerminalEntry[] = detail.messages.map((m) => ({
            id: m.id,
            kind: m.role === 'user' ? 'user' : m.role === 'assistant' ? 'assistant' : 'output',
            text: m.content,
            meta: m.role === 'user' ? `forge@${targetSlug}:~/workspace$` : undefined,
          }));
          return { ...prev, [targetSlug]: hydrated };
        });
      } else {
        setProjectDetail(null);
      }
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeSlug]);

  useEffect(() => {
    void refreshBootstrapAndProject();
  }, []);

  const handleSelectProject = async (slug: string) => {
    setActiveSlug(slug);
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setSidebarOpen(false);
    }
    await refreshBootstrapAndProject(slug);
  };

  const handleSelectModel = async (modelId: string) => {
    if (!activeSlug) return;
    await forgeApi.setProjectModel(activeSlug, modelId, projectDetail?.activeSession.id);
    await refreshBootstrapAndProject(activeSlug);
  };

  const entryBucketKey = activeSlug ?? '__global__';
  const currentEntries = entriesByProject[entryBucketKey] ?? [];

  const handleAppendEntries = (items: TerminalEntry[]) => {
    setEntriesByProject((prev) => ({
      ...prev,
      [entryBucketKey]: [...(prev[entryBucketKey] ?? []), ...items],
    }));
  };

  const handleUpdateEntryText = (id: string, text: string) => {
    setEntriesByProject((prev) => ({
      ...prev,
      [entryBucketKey]: (prev[entryBucketKey] ?? []).map((item) =>
        item.id === id ? { ...item, text } : item,
      ),
    }));
  };

  const handleClearEntries = () => {
    setEntriesByProject((prev) => ({ ...prev, [entryBucketKey]: [] }));
  };

  const navTabs: Array<{ id: ActiveTab; label: string }> = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'workflows', label: 'Workflows' },
    { id: 'artifacts', label: 'Artifacts' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div className="h-screen flex flex-col bg-[#0B0F17] text-slate-100 overflow-hidden">
      {/* 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 border-b border-[#1F2937] bg-[#131A24] px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-4 md:gap-8">
        {/* Zone 1: Brand wordmark + sidebar toggle */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label={sidebarOpen ? 'Collapse workspace sidebar' : 'Expand workspace sidebar'}
            className="p-2 rounded-md text-slate-400 hover:text-slate-100 hover:bg-[#1C2533] transition-colors"
          >
            <PanelLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <span className="text-sm sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            FORGE
          </span>
        </div>

        {/* Zone 2: Concise single-line navigation tabs */}
        <nav aria-label="Primary workspace views" className="flex items-center gap-2.5 sm:gap-6 overflow-x-auto min-w-0">
          {navTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`py-4 text-[11px] sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-amber-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action Button */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setNewModalOpen(true)}
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[38px]"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">New Project</span>
            <span className="sm:hidden">New</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          projects={bootstrap?.projects ?? []}
          activeSlug={activeSlug}
          projectDetail={projectDetail}
          availableModels={bootstrap?.discovery.models ?? []}
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          onSelectProject={(slug) => void handleSelectProject(slug)}
          onSelectModel={(modelId) => void handleSelectModel(modelId)}
          onNavigateTab={(tab) => {
            setActiveTab(tab);
            if (typeof window !== 'undefined' && window.innerWidth < 768) {
              setSidebarOpen(false);
            }
          }}
        />

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden bg-[#0B0F17]">
          {loading ? (
            <div className="p-8 text-xs font-mono text-slate-400">
              Initializing FORGE Core Orchestrator...
            </div>
          ) : loadError ? (
            <div className="p-8 space-y-3">
              <p className="text-sm text-red-400">{loadError}</p>
              <button
                type="button"
                onClick={() => void refreshBootstrapAndProject()}
                className="px-4 py-2 text-xs font-medium bg-[#1B2432] text-slate-200 rounded-md"
              >
                Retry Connection
              </button>
            </div>
          ) : activeTab === 'terminal' ? (
            <TerminalView
              activeSlug={activeSlug}
              bootstrap={bootstrap}
              projectDetail={projectDetail}
              entries={currentEntries}
              onAppendEntries={handleAppendEntries}
              onUpdateEntryText={handleUpdateEntryText}
              onClearEntries={handleClearEntries}
              onRefreshProject={refreshBootstrapAndProject}
              onNavigateTab={setActiveTab}
            />
          ) : activeTab === 'workflows' ? (
            <WorkflowsView
              projectDetail={projectDetail}
              onRefresh={() => refreshBootstrapAndProject(activeSlug)}
            />
          ) : activeTab === 'artifacts' ? (
            <ArtifactsView projectDetail={projectDetail} />
          ) : (
            <SettingsView
              bootstrap={bootstrap}
              onRefreshBootstrap={() => refreshBootstrapAndProject(activeSlug)}
            />
          )}
        </main>
      </div>

      <NewProjectModal
        isOpen={newModalOpen}
        defaultModel={bootstrap?.settings.defaultModel ?? null}
        onClose={() => setNewModalOpen(false)}
        onCreated={(slug) => void refreshBootstrapAndProject(slug)}
      />
    </div>
  );
}
