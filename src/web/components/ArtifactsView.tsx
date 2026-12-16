import { useEffect, useState } from 'react';
import { FileCode2, FileText } from 'lucide-react';
import { forgeApi } from '../api.ts';
import type { ProjectDetailResponse } from '../types.ts';

interface ArtifactsViewProps {
  projectDetail: ProjectDetailResponse | null;
}

export function ArtifactsView({ projectDetail }: ArtifactsViewProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const files = projectDetail?.files ?? [];
  const filteredFiles =
    filterCategory === 'all' ? files : files.filter((f) => f.category === filterCategory);

  useEffect(() => {
    if (!projectDetail || files.length === 0) {
      setSelectedPath(null);
      setFileContent('');
      return;
    }
    if (!selectedPath || !files.some((f) => f.relativePath === selectedPath)) {
      const preferred =
        files.find((f) => f.relativePath.endsWith('main.tex')) ??
        files.find((f) => f.relativePath.startsWith('context/')) ??
        files[0];
      if (preferred) {
        void openFile(preferred.relativePath);
      }
    }
  }, [projectDetail?.project.slug, files.length]);

  const openFile = async (relPath: string) => {
    if (!projectDetail) return;
    setSelectedPath(relPath);
    setLoading(true);
    setError(null);
    try {
      const res = await forgeApi.readFile(projectDetail.project.slug, relPath);
      setFileContent(res.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setFileContent('');
    } finally {
      setLoading(false);
    }
  };

  if (!projectDetail) {
    return (
      <div className="p-8 text-sm text-slate-400">
        Select or create a project to inspect workspace files, modular LaTeX sources, and staged artifacts.
      </div>
    );
  }

  const categories = ['all', 'latex', 'review', 'context', 'knowledge', 'input', 'staging', 'exports'];

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-5 py-3 border-b border-[#1F2937] bg-[#131A24] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm font-semibold text-slate-100">
            Workspace Artifacts & Modular LaTeX Sources
          </h1>
          <p className="text-xs font-mono text-slate-400">
            {projectDetail.project.rootPath}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-[#1F2937] rounded-md overflow-x-auto">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterCategory(cat)}
              className={`px-2.5 py-1 text-xs rounded whitespace-nowrap transition-colors ${
                filterCategory === cat
                  ? 'bg-[#1F2937] text-slate-100 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="w-80 shrink-0 border-r border-[#1F2937] bg-[#101620] overflow-y-auto p-3 space-y-1">
          {filteredFiles.length === 0 ? (
            <p className="text-xs text-slate-500 p-2">No files in this category.</p>
          ) : (
            filteredFiles.map((f) => {
              const isSelected = f.relativePath === selectedPath;
              const lastSlash = f.relativePath.lastIndexOf('/');
              const fileName = lastSlash >= 0 ? f.relativePath.slice(lastSlash + 1) : f.relativePath;
              const dirName = lastSlash >= 0 ? f.relativePath.slice(0, lastSlash + 1) : '';
              return (
                <button
                  key={f.relativePath}
                  type="button"
                  title={f.relativePath}
                  onClick={() => void openFile(f.relativePath)}
                  className={`w-full text-left px-2.5 py-2 rounded-md text-xs flex items-start justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-[#1C2533] text-slate-100 border border-[#2D3B4E]'
                      : 'text-slate-300 hover:bg-[#161F2C] border border-transparent'
                  }`}
                >
                  <span className="flex items-start gap-2 min-w-0">
                    {f.relativePath.endsWith('.tex') ? (
                      <FileCode2 className="w-3.5 h-3.5 shrink-0 text-amber-400 mt-0.5" aria-hidden="true" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 shrink-0 text-slate-400 mt-0.5" aria-hidden="true" />
                    )}
                    <span className="min-w-0">
                      <span className="block font-mono text-slate-200 truncate">{fileName}</span>
                      {dirName && (
                        <span className="block font-mono text-[10px] text-slate-500 truncate">
                          {dirName}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-[10px] text-slate-500 shrink-0 mt-0.5">
                    {f.sizeBytes}B
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 bg-[#0B0F17] overflow-y-auto p-5">
          {!selectedPath ? (
            <p className="text-xs text-slate-400">Select a file from the workspace tree to inspect its contents.</p>
          ) : loading ? (
            <p className="text-xs font-mono text-slate-400">Loading {selectedPath}...</p>
          ) : error ? (
            <p className="text-xs text-red-400">{error}</p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-[#1F2937] pb-2">
                <h2 className="font-mono text-xs font-semibold text-slate-200">{selectedPath}</h2>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {fileContent.split('\n').length} lines
                </span>
              </div>
              <pre className="font-mono text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                {fileContent}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
