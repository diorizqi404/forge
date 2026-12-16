import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { getBundledPackagesRoot, getForgePaths } from '../config/global-config.ts';
import {
  PackageManifestSchema,
  SkillSchemaFileSchema,
  WorkflowDefinitionSchema,
} from '../schemas.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { PackageManifest, SkillManifest, WorkflowDefinition } from '../types.ts';

export class SkillValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillValidationError';
  }
}

export interface LoadedPackage {
  manifest: PackageManifest;
  sourcePath: string;
  skills: Map<string, SkillManifest>;
  workflows: Map<string, WorkflowDefinition>;
}

export class SkillRegistry {
  private readonly packages = new Map<string, LoadedPackage>();

  constructor(private readonly store?: ForgeStore) {}

  discoverPackages(searchRoots?: string[]): LoadedPackage[] {
    const roots = searchRoots ?? [getForgePaths().packagesDir, getBundledPackagesRoot()];
    this.packages.clear();

    for (const root of roots) {
      if (!fs.existsSync(root)) {
        continue;
      }
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue;
        }
        const pkgDir = path.join(root, entry.name);
        const manifestFile = path.join(pkgDir, 'package.yaml');
        if (!fs.existsSync(manifestFile)) {
          continue;
        }
        if (this.packages.has(entry.name)) {
          continue;
        }
        const loaded = this.loadPackageFromDir(pkgDir);
        this.packages.set(loaded.manifest.name, loaded);
      }
    }

    return [...this.packages.values()];
  }

  loadPackageFromDir(pkgDir: string): LoadedPackage {
    const manifestFile = path.join(pkgDir, 'package.yaml');
    if (!fs.existsSync(manifestFile)) {
      throw new SkillValidationError(`Missing package.yaml in ${pkgDir}`);
    }
    const rawPkg = YAML.parse(fs.readFileSync(manifestFile, 'utf8'));
    const parsedPkg = PackageManifestSchema.safeParse(rawPkg);
    if (!parsedPkg.success) {
      throw new SkillValidationError(
        `Invalid package.yaml in ${pkgDir}: ${parsedPkg.error.message}`,
      );
    }

    const pkgManifest = parsedPkg.data;
    this.store?.upsertPackage(pkgManifest, pkgDir);

    const skills = new Map<string, SkillManifest>();
    for (const skillName of pkgManifest.skills) {
      const skillDir = path.join(pkgDir, 'skills', skillName);
      const schemaPath = path.join(skillDir, 'schema.yaml');
      const mdPath = path.join(skillDir, 'SKILL.md');
      if (!fs.existsSync(schemaPath) || !fs.existsSync(mdPath)) {
        throw new SkillValidationError(
          `Skill "${skillName}" in package "${pkgManifest.name}" must contain both SKILL.md and schema.yaml`,
        );
      }

      const rawSchema = YAML.parse(fs.readFileSync(schemaPath, 'utf8'));
      const parsedSchema = SkillSchemaFileSchema.safeParse(rawSchema);
      if (!parsedSchema.success) {
        throw new SkillValidationError(
          `Invalid schema.yaml for skill "${skillName}": ${parsedSchema.error.message}`,
        );
      }

      const instructions = fs.readFileSync(mdPath, 'utf8');
      const skillManifest: SkillManifest = {
        ...parsedSchema.data,
        packageName: pkgManifest.name,
        instructions,
      };
      skills.set(skillManifest.name, skillManifest);
      this.store?.upsertSkill(skillManifest);
    }

    const workflows = new Map<string, WorkflowDefinition>();
    for (const wfName of pkgManifest.workflows) {
      const wfPath = path.join(pkgDir, 'workflows', `${wfName}.yaml`);
      if (!fs.existsSync(wfPath)) {
        throw new SkillValidationError(
          `Workflow "${wfName}" declared in ${pkgManifest.name}/package.yaml not found at ${wfPath}`,
        );
      }
      const rawWf = YAML.parse(fs.readFileSync(wfPath, 'utf8'));
      const parsedWf = WorkflowDefinitionSchema.safeParse(rawWf);
      if (!parsedWf.success) {
        throw new SkillValidationError(
          `Invalid workflow "${wfName}.yaml": ${parsedWf.error.message}`,
        );
      }
      const wfDef: WorkflowDefinition = {
        ...parsedWf.data,
        packageName: pkgManifest.name,
      };
      workflows.set(wfDef.name, wfDef);
      this.store?.upsertWorkflowDefinition(wfDef);
    }

    return {
      manifest: pkgManifest,
      sourcePath: pkgDir,
      skills,
      workflows,
    };
  }

  getPackage(name: string): LoadedPackage | null {
    if (this.packages.size === 0) {
      this.discoverPackages();
    }
    return this.packages.get(name) ?? null;
  }

  listPackages(): LoadedPackage[] {
    if (this.packages.size === 0) {
      this.discoverPackages();
    }
    return [...this.packages.values()];
  }

  getSkill(packageName: string, skillName: string): SkillManifest | null {
    return this.getPackage(packageName)?.skills.get(skillName) ?? null;
  }

  getWorkflow(packageName: string, workflowName: string): WorkflowDefinition | null {
    return this.getPackage(packageName)?.workflows.get(workflowName) ?? null;
  }
}
