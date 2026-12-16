import React, { useState } from 'react';
import { X } from 'lucide-react';
import { forgeApi } from '../api.ts';

interface NewProjectModalProps {
  isOpen: boolean;
  defaultModel: string | null;
  onClose: () => void;
  onCreated: (slug: string) => void;
}

export function NewProjectModal({
  isOpen,
  defaultModel,
  onClose,
  onCreated,
}: NewProjectModalProps) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedSlug = slug.trim().toLowerCase();
    if (!trimmedSlug) {
      setError('Project slug is required (for example: garuda-sprint-2027).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await forgeApi.createProject({
        slug: trimmedSlug,
        name: name.trim() || trimmedSlug,
        description: description.trim() || 'Isolated Forge project workspace',
        defaultModel,
      });
      setSlug('');
      setName('');
      setDescription('');
      onCreated(res.project.slug);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-md bg-[#131A24] border border-[#1F2937] rounded-lg p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 id="new-project-title" className="text-base font-semibold text-slate-100">
            Create Isolated Project Workspace
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-[#1F2937]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="new-project-slug" className="block text-xs font-medium text-slate-300 mb-1.5">
              Project Slug
            </label>
            <input
              id="new-project-slug"
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="e.g. garuda-2027"
              className="w-full bg-[#0B0F17] border border-[#1F2937] rounded-md px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
              autoFocus
            />
          </div>

          <div>
            <label htmlFor="new-project-name" className="block text-xs font-medium text-slate-300 mb-1.5">
              Project Name
            </label>
            <input
              id="new-project-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Garuda Smart Grid Proposal"
              className="w-full bg-[#0B0F17] border border-[#1F2937] rounded-md px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
            />
          </div>

          <div>
            <label htmlFor="new-project-desc" className="block text-xs font-medium text-slate-300 mb-1.5">
              Description
            </label>
            <textarea
              id="new-project-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Competition scope or engineering objective"
              className="w-full bg-[#0B0F17] border border-[#1F2937] rounded-md px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/60"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#1A2332] rounded-md min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md min-h-[40px]"
            >
              {submitting ? 'Creating...' : 'Create Workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
