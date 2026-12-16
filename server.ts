import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { dispatchCommand } from './src/core/commands/dispatcher.ts';
import {
  resolveEffectiveOmniRouteApiKey,
  resolveEffectiveOmniRouteBaseUrl,
} from './src/core/config/global-config.ts';
import { ForgeOrchestrator } from './src/core/orchestrator.ts';
import { runProposalQualityChecks } from './src/core/proposal/quality-check.ts';
import { RulebookAnalysisOutputSchema } from './src/core/schemas.ts';
import { PathIsolationError, resolveProjectPath } from './src/core/security/paths.ts';
import { sanitizeErrorMessage } from './src/core/security/redact.ts';
import { ensureStarterDemoProject } from './src/core/workspace/sample-seed.ts';

const PORT = 3000;

async function startServer() {
  const orchestrator = new ForgeOrchestrator();
  await ensureStarterDemoProject(orchestrator);

  const app = express();
  app.use(express.json({ limit: '10mb' }));

  const getProjectOr404 = (slug: string, res: express.Response) => {
    const project = orchestrator.store.getProjectBySlug(slug);
    if (!project) {
      res.status(404).json({ error: `Project "${slug}" not found.` });
      return null;
    }
    return project;
  };

  app.get('/api/bootstrap', async (_req, res) => {
    try {
      const settings = orchestrator.getGlobalSettings();
      const projects = orchestrator.listProjects();
      const discovery = await orchestrator.discoverModels();
      const packages = orchestrator.skillRegistry.listPackages().map((pkg) => ({
        manifest: pkg.manifest,
        skills: [...pkg.skills.values()],
        workflows: [...pkg.workflows.values()],
      }));
      res.json({
        projects,
        settings: {
          provider: settings.ai.provider,
          baseUrl: resolveEffectiveOmniRouteBaseUrl(settings),
          hasApiKey: Boolean(resolveEffectiveOmniRouteApiKey(settings)),
          defaultModel: settings.ai.default_model,
          useTestAdapter: Boolean(settings.ai.use_test_adapter),
          workspaceRoot: settings.workspace.root,
        },
        discovery,
        packages,
      });
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/doctor', async (_req, res) => {
    try {
      const report = await orchestrator.runDoctor();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/settings', async (req, res) => {
    try {
      const BodySchema = z.object({
        useTestAdapter: z.boolean().optional(),
        defaultModel: z.string().nullable().optional(),
        baseUrl: z.string().optional(),
      });
      const body = BodySchema.parse(req.body);
      if (body.baseUrl !== undefined && body.baseUrl !== '${OMNIROUTE_BASE_URL}') {
        const parsed = new URL(body.baseUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return res.status(400).json({ error: 'Base URL must use http:// or https://' });
        }
      }
      const next = orchestrator.updateGlobalSettings({
        ...(body.useTestAdapter !== undefined ? { use_test_adapter: body.useTestAdapter } : {}),
        ...(body.defaultModel !== undefined ? { default_model: body.defaultModel } : {}),
        ...(body.baseUrl !== undefined ? { base_url: body.baseUrl } : {}),
      });
      const discovery = await orchestrator.discoverModels();
      res.json({
        settings: {
          provider: next.ai.provider,
          baseUrl: resolveEffectiveOmniRouteBaseUrl(next),
          hasApiKey: Boolean(resolveEffectiveOmniRouteApiKey(next)),
          defaultModel: next.ai.default_model,
          useTestAdapter: Boolean(next.ai.use_test_adapter),
          workspaceRoot: next.workspace.root,
        },
        discovery,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects', (req, res) => {
    try {
      const BodySchema = z.object({
        slug: z.string().min(1).max(64),
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(1000).optional(),
        defaultModel: z.string().nullable().optional(),
      });
      const body = BodySchema.parse(req.body);
      const created = orchestrator.createProject(body);
      res.status(201).json({ project: created });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/projects/:slug', (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const session = orchestrator.getOrCreateActiveSession(project);
      const snap = orchestrator.getProjectSnapshot(project);
      const messages = orchestrator.listMessages(project, session.id);
      const files = orchestrator.listProjectFiles(project);
      const contextInspection = orchestrator.inspectContext(project, session.id);

      let qualityChecks = null;
      try {
        const rbAbs = resolveProjectPath(project.rootPath, 'artifacts/proposal/rulebook-analysis.json');
        if (fs.existsSync(rbAbs)) {
          const rb = RulebookAnalysisOutputSchema.parse(JSON.parse(fs.readFileSync(rbAbs, 'utf8')));
          qualityChecks = runProposalQualityChecks(project, rb);
        }
      } catch {
        qualityChecks = null;
      }

      const stepAttempts = snap.workflowState
        ? orchestrator.store.listStepAttempts(snap.workflowState.run.id, project.id)
        : [];

      res.json({
        ...snap,
        activeSession: session,
        messages,
        files,
        contextInspection,
        qualityChecks,
        stepAttempts,
      });
    } catch (err) {
      res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/model', (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z.object({ modelId: z.string().min(1), sessionId: z.string().optional() }).parse(req.body);
      orchestrator.setProjectModel(project, body.modelId, body.sessionId);
      res.json({ ok: true, modelId: body.modelId });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/context', async (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z
        .object({
          filename: z.string().min(1).max(160),
          content: z.string().min(1),
          encoding: z.enum(['utf8', 'base64']).default('utf8'),
        })
        .parse(req.body);
      const buffer = Buffer.from(body.content, body.encoding);
      const result = await orchestrator.ingestFile(project, {
        filename: body.filename,
        contentBuffer: buffer,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.get('/api/projects/:slug/files/read', (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const relPath = String(req.query.path ?? '');
      if (!relPath) {
        return res.status(400).json({ error: 'Missing query parameter: path' });
      }
      const content = orchestrator.readProjectFile(project, relPath);
      res.json({ relativePath: relPath, content });
    } catch (err) {
      if (err instanceof PathIsolationError) {
        return res.status(403).json({ error: err.message });
      }
      res.status(404).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/terminal/command', async (req, res) => {
    try {
      const body = z
        .object({
          line: z.string(),
          activeProjectSlug: z.string().nullable().optional(),
          activeSessionId: z.string().nullable().optional(),
        })
        .parse(req.body);

      const result = await dispatchCommand({
        orchestrator,
        rawLine: body.line,
        activeProjectSlug: body.activeProjectSlug,
        activeSessionId: body.activeSessionId,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/terminal/stream', async (req, res) => {
    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const body = z
        .object({
          projectSlug: z.string().min(1),
          sessionId: z.string().min(1),
          prompt: z.string().min(1),
          explicitModel: z.string().nullable().optional(),
          reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
        })
        .parse(req.body);

      const project = getProjectOr404(body.projectSlug, res);
      if (!project) return;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      for await (const ev of orchestrator.streamChat({
        project,
        sessionId: body.sessionId,
        userMessage: body.prompt,
        explicitModel: body.explicitModel,
        reasoningEffort: body.reasoningEffort,
        signal: abortController.signal,
      })) {
        sendEvent(ev.type, ev);
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.status(400).json({ error: sanitizeErrorMessage(err) });
      } else {
        res.write(
          `event: error\ndata: ${JSON.stringify({ type: 'error', error: sanitizeErrorMessage(err) })}\n\n`,
        );
        res.end();
      }
    }
  });

  app.post('/api/projects/:slug/permission', (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z
        .object({
          permissionKey: z.enum(['file_write', 'shell_execute', 'external_network']),
          mode: z.enum(['allow', 'approval', 'deny']),
        })
        .parse(req.body);
      orchestrator.setProjectPermission(project, body.permissionKey, body.mode);
      res.json({ ok: true, permissionKey: body.permissionKey, mode: body.mode });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/workflow/init', (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z
        .object({
          packageName: z.string().min(1).optional(),
          workflowName: z.string().min(1).optional(),
        })
        .optional()
        .parse(req.body);
      const state = orchestrator.workflowEngine.initRun({
        project,
        packageName: body?.packageName ?? 'proposal',
        workflowName: body?.workflowName ?? 'standard-proposal',
        globalSettings: orchestrator.getGlobalSettings(),
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/workflow/run', async (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z
        .object({
          packageName: z.string().min(1).optional(),
          workflowName: z.string().min(1).optional(),
        })
        .optional()
        .parse(req.body);
      let state = orchestrator.workflowEngine.getRunState(project);
      if (
        !state ||
        (body?.workflowName && state.run.workflowName !== body.workflowName) ||
        (body?.packageName && state.run.packageName !== body.packageName)
      ) {
        state = orchestrator.workflowEngine.initRun({
          project,
          packageName: body?.packageName ?? 'proposal',
          workflowName: body?.workflowName ?? 'standard-proposal',
          globalSettings: orchestrator.getGlobalSettings(),
        });
      }
      const next = await orchestrator.workflowEngine.runUntilBlocked({
        project,
        runId: state.run.id,
        packageName: state.run.packageName || 'proposal',
        workflowName: state.run.workflowName,
        aiProvider: orchestrator.getAIProvider(),
        globalSettings: orchestrator.getGlobalSettings(),
      });
      res.json(next);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/workflow/resume', async (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const state = orchestrator.workflowEngine.getRunState(project);
      if (!state) {
        return res.status(404).json({ error: 'No workflow run found for this project.' });
      }
      const next = await orchestrator.workflowEngine.runUntilBlocked({
        project,
        runId: state.run.id,
        packageName: state.run.packageName || 'proposal',
        workflowName: state.run.workflowName,
        aiProvider: orchestrator.getAIProvider(),
        globalSettings: orchestrator.getGlobalSettings(),
      });
      res.json(next);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/workflow/retry', async (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z.object({ runId: z.string(), stepId: z.string() }).parse(req.body);
      const run = orchestrator.store.getWorkflowRun(body.runId, project.id);
      if (!run) {
        return res.status(404).json({ error: `Workflow run "${body.runId}" not found.` });
      }
      orchestrator.workflowEngine.retryStep(project, body.runId, body.stepId);
      const next = await orchestrator.workflowEngine.runUntilBlocked({
        project,
        runId: body.runId,
        packageName: run.packageName || 'proposal',
        workflowName: run.workflowName,
        aiProvider: orchestrator.getAIProvider(),
        globalSettings: orchestrator.getGlobalSettings(),
      });
      res.json(next);
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/workflow/rerun', async (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z.object({ runId: z.string(), stepId: z.string() }).parse(req.body);
      const run = orchestrator.store.getWorkflowRun(body.runId, project.id);
      if (!run) {
        return res.status(404).json({ error: `Workflow run "${body.runId}" not found.` });
      }
      const pkgName = run.packageName || 'proposal';
      const rerun = orchestrator.workflowEngine.rerunStepAndInvalidateDownstream(
        project,
        body.runId,
        pkgName,
        run.workflowName,
        body.stepId,
      );
      const next = await orchestrator.workflowEngine.runUntilBlocked({
        project,
        runId: body.runId,
        packageName: pkgName,
        workflowName: run.workflowName,
        aiProvider: orchestrator.getAIProvider(),
        globalSettings: orchestrator.getGlobalSettings(),
      });
      res.json({ ...next, invalidatedSteps: rerun.invalidatedSteps });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  app.post('/api/projects/:slug/approvals/:id/decide', async (req, res) => {
    try {
      const project = getProjectOr404(req.params.slug, res);
      if (!project) return;
      const body = z
        .object({
          decision: z.enum(['approve', 'reject']),
          editedContent: z.string().optional(),
          rationale: z.string().optional(),
        })
        .parse(req.body);

      const existing = orchestrator.store.getApprovalById(req.params.id, project.id);
      if (existing?.actionType === 'network_search' && body.decision === 'approve' && existing.status === 'pending') {
        orchestrator.approvalManager.approve(project, existing.id, {
          rationale: body.rationale ?? 'Approved internet search via Web UI',
        });
        let mode: 'all' | 'web' | 'scholarly' = 'all';
        let query = existing.description;
        try {
          const parsedUrl = new URL(existing.targetPath);
          if (parsedUrl.hostname === 'web' || parsedUrl.hostname === 'scholarly' || parsedUrl.hostname === 'all') {
            mode = parsedUrl.hostname;
          }
          const qParam = parsedUrl.searchParams.get('q');
          if (qParam) query = qParam;
        } catch {
          // Fallback
        }
        const searchResult = await orchestrator.runInternetSearch({
          project,
          query,
          mode,
          explicitUserTrigger: true,
        });
        return res.json({ ok: true, workflowState: null, searchResult });
      }

      const state = await orchestrator.workflowEngine.resolveApprovalAndContinue({
        project,
        approvalId: req.params.id,
        decision: body.decision,
        editedContent: body.editedContent,
        rationale: body.rationale,
        aiProvider: orchestrator.getAIProvider(),
        globalSettings: orchestrator.getGlobalSettings(),
      });
      res.json({ ok: true, workflowState: state });
    } catch (err) {
      res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FORGE Web Terminal & API listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FORGE server:', sanitizeErrorMessage(err));
  process.exit(1);
});
