import fs from 'node:fs';
import path from 'node:path';
import {
  ensureForgeHomeInitialized,
  loadGlobalSettings,
  resolveEffectiveOmniRouteApiKey,
  resolveEffectiveOmniRouteBaseUrl,
  saveGlobalSettings,
  updateCachedModels,
} from './config/global-config.ts';
import { OmniRouteProvider } from './ai/omniroute-provider.ts';
import { TestAIProvider } from './ai/test-provider.ts';
import { persistModelSelection, resolveModelSelection } from './ai/model-resolver.ts';
import type { AIProvider, CompletionEvent, ModelInfo } from './ai/provider.ts';
import { ApprovalManager } from './approval/approval-manager.ts';
import { assembleContext } from './context/context-manager.ts';
import { ingestDocument, type IngestionResult } from './context/ingestion.ts';
import { resolveProjectPath } from './security/paths.ts';
import { sanitizeErrorMessage } from './security/redact.ts';
import { SkillRegistry } from './skills/registry.ts';
import { ForgeStore } from './storage/forge-store.ts';
import { runDoctor } from './system/doctor.ts';
import { ToolRegistry } from './tools/registry.ts';
import type {
  ApprovalRecord,
  ArtifactRecord,
  AuditEventRecord,
  ContextAssembly,
  DoctorReport,
  GlobalSettings,
  MessageRecord,
  ProjectRecord,
  SessionRecord,
} from './types.ts';
import { WorkflowEngine, type WorkflowRunState } from './workflow/engine.ts';
import { ProjectManager } from './workspace/project-manager.ts';

export class ForgeOrchestrator {
  public readonly store: ForgeStore;
  public readonly projectManager: ProjectManager;
  public readonly skillRegistry: SkillRegistry;
  public readonly toolRegistry: ToolRegistry;
  public readonly approvalManager: ApprovalManager;
  public readonly workflowEngine: WorkflowEngine;

  constructor(dbPath?: string) {
    const paths = ensureForgeHomeInitialized();
    this.store = new ForgeStore(dbPath ?? paths.dbFile);
    this.projectManager = new ProjectManager(this.store);
    this.skillRegistry = new SkillRegistry(this.store);
    this.skillRegistry.discoverPackages();
    this.toolRegistry = new ToolRegistry();
    this.approvalManager = new ApprovalManager(this.store);
    this.workflowEngine = new WorkflowEngine(
      this.store,
      this.projectManager,
      this.skillRegistry,
      this.toolRegistry,
      this.approvalManager,
    );
  }

  close(): void {
    this.store.close();
  }

  getGlobalSettings(): GlobalSettings {
    return loadGlobalSettings();
  }

  updateGlobalSettings(patch: Partial<GlobalSettings['ai']>): GlobalSettings {
    const current = loadGlobalSettings();
    const next: GlobalSettings = {
      ...current,
      ai: {
        ...current.ai,
        ...patch,
      },
    };
    saveGlobalSettings(next);
    return next;
  }

  getAIProvider(): AIProvider {
    const settings = loadGlobalSettings();
    if (settings.ai.use_test_adapter || process.env.FORGE_USE_TEST_ADAPTER === 'true') {
      return new TestAIProvider();
    }
    return new OmniRouteProvider({
      baseUrl: resolveEffectiveOmniRouteBaseUrl(settings),
      apiKey: resolveEffectiveOmniRouteApiKey(settings),
    });
  }

  async discoverModels(): Promise<{
    provider: string;
    baseUrl: string;
    models: ModelInfo[];
    warning?: string;
  }> {
    const settings = loadGlobalSettings();
    const baseUrl = resolveEffectiveOmniRouteBaseUrl(settings);
    const provider = this.getAIProvider();
    try {
      const models = await provider.listModels();
      updateCachedModels(models.map((m) => m.id));
      return { provider: provider.name, baseUrl, models };
    } catch (err) {
      return {
        provider: provider.name,
        baseUrl,
        models: [],
        warning: sanitizeErrorMessage(err),
      };
    }
  }

  async runDoctor(): Promise<DoctorReport> {
    return runDoctor();
  }

  createProject(input: {
    slug: string;
    name?: string;
    description?: string;
    defaultModel?: string | null;
  }): ProjectRecord {
    const project = this.projectManager.createProject(input);
    this.store.createSession(project.id, 'Initial Session', input.defaultModel ?? null);
    return project;
  }

  openProject(slugOrPath: string): ProjectRecord {
    return this.projectManager.openProject(slugOrPath);
  }

  listProjects(): ProjectRecord[] {
    return this.projectManager.listProjects();
  }

  getOrCreateActiveSession(project: ProjectRecord): SessionRecord {
    const latest = this.store.getLatestSession(project.id);
    if (latest) {
      return latest;
    }
    const manifest = this.projectManager.getManifest(project);
    return this.store.createSession(project.id, 'Main Session', manifest.models.default);
  }

  setProjectModel(project: ProjectRecord, modelId: string, sessionId?: string): void {
    const manifest = this.projectManager.getManifest(project);
    manifest.models.default = modelId;
    this.projectManager.saveManifest(project, manifest);
    if (sessionId) {
      this.store.updateSessionModel(sessionId, project.id, modelId);
    }
    this.store.recordModelSelection({
      projectId: project.id,
      scope: sessionId ? `session.${sessionId}` : 'project.default',
      modelId,
      sourcePrecedence: 'explicit_command_or_session',
    });
    this.store.recordAuditEvent({
      projectId: project.id,
      eventType: 'model.selected',
      actor: 'user',
      summary: `Selected model "${modelId}" for project "${project.slug}"`,
      metadata: { modelId, sessionId: sessionId ?? null },
    });
  }

