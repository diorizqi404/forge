import type { BootstrapResponse, DoctorReport, ProjectDetailResponse } from './types.ts';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

export const forgeApi = {
  bootstrap: () => jsonFetch<BootstrapResponse>('/api/bootstrap'),
  doctor: () => jsonFetch<DoctorReport>('/api/doctor'),
  updateSettings: (payload: {
    useTestAdapter?: boolean;
    defaultModel?: string | null;
    baseUrl?: string;
  }) =>
    jsonFetch<{
      settings: BootstrapResponse['settings'];
      discovery: BootstrapResponse['discovery'];
    }>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createProject: (payload: { slug: string; name?: string; description?: string; defaultModel?: string | null }) =>
    jsonFetch<{ project: ProjectDetailResponse['project'] }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getProject: (slug: string) => jsonFetch<ProjectDetailResponse>(`/api/projects/${encodeURIComponent(slug)}`),
  setProjectModel: (slug: string, modelId: string, sessionId?: string) =>
    jsonFetch<{ ok: boolean; modelId: string }>(`/api/projects/${encodeURIComponent(slug)}/model`, {
      method: 'POST',
      body: JSON.stringify({ modelId, sessionId }),
    }),
  ingestContextFile: (slug: string, filename: string, content: string, encoding: 'utf8' | 'base64') =>
    jsonFetch<{
      originalRelativePath: string;
      extractedRelativePath: string;
      totalPages: number | null;
      warnings: string[];
    }>(`/api/projects/${encodeURIComponent(slug)}/context`, {
      method: 'POST',
      body: JSON.stringify({ filename, content, encoding }),
    }),
  readFile: (slug: string, relativePath: string) =>
    jsonFetch<{ relativePath: string; content: string }>(
      `/api/projects/${encodeURIComponent(slug)}/files/read?path=${encodeURIComponent(relativePath)}`,
    ),
  runCommand: (line: string, activeProjectSlug: string | null, activeSessionId: string | null) =>
    jsonFetch<{
      ok: boolean;
      output: string;
      activeProjectSlug?: string | null;
      action?: 'clear' | 'exit' | 'chat_stream' | 'refresh';
      chatPrompt?: string;
      error?: string;
    }>('/api/terminal/command', {
      method: 'POST',
      body: JSON.stringify({ line, activeProjectSlug, activeSessionId }),
    }),
  workflowInit: (slug: string) =>
    jsonFetch(`/api/projects/${encodeURIComponent(slug)}/workflow/init`, { method: 'POST' }),
  workflowRun: (slug: string) =>
    jsonFetch(`/api/projects/${encodeURIComponent(slug)}/workflow/run`, { method: 'POST' }),
  workflowResume: (slug: string) =>
    jsonFetch(`/api/projects/${encodeURIComponent(slug)}/workflow/resume`, { method: 'POST' }),
  workflowRetry: (slug: string, runId: string, stepId: string) =>
    jsonFetch(`/api/projects/${encodeURIComponent(slug)}/workflow/retry`, {
      method: 'POST',
      body: JSON.stringify({ runId, stepId }),
    }),
  workflowRerun: (slug: string, runId: string, stepId: string) =>
    jsonFetch(`/api/projects/${encodeURIComponent(slug)}/workflow/rerun`, {
      method: 'POST',
      body: JSON.stringify({ runId, stepId }),
    }),
  decideApproval: (
    slug: string,
    approvalId: string,
    decision: 'approve' | 'reject',
    editedContent?: string,
    rationale?: string,
  ) =>
    jsonFetch(`/api/projects/${encodeURIComponent(slug)}/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, editedContent, rationale }),
    }),
};
