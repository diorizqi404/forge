import { ForgeOrchestrator } from '../orchestrator.ts';
import { runProposalQualityChecks } from '../proposal/quality-check.ts';
import { RulebookAnalysisOutputSchema } from '../schemas.ts';
import { resolveProjectPath } from '../security/paths.ts';
import { sanitizeErrorMessage } from '../security/redact.ts';
import { formatSearchResultsForContext } from '../tools/internet.ts';
import type { ProjectRecord } from '../types.ts';
import fs from 'node:fs';

export interface CommandResult {
  ok: boolean;
  output: string;
  activeProjectSlug?: string | null;
  action?: 'clear' | 'exit' | 'chat_stream' | 'refresh';
  chatPrompt?: string;
}

function tokenizeArgs(line: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export async function dispatchCommand(input: {
  orchestrator: ForgeOrchestrator;
  rawLine: string;
  activeProjectSlug?: string | null;
  activeSessionId?: string | null;
}): Promise<CommandResult> {
  const trimmed = input.rawLine.trim();
  if (!trimmed) {
    return { ok: true, output: '', activeProjectSlug: input.activeProjectSlug };
  }

  let activeProject: ProjectRecord | null = input.activeProjectSlug
    ? input.orchestrator.store.getProjectBySlug(input.activeProjectSlug)
    : null;

  const isSlash = trimmed.startsWith('/');
  const tokens = tokenizeArgs(trimmed);
  const head = tokens[0]?.toLowerCase() ?? '';

  try {
    // Interactive slash commands
    if (isSlash) {
      switch (head) {
        case '/help': {
          return {
            ok: true,
            activeProjectSlug: activeProject?.slug ?? null,
            output: [
              'FORGE Interactive & CLI Commands:',
              '  /help                     Show available slash and forge CLI commands',
              '  /status                   Inspect active project, model, workflow, and approvals',
              '  /model [id]               Show available models or select a manual model ID',
              '  /skills                   List validated skill packages and workflow definitions',
              '  /search [--scholarly|--web] <query>  Live internet & scholarly source lookup',
              '  /context                  Inspect the 6-layer scoped context stack',
              '  /workflow                 Show latest workflow run steps',
              '  /approve [id]             Approve pending gate, search, or staged artifact',
              '  /reject [id] [reason]     Reject pending gate without mutating canonical files',
              '  /clear                    Clear terminal scrollback',
              '  /exit                     Exit interactive session',
              '',
              'Explicit CLI commands (also runnable here):',
              '  forge new <slug>          Create isolated workspace under ~/forge-workspaces/',
              '  forge open <slug>         Switch active project workspace',
              '  forge list                List all isolated projects',
              '  forge skill list          List all skill packages and triggers',
              '  forge skill run <skill> [objective]  Run any engineering/proposal skill standalone',
              '  forge workflow list|run <pkg/wf>|status|resume',
              '  forge search [--scholarly|--web] <query>',
              '  forge permission <file_write|shell_execute|external_network> <allow|approval|deny>',
              '  forge context add <path>  Ingest PDF/MD/TXT rulebook or brief',
              '  forge context inspect     Inspect exact prompt context layers',
              '  forge proposal init|run|status|resume|review|export',
              '  forge doctor              Verify runtime, OmniRoute gateway, XeLaTeX, Pandoc',
            ].join('\n'),
          };
        }

        case '/clear':
          return { ok: true, output: '', action: 'clear', activeProjectSlug: activeProject?.slug ?? null };

        case '/exit':
          return {
            ok: true,
            output: 'Session closed. Project state persisted in SQLite.',
            action: 'exit',
            activeProjectSlug: activeProject?.slug ?? null,
          };

        case '/skills': {
          const pkgs = input.orchestrator.skillRegistry.listPackages();
          const lines: string[] = ['Loaded Skill Packages:'];
          for (const pkg of pkgs) {
            lines.push(`  • ${pkg.manifest.name} v${pkg.manifest.version} — ${pkg.manifest.description}`);
            for (const skill of pkg.skills.values()) {
              const triggerPreview = skill.triggers?.length
                ? ` | triggers: [${skill.triggers.slice(0, 3).join(', ')}]`
                : '';
              lines.push(
                `      - ${pkg.manifest.name}/${skill.name} (v${skill.version}) | hints: [${skill.model.capability_hints.join(', ')}] | approval_write: ${skill.approval.before_persisting_output}${triggerPreview}`,
              );
            }
            if (pkg.workflows.size > 0) {
              lines.push(
                `      Workflows: ${[...pkg.workflows.values()].map((w) => `${pkg.manifest.name}/${w.name} (${w.steps.length} steps)`).join(', ')}`,
              );
            }
          }
          return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject?.slug ?? null };
        }

        case '/search': {
          if (!activeProject) {
            return { ok: false, output: 'No active project. Run `forge open <slug>` first.', activeProjectSlug: null };
          }
          const parsedSearch = parseSearchArgs(tokens.slice(1));
          if (!parsedSearch.query) {
            return {
              ok: false,
              output: 'Usage: /search [--scholarly|--web] <query>',
              activeProjectSlug: activeProject.slug,
            };
          }
          const searchRes = await input.orchestrator.runInternetSearch({
            project: activeProject,
            query: parsedSearch.query,
            mode: parsedSearch.mode,
            explicitUserTrigger: true,
          });
          return {
            ok: true,
            activeProjectSlug: activeProject.slug,
            action: 'refresh',
            output: [
              `Search completed (${searchRes.results.length} results, mode: ${searchRes.mode}). Saved to artifacts/research/last-search.md.`,
              '',
              formatSearchResultsForContext(searchRes),
            ].join('\n'),
          };
        }

        case '/model': {
          const arg = tokens[1];
          if (!arg) {
            const cat = await input.orchestrator.discoverModels();
            const currentModel = activeProject
              ? input.orchestrator.projectManager.getManifest(activeProject).models.default
              : input.orchestrator.getGlobalSettings().ai.default_model;
            const lines = [
              `AI Provider: ${cat.provider} (${cat.baseUrl})`,
              `Current Selected Model: ${currentModel ?? '(none — manual selection required)'}`,
              '',
              'Available Models:',
              ...(cat.models.length > 0
                ? cat.models.map((m) => `  - ${m.id}`)
                : [`  (No live models discovered${cat.warning ? `: ${cat.warning}` : ''})`]),
              '',
              'Usage: /model <model-id>',
            ];
            return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject?.slug ?? null };
          }
          if (!activeProject) {
            const settings = input.orchestrator.updateGlobalSettings({ default_model: arg });
            return {
              ok: true,
              output: `Global default model set to "${settings.ai.default_model}".`,
              activeProjectSlug: null,
              action: 'refresh',
            };
          }
          input.orchestrator.setProjectModel(activeProject, arg, input.activeSessionId ?? undefined);
          return {
            ok: true,
            output: `Selected model "${arg}" for project "${activeProject.slug}".`,
            activeProjectSlug: activeProject.slug,
            action: 'refresh',
          };
        }

        case '/status':
          return dispatchCommand({
            orchestrator: input.orchestrator,
            rawLine: 'forge status',
            activeProjectSlug: activeProject?.slug ?? null,
            activeSessionId: input.activeSessionId,
          });

        case '/context':
          return dispatchCommand({
            orchestrator: input.orchestrator,
            rawLine: 'forge context inspect',
            activeProjectSlug: activeProject?.slug ?? null,
            activeSessionId: input.activeSessionId,
          });

        case '/workflow':
          return dispatchCommand({
            orchestrator: input.orchestrator,
            rawLine: 'forge workflow status',
            activeProjectSlug: activeProject?.slug ?? null,
            activeSessionId: input.activeSessionId,
          });

        case '/approve': {
          if (!activeProject) {
            return { ok: false, output: 'No active project. Run `forge open <slug>` first.' };
          }
          const pending = input.orchestrator.store.listApprovals(activeProject.id, 'pending');
          const targetId = tokens[1] ?? pending[0]?.id;
          if (!targetId) {
            return { ok: true, output: 'No pending approvals for this project.', activeProjectSlug: activeProject.slug };
          }

          const existingApproval = input.orchestrator.store.getApprovalById(targetId, activeProject.id);
          if (existingApproval?.actionType === 'network_search' && existingApproval.status === 'pending') {
            input.orchestrator.approvalManager.approve(activeProject, targetId, {
              rationale: 'Approved live internet search via terminal',
            });
            let mode: 'all' | 'web' | 'scholarly' = 'all';
            let query = existingApproval.description;
            try {
              const parsedUrl = new URL(existingApproval.targetPath);
              if (parsedUrl.hostname === 'web' || parsedUrl.hostname === 'scholarly' || parsedUrl.hostname === 'all') {
                mode = parsedUrl.hostname;
              }
              const qParam = parsedUrl.searchParams.get('q');
              if (qParam) {
                query = qParam;
              }
            } catch {
              // Fallback to description
            }
            const searchRes = await input.orchestrator.runInternetSearch({
              project: activeProject,
              query,
              mode,
              explicitUserTrigger: true,
            });
            return {
              ok: true,
              activeProjectSlug: activeProject.slug,
              action: 'refresh',
              output: [
                `APPROVED ${targetId}. Live internet search executed (${searchRes.results.length} results) and saved to artifacts/research/last-search.md.`,
                '',
                formatSearchResultsForContext(searchRes),
              ].join('\n'),
            };
          }

          const state = await input.orchestrator.workflowEngine.resolveApprovalAndContinue({
            project: activeProject,
            approvalId: targetId,
            decision: 'approve',
            aiProvider: input.orchestrator.getAIProvider(),
            globalSettings: input.orchestrator.getGlobalSettings(),
          });
          return {
            ok: true,
            activeProjectSlug: activeProject.slug,
            action: 'refresh',
            output: [
              `APPROVED ${targetId}.`,
              state
                ? `Workflow "${state.run.workflowName}" (${state.run.id}) is now ${state.run.status.toUpperCase()}.`
                : existingApproval?.targetPath
                  ? `Artifact promoted -> ${existingApproval.targetPath}`
                  : 'Approval applied.',
            ].join('\n'),
          };
        }

        case '/reject': {
          if (!activeProject) {
            return { ok: false, output: 'No active project. Run `forge open <slug>` first.' };
          }
          const pending = input.orchestrator.store.listApprovals(activeProject.id, 'pending');
          const targetId = tokens[1] ?? pending[0]?.id;
          if (!targetId) {
            return { ok: true, output: 'No pending approvals to reject.', activeProjectSlug: activeProject.slug };
          }
          const reason = tokens.slice(2).join(' ') || 'Rejected via terminal command';
          const state = await input.orchestrator.workflowEngine.resolveApprovalAndContinue({
            project: activeProject,
            approvalId: targetId,
            decision: 'reject',
            rationale: reason,
            aiProvider: input.orchestrator.getAIProvider(),
            globalSettings: input.orchestrator.getGlobalSettings(),
          });
          return {
            ok: true,
            activeProjectSlug: activeProject.slug,
            action: 'refresh',
            output: `REJECTED ${targetId}: ${reason}. Canonical workspace files untouched. Run status: ${state?.run.status ?? 'cancelled'}.`,
          };
        }

        default:
          return {
            ok: false,
            output: `Unknown slash command "${head}". Type /help for supported commands.`,
            activeProjectSlug: activeProject?.slug ?? null,
          };
      }
    }

    // Explicit `forge ...` CLI commands
    const isForgeCmd = head === 'forge';
    if (!isForgeCmd) {
      // Natural language prompt -> stream chat in active project
      return {
        ok: true,
        output: '',
        action: 'chat_stream',
        chatPrompt: trimmed,
        activeProjectSlug: activeProject?.slug ?? null,
      };
    }

    const sub = tokens[1]?.toLowerCase() ?? 'help';
    const sub2 = tokens[2]?.toLowerCase();

    if (sub === 'help' || sub === '--help' || sub === '-h') {
      return dispatchCommand({
        orchestrator: input.orchestrator,
        rawLine: '/help',
        activeProjectSlug: activeProject?.slug ?? null,
        activeSessionId: input.activeSessionId,
      });
    }

    if (sub === 'doctor') {
      const report = await input.orchestrator.runDoctor();
      const lines = [
        `FORGE Doctor (${report.platform})`,
        `  FORGE_HOME:           ${report.forgeHome}`,
        `  FORGE_WORKSPACE_ROOT: ${report.workspaceRoot}`,
        `  OmniRoute Gateway:    ${report.gatewayBaseUrl} (${report.gatewayReachable ? 'REACHABLE' : 'UNREACHABLE'}${report.useTestAdapter ? ' · TEST ADAPTER ENABLED' : ''})`,
        '',
        'System Checks:',
        ...report.checks.map(
          (c) =>
            `  [${c.available ? 'OK' : 'MISSING'}] ${c.name.padEnd(18)} ${c.version ?? c.path ?? c.installHint ?? ''}`,
        ),
      ];
      return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject?.slug ?? null };
    }

    if (sub === 'new') {
      const slug = tokens[2];
      if (!slug) {
        return { ok: false, output: 'Usage: forge new <project-slug> [name]', activeProjectSlug: activeProject?.slug ?? null };
      }
      const name = tokens.slice(3).join(' ') || slug;
      const created = input.orchestrator.createProject({ slug, name });
      return {
        ok: true,
        activeProjectSlug: created.slug,
        action: 'refresh',
        output: `Created isolated project workspace "${created.slug}" at ${created.rootPath}`,
      };
    }

    if (sub === 'open') {
      const slugOrPath = tokens[2];
      if (!slugOrPath) {
        return { ok: false, output: 'Usage: forge open <project-slug-or-path>', activeProjectSlug: activeProject?.slug ?? null };
      }
      const opened = input.orchestrator.openProject(slugOrPath);
      return {
        ok: true,
        activeProjectSlug: opened.slug,
        action: 'refresh',
        output: `Opened project "${opened.slug}" (${opened.rootPath})`,
      };
    }

    if (sub === 'list') {
      const projects = input.orchestrator.listProjects();
      if (projects.length === 0) {
        return { ok: true, output: 'No projects found. Run `forge new <slug>` to create one.', activeProjectSlug: null };
      }
      const lines = [
        'Projects:',
        ...projects.map(
          (p) => `  ${p.slug === activeProject?.slug ? '*' : ' '} ${p.slug.padEnd(22)} ${p.name} (${p.rootPath})`,
        ),
      ];
      return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject?.slug ?? null };
    }

    if (sub === 'skills' || (sub === 'skill' && sub2 === 'list')) {
      return dispatchCommand({
        orchestrator: input.orchestrator,
        rawLine: '/skills',
        activeProjectSlug: activeProject?.slug ?? null,
        activeSessionId: input.activeSessionId,
      });
    }

    if (sub === 'workflow' && sub2 === 'list') {
      const pkgs = input.orchestrator.skillRegistry.listPackages();
      const lines: string[] = ['Available Workflows:'];
      for (const pkg of pkgs) {
        for (const wf of pkg.workflows.values()) {
          lines.push(`  • ${pkg.manifest.name}/${wf.name} (v${wf.version}, ${wf.steps.length} steps) — ${wf.description}`);
        }
      }
      return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject?.slug ?? null };
    }

    if (sub === 'model') {
      const modelArg = tokens[2];
      return dispatchCommand({
        orchestrator: input.orchestrator,
        rawLine: modelArg ? `/model ${modelArg}` : '/model',
        activeProjectSlug: activeProject?.slug ?? null,
        activeSessionId: input.activeSessionId,
      });
    }

    if (sub === 'approve') {
      return dispatchCommand({
        orchestrator: input.orchestrator,
        rawLine: `/approve ${tokens.slice(2).join(' ')}`.trim(),
        activeProjectSlug: activeProject?.slug ?? null,
        activeSessionId: input.activeSessionId,
      });
    }

    if (sub === 'reject') {
      return dispatchCommand({
        orchestrator: input.orchestrator,
        rawLine: `/reject ${tokens.slice(2).join(' ')}`.trim(),
        activeProjectSlug: activeProject?.slug ?? null,
        activeSessionId: input.activeSessionId,
      });
    }

    // All commands below require an active project
    if (!activeProject) {
      return {
        ok: false,
        output: 'No active project. Run `forge new <slug>` or `forge open <slug>` first.',
        activeProjectSlug: null,
      };
    }

    if (sub === 'status') {
      const snap = input.orchestrator.getProjectSnapshot(activeProject);
      const wfLine = snap.workflowState
        ? `${snap.workflowState.run.workflowName} (${snap.workflowState.run.id}) · ${snap.workflowState.run.status.toUpperCase()}`
        : 'none';
      const lines = [
        `Project:   ${snap.project.name} (${snap.project.slug})`,
        `Root:      ${snap.project.rootPath}`,
        `Model:     ${snap.manifest.models.default ?? '(unset — run /model <id>)'}`,
        `Context:   ${snap.manifest.context.include.length} included file(s)`,
        `Workflow:  ${wfLine}`,
        `Approvals: ${snap.pendingApprovals.length} pending`,
        `Artifacts: ${snap.artifacts.length} recorded`,
      ];
      return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject.slug };
    }

    if (sub === 'artifacts') {
      const files = input.orchestrator.listProjectFiles(activeProject);
      if (files.length === 0) {
        return { ok: true, output: 'Workspace contains no files yet.', activeProjectSlug: activeProject.slug };
      }
      const lines = [
        `Workspace Files (${activeProject.slug}):`,
        ...files.map((f) => `  [${f.category.padEnd(9)}] ${f.relativePath} (${f.sizeBytes} B)`),
      ];
      return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject.slug };
    }

    if (sub === 'history') {
      const events = input.orchestrator.store.listAuditEvents(activeProject.id, 25);
      const lines = [
        `Audit History (${activeProject.slug}):`,
        ...events.map((e) => `  ${e.createdAt}  ${e.eventType.padEnd(24)} ${e.summary}`),
      ];
      return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject.slug };
    }

    if (sub === 'context') {
      if (sub2 === 'add') {
        const filePath = tokens[3];
        if (!filePath) {
          return { ok: false, output: 'Usage: forge context add <file-path>', activeProjectSlug: activeProject.slug };
        }
        const res = await input.orchestrator.ingestFile(activeProject, { sourceFilePath: filePath });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: [
            `Ingested "${res.originalRelativePath}" -> "${res.extractedRelativePath}" (${res.extractedChars} chars)`,
            ...(res.totalPages ? [`Pages extracted: ${res.totalPages}`] : []),
            ...(res.warnings.length ? ['Warnings:', ...res.warnings.map((w) => `  - ${w}`)] : []),
          ].join('\n'),
        };
      }
      if (sub2 === 'inspect') {
        const assembly = input.orchestrator.inspectContext(activeProject, input.activeSessionId);
        const lines = [
          `Context Inspection (${assembly.projectSlug}) · ${assembly.totalChars} chars · ~${assembly.totalEstimatedTokens} tokens`,
          ...assembly.layers.map(
            (l) =>
              `  [${l.included ? 'IN ' : 'OUT'}] ${l.layer.padEnd(20)} ${l.source} (${l.chars} chars) — ${l.reason ?? ''}`,
          ),
        ];
        return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject.slug };
      }
      return { ok: false, output: 'Usage: forge context <add <path> | inspect>', activeProjectSlug: activeProject.slug };
    }

    if (sub === 'search') {
      const argStr = tokens.slice(2).map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' ');
      return dispatchCommand({
        orchestrator: input.orchestrator,
        rawLine: `/search ${argStr}`.trim(),
        activeProjectSlug: activeProject.slug,
        activeSessionId: input.activeSessionId,
      });
    }

    if (sub === 'permission') {
      const key = tokens[2] as 'file_write' | 'shell_execute' | 'external_network' | undefined;
      const mode = tokens[3] as 'allow' | 'approval' | 'deny' | undefined;
      const validKeys = ['file_write', 'shell_execute', 'external_network'];
      const validModes = ['allow', 'approval', 'deny'];
      if (!key || !mode || !validKeys.includes(key) || !validModes.includes(mode)) {
        return {
          ok: false,
          activeProjectSlug: activeProject.slug,
          output: 'Usage: forge permission <file_write|shell_execute|external_network> <allow|approval|deny>',
        };
      }
      input.orchestrator.setProjectPermission(activeProject, key, mode);
      return {
        ok: true,
        activeProjectSlug: activeProject.slug,
        action: 'refresh',
        output: `Updated permission "${key}" -> "${mode}" in ${activeProject.slug}/forge.yaml.`,
      };
    }

    if (sub === 'skill') {
      if (sub2 === 'run') {
        const skillRef = tokens[3];
        if (!skillRef) {
          return {
            ok: false,
            activeProjectSlug: activeProject.slug,
            output: 'Usage: forge skill run <skill-or-pkg/skill> [objective...]',
          };
        }
        const objective = tokens.slice(4).join(' ').trim();
        const res = await input.orchestrator.runSkillStandalone({
          project: activeProject,
          skillRef,
          userPrompt: objective || undefined,
        });
        const lines = [
          `Executed ${res.packageName}/${res.skillName} (model: ${res.modelId}${res.searchCount > 0 ? `, live searches: ${res.searchCount}` : ''})`,
          res.promoted
            ? `Saved artifact -> ${res.outputPath}`
            : `Staged artifact -> ${res.outputPath} (Approval required: \`/approve ${res.approvalId}\`)`,
          '',
          res.content.slice(0, 1600) + (res.content.length > 1600 ? '\n... (full output saved to workspace)' : ''),
        ];
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: lines.join('\n'),
        };
      }
      return {
        ok: false,
        activeProjectSlug: activeProject.slug,
        output: 'Usage: forge skill <list | run <skill> [objective...]>',
      };
    }

    if (sub === 'workflow') {
      const wfAction = sub2 ?? 'status';
      if (wfAction === 'status') {
        const state = input.orchestrator.workflowEngine.getRunState(activeProject);
        if (!state) {
          return {
            ok: true,
            activeProjectSlug: activeProject.slug,
            output:
              'No workflow run initialized. Run `forge proposal run` or `forge workflow run engineering/full-innovation-proposal`.',
          };
        }
        return { ok: true, output: formatWorkflowState(state), activeProjectSlug: activeProject.slug };
      }

      if (wfAction === 'run') {
        const wfRef = tokens[3] ?? 'engineering/full-innovation-proposal';
        const wfDef = input.orchestrator.skillRegistry.getWorkflow('engineering', wfRef);
        if (!wfDef) {
          return {
            ok: false,
            activeProjectSlug: activeProject.slug,
            output: `Workflow "${wfRef}" not found. Run \`forge workflow list\` to inspect available workflows.`,
          };
        }
        const init = input.orchestrator.workflowEngine.initRun({
          project: activeProject,
          packageName: wfDef.packageName,
          workflowName: wfDef.name,
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        const next = await input.orchestrator.workflowEngine.runUntilBlocked({
          project: activeProject,
          runId: init.run.id,
          packageName: wfDef.packageName,
          workflowName: wfDef.name,
          aiProvider: input.orchestrator.getAIProvider(),
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: formatWorkflowState(next),
        };
      }

      if (wfAction === 'resume') {
        const state = input.orchestrator.workflowEngine.getRunState(activeProject);
        if (!state) {
          return {
            ok: false,
            activeProjectSlug: activeProject.slug,
            output: 'No workflow run to resume.',
          };
        }
        const next = await input.orchestrator.workflowEngine.runUntilBlocked({
          project: activeProject,
          runId: state.run.id,
          packageName: state.run.packageName || 'proposal',
          workflowName: state.run.workflowName,
          aiProvider: input.orchestrator.getAIProvider(),
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: formatWorkflowState(next),
        };
      }

      return {
        ok: false,
        activeProjectSlug: activeProject.slug,
        output: 'Usage: forge workflow <list | status | run <pkg/workflow> | resume>',
      };
    }

    if (sub === 'proposal') {
      const action = sub2 ?? 'status';
      if (action === 'init') {
        const state = input.orchestrator.workflowEngine.initRun({
          project: activeProject,
          packageName: 'proposal',
          workflowName: 'standard-proposal',
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: `Initialized proposal workflow run ${state.run.id} (${state.steps.length} steps, model: ${state.run.selectedModel}).`,
        };
      }

      if (action === 'run') {
        let state = input.orchestrator.workflowEngine.getRunState(activeProject);
        if (!state) {
          state = input.orchestrator.workflowEngine.initRun({
            project: activeProject,
            packageName: 'proposal',
            workflowName: 'standard-proposal',
            globalSettings: input.orchestrator.getGlobalSettings(),
          });
        }
        const next = await input.orchestrator.workflowEngine.runUntilBlocked({
          project: activeProject,
          runId: state.run.id,
          packageName: state.run.packageName || 'proposal',
          workflowName: state.run.workflowName,
          aiProvider: input.orchestrator.getAIProvider(),
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: formatWorkflowState(next),
        };
      }

      if (action === 'resume') {
        const state = input.orchestrator.workflowEngine.getRunState(activeProject);
        if (!state) {
          return { ok: false, output: 'No workflow run to resume. Run `forge proposal init` first.', activeProjectSlug: activeProject.slug };
        }
        const next = await input.orchestrator.workflowEngine.runUntilBlocked({
          project: activeProject,
          runId: state.run.id,
          packageName: state.run.packageName || 'proposal',
          workflowName: state.run.workflowName,
          aiProvider: input.orchestrator.getAIProvider(),
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: formatWorkflowState(next),
        };
      }

      if (action === 'rerun') {
        const stepId = tokens[3];
        const state = input.orchestrator.workflowEngine.getRunState(activeProject);
        if (!state || !stepId) {
          return { ok: false, output: 'Usage: forge proposal rerun <step_id>', activeProjectSlug: activeProject.slug };
        }
        const pkgName = state.run.packageName || 'proposal';
        const wfName = state.run.workflowName || 'standard-proposal';
        const rerun = input.orchestrator.workflowEngine.rerunStepAndInvalidateDownstream(
          activeProject,
          state.run.id,
          pkgName,
          wfName,
          stepId,
        );
        const next = await input.orchestrator.workflowEngine.runUntilBlocked({
          project: activeProject,
          runId: state.run.id,
          packageName: pkgName,
          workflowName: wfName,
          aiProvider: input.orchestrator.getAIProvider(),
          globalSettings: input.orchestrator.getGlobalSettings(),
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: `Reran "${stepId}" (invalidated: ${rerun.invalidatedSteps.join(', ') || 'none'}).\n${formatWorkflowState(next)}`,
        };
      }

      if (action === 'status') {
        const state = input.orchestrator.workflowEngine.getRunState(activeProject);
        if (!state) {
          return { ok: true, output: 'No proposal workflow run initialized. Run `forge proposal init`.', activeProjectSlug: activeProject.slug };
        }
        return { ok: true, output: formatWorkflowState(state), activeProjectSlug: activeProject.slug };
      }

      if (action === 'review') {
        const rbAbs = resolveProjectPath(activeProject.rootPath, 'artifacts/proposal/rulebook-analysis.json');
        const rb = fs.existsSync(rbAbs)
          ? RulebookAnalysisOutputSchema.parse(JSON.parse(fs.readFileSync(rbAbs, 'utf8')))
          : null;
        const qc = runProposalQualityChecks(activeProject, rb);
        const lines = [
          `Proposal Pre-Export Quality Check: ${qc.passed ? 'PASSED' : 'FAILED'}`,
          ...qc.checks.map((c) => `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.name} — ${c.details}`),
        ];
        return { ok: true, output: lines.join('\n'), activeProjectSlug: activeProject.slug };
      }

      if (action === 'export') {
        const formatIdx = tokens.indexOf('--format');
        const fmt = (formatIdx !== -1 ? tokens[formatIdx + 1] : 'pdf')?.toLowerCase();
        const toolName = fmt === 'docx' ? 'pandoc_export' : 'latex_compile';
        const approval = input.orchestrator.approvalManager.requestGateApproval({
          project: activeProject,
          runId: input.orchestrator.workflowEngine.getRunState(activeProject)?.run.id ?? 'manual',
          stepId: toolName,
          actionType: 'shell_execute',
          description: `Approve export (${fmt?.toUpperCase()}) via ${toolName}`,
          reason: `Manual export requested for ${fmt?.toUpperCase()} deliverable`,
          targetPath: fmt === 'docx' ? 'artifacts/proposal/exports/proposal.docx' : 'artifacts/proposal/exports/proposal.pdf',
          preview: `Tool: ${toolName}\nEntry: artifacts/proposal/proposal/main.tex`,
        });
        return {
          ok: true,
          activeProjectSlug: activeProject.slug,
          action: 'refresh',
          output: `Export gated for approval (${approval.id}). Approve via \`/approve ${approval.id}\` or the Approval Inspector.`,
        };
      }
    }

    return {
      ok: false,
      output: `Unknown forge subcommand "${sub}". Run \`forge help\` for available commands.`,
      activeProjectSlug: activeProject.slug,
    };
  } catch (err) {
    return {
      ok: false,
      output: `Error: ${sanitizeErrorMessage(err)}`,
      activeProjectSlug: activeProject?.slug ?? input.activeProjectSlug ?? null,
    };
  }
}

function parseSearchArgs(args: string[]): { mode: 'all' | 'web' | 'scholarly'; query: string } {
  let mode: 'all' | 'web' | 'scholarly' = 'all';
  const queryParts: string[] = [];
  for (const token of args) {
    if (token === '--scholarly') {
      mode = 'scholarly';
    } else if (token === '--web') {
      mode = 'web';
    } else {
      queryParts.push(token);
    }
  }
  return { mode, query: queryParts.join(' ').trim() };
}

function formatWorkflowState(state: NonNullable<ReturnType<ForgeOrchestrator['workflowEngine']['getRunState']>>): string {
  const lines = [
    `Workflow Run: ${state.run.packageName}/${state.run.workflowName} (${state.run.id}) · Status: ${state.run.status.toUpperCase()} · Model: ${state.run.selectedModel ?? 'unset'}`,
    ...state.steps.map(
      (s, i) =>
        `  ${String(i + 1).padStart(2, '0')}. [${s.status.toUpperCase().padEnd(17)}] ${s.stepId.padEnd(23)} ${s.name}${s.errorMessage ? ` — ${s.errorMessage}` : ''}`,
    ),
  ];
  if (state.pendingApprovals.length > 0) {
    lines.push('', 'Pending Approvals:');
    for (const a of state.pendingApprovals) {
      lines.push(`  • ${a.id}: ${a.description} -> ${a.targetPath} (run \`/approve ${a.id}\` or \`/reject ${a.id}\`)`);
    }
  }
  return lines.join('\n');
}
