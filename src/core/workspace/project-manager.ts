import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ensureForgeHomeInitialized } from '../config/global-config.ts';
import { ForgeYamlManifestSchema } from '../schemas.ts';
import {
  assertValidSlug,
  PathIsolationError,
  resolveProjectPath,
} from '../security/paths.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { ForgeYamlManifest, ProjectRecord } from '../types.ts';

const WORKSPACE_SUBDIRS = [
  'input',
  'context',
  'knowledge',
  'knowledge/proposed',
  'knowledge/approved',
  'knowledge/superseded',
  'sessions',
  'workflows',
  'artifacts',
  'artifacts/proposal',
  'artifacts/proposal/proposal',
  'artifacts/proposal/proposal/chapters',
  'artifacts/proposal/proposal/figures',
  'artifacts/proposal/proposal/tables',
  'artifacts/proposal/proposal/template',
  'artifacts/proposal/review',
  'artifacts/proposal/exports',
  'source',
  '.forge',
  '.forge/staging',
  '.forge/state',
  '.forge/cache',
];

export class ProjectManager {
  constructor(private readonly store: ForgeStore) {}

  createProject(input: {
    slug: string;
    name?: string;
    description?: string;
    packages?: string[];
    defaultModel?: string | null;
  }): ProjectRecord {
    const slug = assertValidSlug(input.slug);
    const existing = this.store.getProjectBySlug(slug);
    if (existing) {
      throw new Error(`Project "${slug}" already exists at ${existing.rootPath}`);
    }

    const paths = ensureForgeHomeInitialized();
    const projectRoot = path.resolve(paths.workspaceRoot, slug);
    if (
      projectRoot !== paths.workspaceRoot &&
      !projectRoot.startsWith(paths.workspaceRoot + path.sep)
    ) {
      throw new PathIsolationError(`Invalid project workspace path for slug "${slug}"`);
    }

    for (const rel of WORKSPACE_SUBDIRS) {
      fs.mkdirSync(path.join(projectRoot, rel), { recursive: true });
    }

    const createdDate = new Date().toISOString().slice(0, 10);
    const manifest: ForgeYamlManifest = {
      schema_version: 1,
      project: {
        id: slug,
        name: input.name?.trim() || slug,
        description: input.description?.trim() || 'Forge integrated engineering project workspace',
        created_at: createdDate,
      },
      packages: input.packages?.length ? input.packages : ['engineering', 'proposal'],
      models: {
        default: input.defaultModel ?? null,
        overrides: {},
      },
      context: {
        include: [],
        exclude: ['source/node_modules/**', 'artifacts/exports/**'],
      },
      permissions: {
        file_write: 'approval',
        shell_execute: 'approval',
        external_network: 'approval',
      },
    };

    const validated = ForgeYamlManifestSchema.parse(manifest);
    fs.writeFileSync(path.join(projectRoot, 'forge.yaml'), YAML.stringify(validated), 'utf8');

    const record = this.store.upsertProject({
      slug,
      name: validated.project.name,
      description: validated.project.description,
      rootPath: projectRoot,
      activePackages: validated.packages,
    });

    this.store.recordAuditEvent({
      projectId: record.id,
      eventType: 'project.created',
      actor: 'user',
      summary: `Created isolated project workspace "${slug}" at ${projectRoot}`,
      metadata: { slug, packages: validated.packages },
    });

    return record;
  }

  openProject(slugOrPath: string): ProjectRecord {
    const trimmed = slugOrPath.trim();
    const bySlug = this.store.getProjectBySlug(trimmed);
    if (bySlug && fs.existsSync(bySlug.rootPath)) {
      return bySlug;
    }

    const resolvedPath = path.resolve(trimmed);
    const manifestPath = path.join(resolvedPath, 'forge.yaml');
    if (fs.existsSync(manifestPath)) {
      const manifest = this.readManifestFromPath(manifestPath);
      return this.store.upsertProject({
        slug: manifest.project.id,
        name: manifest.project.name,
        description: manifest.project.description,
        rootPath: resolvedPath,
        activePackages: manifest.packages,
      });
    }

    throw new Error(`Project "${slugOrPath}" not found.`);
  }

  listProjects(): ProjectRecord[] {
    return this.store.listProjects();
  }

  getManifest(project: ProjectRecord): ForgeYamlManifest {
    const manifestPath = resolveProjectPath(project.rootPath, 'forge.yaml');
    return this.readManifestFromPath(manifestPath);
  }

  saveManifest(project: ProjectRecord, manifest: ForgeYamlManifest): ForgeYamlManifest {
    const validated = ForgeYamlManifestSchema.parse(manifest);
    const manifestPath = resolveProjectPath(project.rootPath, 'forge.yaml');
    fs.writeFileSync(manifestPath, YAML.stringify(validated), 'utf8');
    this.store.upsertProject({
      id: project.id,
      slug: project.slug,
      name: validated.project.name,
      description: validated.project.description,
      rootPath: project.rootPath,
      activePackages: validated.packages,
    });
    return validated;
  }

  private readManifestFromPath(manifestPath: string): ForgeYamlManifest {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = YAML.parse(raw) ?? {};
    return ForgeYamlManifestSchema.parse(parsed);
  }
}
