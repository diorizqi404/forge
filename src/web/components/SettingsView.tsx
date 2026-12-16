import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { forgeApi } from '../api.ts';
import type { BootstrapResponse, DoctorReport } from '../types.ts';

interface SettingsViewProps {
  bootstrap: BootstrapResponse | null;
  onRefreshBootstrap: () => Promise<void>;
}

export function SettingsView({ bootstrap, onRefreshBootstrap }: SettingsViewProps) {
  const [doctor, setDoctor] = useState<DoctorReport | null>(null);
  const [loadingDoctor, setLoadingDoctor] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState(bootstrap?.settings.baseUrl ?? 'http://127.0.0.1:20128/v1');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadDoctor = async () => {
    setLoadingDoctor(true);
    try {
      const report = await forgeApi.doctor();
      setDoctor(report);
    } finally {
      setLoadingDoctor(false);
    }
  };

  useEffect(() => {
    void loadDoctor();
  }, []);

  useEffect(() => {
    if (bootstrap?.settings.baseUrl) {
      setBaseUrlInput(bootstrap.settings.baseUrl);
    }
  }, [bootstrap?.settings.baseUrl]);

  const handleToggleTestAdapter = async (enabled: boolean) => {
    setSaving(true);
    setFeedback(null);
    try {
      await forgeApi.updateSettings({ useTestAdapter: enabled });
      await onRefreshBootstrap();
      await loadDoctor();
      setFeedback(enabled ? 'Offline Test Adapter enabled.' : 'Live OmniRoute Gateway mode enabled.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBaseUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await forgeApi.updateSettings({ baseUrl: baseUrlInput.trim() });
      await onRefreshBootstrap();
      await loadDoctor();
      setFeedback('OmniRoute endpoint saved.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6 max-w-5xl">
      <div className="border-b border-[#1F2937] pb-4">
        <h1 className="text-lg font-semibold text-slate-100">
          Environment, OmniRoute Gateway & System Doctor
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          API keys stay strictly in server environment variables (<code className="font-mono text-slate-200">OMNIROUTE_API_KEY</code>) and are never exposed to browser storage or project manifests.
        </p>
      </div>

      {feedback && (
        <p className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-800/50 rounded-md px-3 py-2">
          {feedback}
        </p>
      )}

      {/* OmniRoute Gateway & Adapter Controls */}
      <section className="bg-[#131A24] border border-[#1F2937] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-200">AI Gateway Configuration</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Provider: OmniRoute OpenAI-compatible <code className="font-mono text-slate-300">/v1</code> · Server key present:{' '}
              <span className="font-mono text-slate-200">
                {bootstrap?.settings.hasApiKey ? 'YES (env)' : 'NO'}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleToggleTestAdapter(!bootstrap?.settings.useTestAdapter)}
              className={`px-3.5 py-2 text-xs font-medium rounded-md border min-h-[38px] ${
                bootstrap?.settings.useTestAdapter
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-[#1B2432] border-[#2A374A] text-slate-200'
              }`}
            >
              {bootstrap?.settings.useTestAdapter ? 'Test Adapter: ON' : 'Test Adapter: OFF'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveBaseUrl} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[260px]">
            <label htmlFor="omniroute-base-url" className="block text-xs font-medium text-slate-300 mb-1.5">
              OmniRoute Base URL
            </label>
            <input
              id="omniroute-base-url"
              type="url"
              value={baseUrlInput}
              onChange={(e) => setBaseUrlInput(e.target.value)}
              className="w-full bg-[#0B0F17] border border-[#1F2937] rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-md min-h-[38px]"
          >
            Save Endpoint
          </button>
        </form>
      </section>

      {/* Forge Doctor Table */}
      <section className="bg-[#131A24] border border-[#1F2937] rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-[#1F2937] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-200">
              System Diagnostics (<code className="font-mono text-amber-400">forge doctor</code>)
            </h2>
            {doctor && (
              <p className="text-xs font-mono text-slate-400 mt-0.5">
                {doctor.platform} · FORGE_HOME={doctor.forgeHome}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={loadingDoctor}
            onClick={() => void loadDoctor()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#1B2432] hover:bg-[#253145] border border-[#2A374A] rounded-md"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Re-check</span>
          </button>
        </div>

        {doctor && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1F2937] bg-[#0F1520] text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Component</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Version / Location</th>
                  <th className="py-2.5 px-4 font-medium">Required For</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {doctor.checks.map((chk) => (
                  <tr key={chk.name}>
                    <td className="py-2.5 px-4 font-mono text-slate-200">{chk.name}</td>
                    <td
                      className={`py-2.5 px-4 font-mono font-semibold ${
                        chk.available ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {chk.available ? 'OK' : 'MISSING'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400">
                      {chk.version ?? chk.path ?? chk.installHint ?? '-'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{chk.requiredFor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Linux Setup Helper */}
      {doctor && (
        <section className="bg-[#131A24] border border-[#1F2937] rounded-lg p-5 space-y-2.5">
          <h2 className="text-sm font-semibold text-slate-200">
            Linux TeX Live & Pandoc Installer (<code className="font-mono text-amber-400">scripts/install-linux-deps.sh</code>)
          </h2>
          <p className="text-xs text-slate-400">
            <code className="font-mono text-slate-300">xelatex</code>,{' '}
            <code className="font-mono text-slate-300">lualatex</code>, and{' '}
            <code className="font-mono text-slate-300">pandoc</code> are Linux OS binaries (not npm packages). Run this helper script locally on Linux to enable direct PDF and DOCX export:
          </p>
          <pre className="bg-[#0B0F17] border border-[#1F2937] rounded-md p-3 font-mono text-xs text-slate-300 overflow-x-auto">
            {doctor.linuxInstallScript}
          </pre>
        </section>
      )}
    </div>
  );
}