  async ingestFile(
    project: ProjectRecord,
    input: { sourceFilePath?: string; filename?: string; contentBuffer?: Buffer },
  ): Promise<IngestionResult> {
    return ingestDocument({
      project,
      projectManager: this.projectManager,
      store: this.store,
      ...input,
    });
  }

  inspectContext(project: ProjectRecord, sessionId?: string | null): ContextAssembly {
    return assembleContext({
      project,
      projectManager: this.projectManager,
      store: this.store,
      sessionId,
    });
  }

  async *streamChat(input: {
    project: ProjectRecord;
    sessionId: string;
    userMessage: string;
    explicitModel?: string | null;
    reasoningEffort?: 'low' | 'medium' | 'high';
    signal?: AbortSignal;
  }): AsyncIterable<CompletionEvent | { type: 'meta'; modelId: string; precedence: string }> {
    const settings = loadGlobalSettings();
    const manifest = this.projectManager.getManifest(input.project);
    const session = this.store.getSessionById(input.sessionId, input.project.id);
    const provider = this.getAIProvider();

    let availableModels: string[] = [];
    if (!input.explicitModel && !session?.modelId && !manifest.models.default && !settings.ai.default_model) {
      const cat = await this.discoverModels();
      availableModels = cat.models.map((m) => m.id);
    }

    const resolved = resolveModelSelection({
      explicitModel: input.explicitModel,
      sessionModel: session?.modelId,
      projectManifest: manifest,
      globalSettings: settings,
      availableModels,
    });

    persistModelSelection(this.store, input.project, `session.${input.sessionId}`, resolved);
    yield { type: 'meta', modelId: resolved.modelId, precedence: resolved.sourcePrecedence };

    this.store.appendMessage({
      sessionId: input.sessionId,
      projectId: input.project.id,
      role: 'user',
      content: input.userMessage,
      modelId: resolved.modelId,
    });

    const context = assembleContext({
      project: input.project,
      projectManager: this.projectManager,
      store: this.store,
      sessionId: input.sessionId,
    });

    const history = this.store.listMessages(input.sessionId, input.project.id, 16);
    const messages = [
      { role: 'system' as const, content: context.compiledSystemPrompt },
      ...history.map((m) => ({
        role: m.role as 'user' | 'assistant' | 'system',
        content: m.content,
      })),
    ];

    let accumulatedContent = '';
    let accumulatedReasoning = '';

    for await (const ev of provider.stream({
      model: resolved.modelId,
      messages,
      reasoning_effort: input.reasoningEffort,
      signal: input.signal,
    })) {
      if (ev.type === 'delta') {
        accumulatedContent += ev.text;
        yield ev;
      } else if (ev.type === 'reasoning') {
        accumulatedReasoning += ev.text;
        yield ev;
      } else if (ev.type === 'done') {
        const finalText = ev.response.content || accumulatedContent;
        const finalReasoning = ev.response.reasoning || accumulatedReasoning || null;
        this.store.appendMessage({
          sessionId: input.sessionId,
          projectId: input.project.id,
          role: 'assistant',
          content: finalText,
          reasoning: finalReasoning,
          modelId: resolved.modelId,
        });
        yield ev;
      } else if (ev.type === 'error') {
        yield ev;
      }
    }
  }

  listMessages(project: ProjectRecord, sessionId: string): MessageRecord[] {
    return this.store.listMessages(sessionId, project.id);
  }

  listProjectFiles(project: ProjectRecord): Array<{
    relativePath: string;
    sizeBytes: number;
    category: string;
  }> {
    const results: Array<{ relativePath: string; sizeBytes: number; category: string }> = [];
    const root = project.rootPath;

    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) {
        return;
      }
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          const stat = fs.statSync(full);
          const category = rel.startsWith('.forge/staging')
            ? 'staging'
            : rel.startsWith('artifacts/proposal/proposal')
              ? 'latex'
              : rel.startsWith('artifacts/proposal/review')
                ? 'review'
                : rel.startsWith('artifacts/proposal/exports')
                  ? 'exports'
                  : rel.startsWith('context')
                    ? 'context'
                    : rel.startsWith('knowledge')
                      ? 'knowledge'
                      : rel.startsWith('input')
                        ? 'input'
                        : 'workspace';
          results.push({ relativePath: rel, sizeBytes: stat.size, category });
        }
      }
    };

    walk(root);
    return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  }

  readProjectFile(project: ProjectRecord, relativePath: string): string {
    const abs = resolveProjectPath(project.rootPath, relativePath);
    if (!fs.existsSync(abs)) {
      throw new Error(`File "${relativePath}" does not exist in project "${project.slug}".`);
    }
    return fs.readFileSync(abs, 'utf8');
  }

  getProjectSnapshot(project: ProjectRecord): {
    project: ProjectRecord;
    manifest: ReturnType<ProjectManager['getManifest']>;
    sessions: SessionRecord[];
    workflowState: WorkflowRunState | null;
    pendingApprovals: ApprovalRecord[];
    artifacts: ArtifactRecord[];
    auditEvents: AuditEventRecord[];
  } {
    return {
      project,
      manifest: this.projectManager.getManifest(project),
      sessions: this.store.listSessions(project.id),
      workflowState: this.workflowEngine.getRunState(project),
      pendingApprovals: this.store.listApprovals(project.id, 'pending'),
      artifacts: this.store.listArtifacts(project.id),
      auditEvents: this.store.listAuditEvents(project.id, 60),
    };
  }
}
