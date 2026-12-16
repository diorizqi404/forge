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
import { detectAgentSearchNeed, matchSkillsForPrompt } from './skills/router.ts';
import { ForgeStore } from './storage/forge-store.ts';
import { runDoctor } from './system/doctor.ts';
import {
  formatSearchResultsForContext,
  type InternetSearchResponse,
} from './tools/internet.ts';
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

  setProjectPermission(
    project: ProjectRecord,
    permissionKey: 'file_write' | 'shell_execute' | 'external_network',
    mode: 'allow' | 'approval' | 'deny',
  ): void {
    const manifest = this.projectManager.getManifest(project);
    manifest.permissions[permissionKey] = mode;
    this.projectManager.saveManifest(project, manifest);
    this.store.recordAuditEvent({
      projectId: project.id,
      eventType: 'permission.updated',
      actor: 'user',
      summary: `Set ${permissionKey} permission to "${mode}" for project "${project.slug}"`,
      metadata: { permissionKey, mode },
    });
  }

  async runInternetSearch(input: {
    project: ProjectRecord;
    query: string;
    mode?: 'all' | 'web' | 'scholarly';
    maxResults?: number;
    explicitUserTrigger?: boolean;
  }): Promise<InternetSearchResponse> {
    const manifest = this.projectManager.getManifest(input.project);
    if (manifest.permissions.external_network === 'deny') {
      throw new Error(
        `External network access is denied for project "${input.project.slug}". Update it with \`forge permission external_network allow\`.`,
      );
    }
    const approved =
      manifest.permissions.external_network === 'allow' || Boolean(input.explicitUserTrigger);

    const result = await this.toolRegistry.invoke<InternetSearchResponse>(
      'internet_search',
      {
        project: input.project,
        store: this.store,
        approved,
      },
      {
        query: input.query,
        mode: input.mode ?? 'all',
        maxResults: input.maxResults ?? 6,
      },
    );

    const formatted = formatSearchResultsForContext(result);
    const outRel = 'artifacts/research/last-search.md';
    const outAbs = resolveProjectPath(input.project.rootPath, outRel);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, formatted, 'utf8');
    this.store.recordArtifact({
      projectId: input.project.id,
      relativePath: outRel,
      status: 'promoted',
      content: formatted,
      mimeType: 'text/markdown',
    });

    return result;
  }

  async runSkillStandalone(input: {
    project: ProjectRecord;
    skillRef: string;
    userPrompt?: string;
    explicitModel?: string | null;
    approveNetwork?: boolean;
  }): Promise<{
    skillName: string;
    packageName: string;
    modelId: string;
    outputPath: string;
    promoted: boolean;
    approvalId: string | null;
    content: string;
    searchCount: number;
  }> {
    const skill = this.skillRegistry.getSkill('engineering', input.skillRef);
    if (!skill) {
      throw new Error(`Skill "${input.skillRef}" not found. Run \`forge skills\` to list available skills.`);
    }
    const settings = loadGlobalSettings();
    const manifest = this.projectManager.getManifest(input.project);
    const resolved = resolveModelSelection({
      explicitModel: input.explicitModel,
      stepKey: `${skill.packageName}.${skill.name}`,
      projectManifest: manifest,
      globalSettings: settings,
    });
    persistModelSelection(this.store, input.project, `skill.${skill.name}`, resolved);

    const workflowInputs: Record<string, string> = {};
    if (input.userPrompt?.trim()) {
      workflowInputs.user_objective = input.userPrompt.trim();
    }

    // Wire existing scoped artifacts that match declared skill inputs
    const candidateArtifactMap: Record<string, string[]> = {
      pedoman_or_template: ['artifacts/proposal/rulebook-analysis.md'],
      rulebook_or_scope: ['artifacts/proposal/rulebook-analysis.md'],
      rulebook_or_criteria: ['artifacts/proposal/rulebook-analysis.json'],
      rubric_or_criteria: ['artifacts/proposal/rulebook-analysis.json'],
      literature_review: ['artifacts/research/literature-review.md', 'artifacts/proposal/research.md'],
      research_evidence: ['artifacts/research/literature-review.md', 'artifacts/proposal/research.md'],
      domain_context: ['artifacts/research/literature-review.md', 'artifacts/proposal/research.md'],
      approved_idea: ['knowledge/approved-idea.md', 'artifacts/ideation/idea-candidates.md'],
      core_concept: ['knowledge/approved-idea.md', 'artifacts/ideation/idea-candidates.md'],
      research_questions: ['knowledge/approved-idea.md', 'artifacts/ideation/idea-candidates.md'],
      methodology: ['artifacts/methodology/research-design.md'],
      market_analysis: ['artifacts/market/market-analysis.md', 'artifacts/proposal/business-impact.md'],
      proposal_or_concept: ['artifacts/proposal/proposal-draft.md', 'knowledge/approved-idea.md'],
      target_artifact: ['artifacts/proposal/proposal-draft.md', 'artifacts/proposal/proposal/main.tex', 'artifacts/ideation/idea-candidates.md'],
      critical_review: ['artifacts/review/critical-review.md', 'artifacts/proposal/review/rubric-audit.md'],
    };
    for (const inp of skill.inputs) {
      const candidates = candidateArtifactMap[inp.name] ?? [];
      for (const rel of candidates) {
        try {
          const abs = resolveProjectPath(input.project.rootPath, rel);
          if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            workflowInputs[inp.name] = fs.readFileSync(abs, 'utf8');
            break;
          }
        } catch {
          // Ignore invalid candidate
        }
      }
    }

    let searchCount = 0;
    if (
      skill.tools.includes('internet_search') &&
      (manifest.permissions.external_network === 'allow' || input.approveNetwork)
    ) {
      try {
        const query =
          input.userPrompt?.trim() || `${input.project.name} ${input.project.description}`;
        const searchRes = await this.toolRegistry.invoke<InternetSearchResponse>(
          'internet_search',
          { project: input.project, store: this.store, approved: true },
          {
            query: query.slice(0, 180),
            mode: skill.name === 'research-intelligence' ? 'all' : 'web',
            maxResults: 6,
          },
        );
        searchCount = searchRes.results.length;
        workflowInputs.external_search_results = formatSearchResultsForContext(searchRes);
      } catch {
        // Non-fatal fallback to local scoped context
      }
    }

    const assembly = assembleContext({
      project: input.project,
      projectManager: this.projectManager,
      store: this.store,
      activeSkill: skill,
      workflowInputs,
    });

    const provider = this.getAIProvider();
    const completion = await provider.complete({
      model: resolved.modelId,
      reasoning_effort: skill.model.recommended_reasoning_effort,
      messages: [
        { role: 'system', content: assembly.compiledSystemPrompt },
        {
          role: 'user',
          content: `[skill:${skill.name}] Execute skill "${skill.name}" for project "${input.project.slug}".${input.userPrompt ? ` Objective: ${input.userPrompt}` : ''}`,
        },
      ],
    });

    const outputPath = skill.outputs[0]?.path ?? `artifacts/${skill.name}.md`;
    const staged = this.approvalManager.stageArtifactAndRequestApproval({
      project: input.project,
      runId: null,
      stepId: `skill:${skill.name}`,
      actionType: 'artifact_promote',
      description: `Approve standalone output of "${skill.packageName}/${skill.name}" -> ${outputPath}`,
      reason: `Skill "${skill.name}" produced output requiring approval before canonical promotion.`,
      targetRelPath: outputPath,
      content: completion.content,
      mimeType: 'text/markdown',
      requireApproval: skill.approval.before_persisting_output,
    });

    this.store.recordAuditEvent({
      projectId: input.project.id,
      eventType: 'skill.executed',
      actor: 'user',
      summary: `Executed ${skill.packageName}/${skill.name} -> ${outputPath} (${staged.promoted ? 'promoted' : 'staged'})`,
      metadata: {
        packageName: skill.packageName,
        skillName: skill.name,
        modelId: resolved.modelId,
        searchCount,
      },
    });

    return {
      skillName: skill.name,
      packageName: skill.packageName,
      modelId: resolved.modelId,
      outputPath,
      promoted: staged.promoted,
      approvalId: staged.approval?.id ?? null,
      content: completion.content,
      searchCount,
    };
  }

  async *streamChat(input: {
    project: ProjectRecord;
    sessionId: string;
    userMessage: string;
    explicitModel?: string | null;
    reasoningEffort?: 'low' | 'medium' | 'high';
    signal?: AbortSignal;
  }): AsyncIterable<
    | CompletionEvent
    | { type: 'meta'; modelId: string; precedence: string }
    | {
        type: 'skill_activated';
        skills: Array<{ packageName: string; name: string; reason: string }>;
      }
    | {
        type: 'agent_tool';
        tool: string;
        status: 'running' | 'completed' | 'approval_required' | 'denied';
        query: string;
        count?: number;
        approvalId?: string;
      }
  > {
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

    const routed = matchSkillsForPrompt({
      prompt: input.userMessage,
      skillRegistry: this.skillRegistry,
      activePackages: manifest.packages,
    });
    const activeSkillsList = [routed.primary, routed.secondary].filter(
      (m): m is NonNullable<typeof m> => Boolean(m),
    );
    if (activeSkillsList.length > 0) {
      yield {
        type: 'skill_activated',
        skills: activeSkillsList.map((m) => ({
          packageName: m.skill.packageName,
          name: m.skill.name,
          reason: m.reason,
        })),
      };
    }

    const workflowInputs: Record<string, string> = {};
    const searchNeed = detectAgentSearchNeed(input.userMessage, routed.primary?.skill);
    if (searchNeed.shouldSearch) {
      if (manifest.permissions.external_network === 'allow') {
        yield {
          type: 'agent_tool',
          tool: 'internet_search',
          status: 'running',
          query: searchNeed.query,
        };
        try {
          const searchRes = await this.toolRegistry.invoke<InternetSearchResponse>(
            'internet_search',
            { project: input.project, store: this.store, approved: true },
            { query: searchNeed.query, mode: searchNeed.mode, maxResults: 6 },
          );
          workflowInputs.external_search_results = formatSearchResultsForContext(searchRes);
          yield {
            type: 'agent_tool',
            tool: 'internet_search',
            status: 'completed',
            query: searchNeed.query,
            count: searchRes.results.length,
          };
        } catch (err) {
          workflowInputs.network_policy_note = `Internet search failed (${sanitizeErrorMessage(err)}). Mark unverified facts with [NEEDS VERIFICATION].`;
        }
      } else if (manifest.permissions.external_network === 'approval') {
        const approval = this.approvalManager.requestGateApproval({
          project: input.project,
          runId: 'chat_agent',
          stepId: 'internet_search',
          actionType: 'network_search',
          description: `Allow live internet search: "${searchNeed.query}"`,
          reason: searchNeed.reason,
          targetPath: `internet://${searchNeed.mode}?q=${encodeURIComponent(searchNeed.query)}`,
          preview: `Mode: ${searchNeed.mode}\nQuery: ${searchNeed.query}\nNote: Run /approve <id> or \`forge permission external_network allow\` for automatic agent search.`,
        });
        yield {
          type: 'agent_tool',
          tool: 'internet_search',
          status: 'approval_required',
          query: searchNeed.query,
          approvalId: approval.id,
        };
        workflowInputs.network_policy_note = `Live internet search requires user approval (approval ID: ${approval.id}). Inform the user they can run \`/approve ${approval.id}\` or \`forge permission external_network allow\` (or \`/search ${searchNeed.query}\`) to fetch live results. Do NOT fabricate URLs or live stats.`;
      } else {
        yield {
          type: 'agent_tool',
          tool: 'internet_search',
          status: 'denied',
          query: searchNeed.query,
        };
        workflowInputs.network_policy_note =
          'External network access is set to DENY in forge.yaml. Work strictly from local project context and mark any unverified facts with [NEEDS VERIFICATION].';
      }
    }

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
      activeSkill: routed.primary?.skill ?? null,
      secondarySkill: routed.secondary?.skill ?? null,
      availableSkills: this.skillRegistry.listAllSkills(),
      workflowInputs,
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
      reasoning_effort: input.reasoningEffort ?? routed.primary?.skill.model.recommended_reasoning_effort,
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
