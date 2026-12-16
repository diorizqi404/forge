import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { resolveProjectPath } from '../security/paths.ts';
import { sanitizeErrorMessage } from '../security/redact.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { ProjectRecord } from '../types.ts';
import { fetchSafeWebPage, searchInternetAndScholarly } from './internet.ts';

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  name: string;
  version: string;
  description: string;
  readOnly: boolean;
  externalNetwork: boolean;
  approvalRequired: boolean;
  inputSchema: z.ZodType<TInput>;
  execute: (ctx: ToolExecutionContext, input: TInput) => Promise<TOutput>;
}

export interface ToolExecutionContext {
  project: ProjectRecord;
  store: ForgeStore;
  runId?: string;
  stepId?: string;
  approved?: boolean;
}

export class ToolPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolPermissionError';
  }
}

export function spawnArgvProcess(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = 30_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Process "${command}" timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export function detectBinary(command: string): { available: boolean; path: string | null; version: string | null } {
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return { available: true, path: candidate, version: null };
    } catch {
      continue;
    }
  }
  return { available: false, path: null, version: null };
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<any, any>>();

  constructor() {
    this.registerDefaults();
  }

  register<TInput, TOutput>(def: ToolDefinition<TInput, TOutput>): void {
    this.tools.set(def.name, def);
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  get(name: string): ToolDefinition | null {
    return this.tools.get(name) ?? null;
  }

  async invoke<TOutput = unknown>(
    name: string,
    ctx: ToolExecutionContext,
    rawInput: unknown,
  ): Promise<TOutput> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Unknown tool "${name}"`);
    }

    if (tool.approvalRequired && !ctx.approved) {
      ctx.store.recordToolExecution({
        projectId: ctx.project.id,
        runId: ctx.runId,
        stepId: ctx.stepId,
        toolName: name,
        inputSummary: JSON.stringify(rawInput),
        outputSummary: 'Blocked: explicit human approval required',
        status: 'rejected_unapproved',
      });
      throw new ToolPermissionError(
        `Tool "${name}" requires explicit human approval before execution.`,
      );
    }

    const parsedInput = tool.inputSchema.parse(rawInput);
    try {
      const output = (await tool.execute(ctx, parsedInput)) as TOutput;
      ctx.store.recordToolExecution({
        projectId: ctx.project.id,
        runId: ctx.runId,
        stepId: ctx.stepId,
        toolName: name,
        inputSummary: JSON.stringify(parsedInput).slice(0, 300),
        outputSummary: JSON.stringify(output).slice(0, 300),
        status: 'succeeded',
      });
      return output;
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      ctx.store.recordToolExecution({
        projectId: ctx.project.id,
        runId: ctx.runId,
        stepId: ctx.stepId,
        toolName: name,
        inputSummary: JSON.stringify(parsedInput).slice(0, 300),
        outputSummary: msg,
        status: 'failed',
      });
      throw err;
    }
  }

  private registerDefaults(): void {
    this.register({
      name: 'project_file_read',
      version: '1.0.0',
      description: 'Read a file confined strictly to the active project workspace.',
      readOnly: true,
      externalNetwork: false,
      approvalRequired: false,
      inputSchema: z.object({ relativePath: z.string().min(1) }),
      execute: async (ctx, input) => {
        const abs = resolveProjectPath(ctx.project.rootPath, input.relativePath);
        if (!fs.existsSync(abs)) {
          throw new Error(`File not found: ${input.relativePath}`);
        }
        return {
          relativePath: input.relativePath,
          content: fs.readFileSync(abs, 'utf8'),
        };
      },
    });

    this.register({
      name: 'project_file_write',
      version: '1.0.0',
      description: 'Write a canonical file inside the active project workspace (requires explicit approval).',
      readOnly: false,
      externalNetwork: false,
      approvalRequired: true,
      inputSchema: z.object({
        relativePath: z.string().min(1),
        content: z.string(),
      }),
      execute: async (ctx, input) => {
        const abs = resolveProjectPath(ctx.project.rootPath, input.relativePath);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, input.content, 'utf8');
        ctx.store.recordArtifact({
          projectId: ctx.project.id,
          runId: ctx.runId,
          stepId: ctx.stepId,
          relativePath: input.relativePath,
          status: 'promoted',
          content: input.content,
        });
        return { written: input.relativePath, bytes: Buffer.byteLength(input.content) };
      },
    });

    this.register({
      name: 'latex_compile',
      version: '1.0.0',
      description: 'Compile modular LaTeX entry point to PDF using xelatex/lualatex via argument arrays.',
      readOnly: false,
      externalNetwork: false,
      approvalRequired: true,
      inputSchema: z.object({
        texEntryPath: z.string().default('artifacts/proposal/proposal/main.tex'),
        engine: z.enum(['xelatex', 'lualatex', 'pdflatex']).default('xelatex'),
      }),
      execute: async (ctx, input) => {
        const texEntryPath = input.texEntryPath ?? 'artifacts/proposal/proposal/main.tex';
        const engine = input.engine ?? 'xelatex';
        const texAbs = resolveProjectPath(ctx.project.rootPath, texEntryPath);
        if (!fs.existsSync(texAbs)) {
          throw new Error(`LaTeX entry file not found: ${texEntryPath}`);
        }
        const preferredEngines: Array<'xelatex' | 'lualatex' | 'pdflatex'> = [
          engine,
          'xelatex',
          'lualatex',
          'pdflatex',
        ];
        const chosen = preferredEngines.find((bin) => detectBinary(bin).available);
        const exportsDir = resolveProjectPath(ctx.project.rootPath, 'artifacts/proposal/exports');
        fs.mkdirSync(exportsDir, { recursive: true });

        if (!chosen) {
          return {
            compiled: false,
            binaryAvailable: false,
            engine: null,
            outputPath: 'artifacts/proposal/exports/proposal.pdf',
            logPath: 'artifacts/proposal/exports/latex-compile.log',
            message:
              'LaTeX compiler binary (xelatex/lualatex/pdflatex) is not installed in this Linux environment. Modular .tex sources are ready; run `forge doctor` for installation commands.',
          };
        }

        const texDir = path.dirname(texAbs);
        const texFile = path.basename(texAbs);
        const res = await spawnArgvProcess(
          chosen,
          ['-interaction=nonstopmode', '-halt-on-error', `-output-directory=${exportsDir}`, texFile],
          texDir,
          60_000,
        );
        const logRel = 'artifacts/proposal/exports/latex-compile.log';
        const logAbs = resolveProjectPath(ctx.project.rootPath, logRel);
        fs.writeFileSync(logAbs, `${res.stdout}\n${res.stderr}`, 'utf8');

        const generatedPdf = path.join(exportsDir, texFile.replace(/\.tex$/, '.pdf'));
        const targetPdf = path.join(exportsDir, 'proposal.pdf');
        if (res.code === 0 && fs.existsSync(generatedPdf)) {
          if (generatedPdf !== targetPdf) {
            fs.copyFileSync(generatedPdf, targetPdf);
          }
          ctx.store.recordArtifact({
            projectId: ctx.project.id,
            runId: ctx.runId,
            stepId: ctx.stepId,
            relativePath: 'artifacts/proposal/exports/proposal.pdf',
            status: 'promoted',
            content: fs.readFileSync(targetPdf),
            mimeType: 'application/pdf',
          });
        }

        return {
          compiled: res.code === 0 && fs.existsSync(targetPdf),
          binaryAvailable: true,
          engine: chosen,
          exitCode: res.code,
          outputPath: 'artifacts/proposal/exports/proposal.pdf',
          logPath: logRel,
          message:
            res.code === 0
              ? `Compiled PDF successfully with ${chosen}.`
              : `${chosen} exited with code ${res.code}. Inspect ${logRel}.`,
        };
      },
    });

    this.register({
      name: 'pandoc_export',
      version: '1.0.0',
      description: 'Export LaTeX proposal to DOCX via Pandoc using argument arrays (best-effort).',
      readOnly: false,
      externalNetwork: false,
      approvalRequired: true,
      inputSchema: z.object({
        texEntryPath: z.string().default('artifacts/proposal/proposal/main.tex'),
        outputPath: z.string().default('artifacts/proposal/exports/proposal.docx'),
      }),
      execute: async (ctx, input) => {
        const texEntryPath = input.texEntryPath ?? 'artifacts/proposal/proposal/main.tex';
        const outputPath = input.outputPath ?? 'artifacts/proposal/exports/proposal.docx';
        const texAbs = resolveProjectPath(ctx.project.rootPath, texEntryPath);
        if (!fs.existsSync(texAbs)) {
          throw new Error(`LaTeX entry file not found: ${texEntryPath}`);
        }
        const outAbs = resolveProjectPath(ctx.project.rootPath, outputPath);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });

        if (!detectBinary('pandoc').available) {
          return {
            exported: false,
            binaryAvailable: false,
            outputPath,
            message:
              'Pandoc binary is not installed in this environment. Run `forge doctor` for Linux installation steps.',
          };
        }

        const texDir = path.dirname(texAbs);
        const res = await spawnArgvProcess(
          'pandoc',
          [path.basename(texAbs), '-o', outAbs],
          texDir,
          45_000,
        );
        const logRel = 'artifacts/proposal/exports/pandoc-export.log';
        fs.writeFileSync(
          resolveProjectPath(ctx.project.rootPath, logRel),
          `${res.stdout}\n${res.stderr}`,
          'utf8',
        );

        if (res.code === 0 && fs.existsSync(outAbs)) {
          ctx.store.recordArtifact({
            projectId: ctx.project.id,
            runId: ctx.runId,
            stepId: ctx.stepId,
            relativePath: outputPath,
            status: 'promoted',
            content: fs.readFileSync(outAbs),
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          });
        }

        return {
          exported: res.code === 0 && fs.existsSync(outAbs),
          binaryAvailable: true,
          exitCode: res.code,
          outputPath,
          logPath: logRel,
          message:
            res.code === 0
              ? 'Exported DOCX via pandoc (verify competition template layout).'
              : `Pandoc exited with code ${res.code}. Inspect ${logRel}.`,
        };
      },
    });

    this.register({
      name: 'internet_search',
      version: '1.0.0',
      description:
        'Search public web (DuckDuckGo) and academic literature (OpenAlex, Crossref, arXiv) with untrusted-data framing.',
      readOnly: true,
      externalNetwork: true,
      approvalRequired: true,
      inputSchema: z.object({
        query: z.string().min(2).max(220),
        mode: z.enum(['all', 'web', 'scholarly']).default('all'),
        maxResults: z.number().int().min(1).max(15).default(6),
      }),
      execute: async (_ctx, input) => {
        return searchInternetAndScholarly({
          query: input.query,
          mode: input.mode ?? 'all',
          maxResults: input.maxResults ?? 6,
        });
      },
    });

    this.register({
      name: 'web_fetch',
      version: '1.0.0',
      description:
        'Fetch and extract readable text from an explicit public http/https URL (blocks private/loopback/metadata IPs).',
      readOnly: true,
      externalNetwork: true,
      approvalRequired: true,
      inputSchema: z.object({
        url: z.string().min(8).max(1000),
        maxChars: z.number().int().min(200).max(20000).default(8000),
      }),
      execute: async (_ctx, input) => {
        return fetchSafeWebPage(input.url, input.maxChars ?? 8000);
      },
    });
  }
}
