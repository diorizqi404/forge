import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { GlobalSettingsSchema } from '../schemas.ts';
import { resolveForgeHome, resolveWorkspaceRoot } from '../security/paths.ts';
import type { GlobalSettings } from '../types.ts';

export interface ForgeEnvironmentPaths {
  forgeHome: string;
  configDir: string;
  packagesDir: string;
  registryDir: string;
  dataDir: string;
  logsDir: string;
  workspaceRoot: string;
  settingsFile: string;
  modelsFile: string;
  dbFile: string;
}

export function getForgePaths(): ForgeEnvironmentPaths {
  const forgeHome = resolveForgeHome();
  const workspaceRoot = resolveWorkspaceRoot();
  return {
    forgeHome,
    configDir: path.join(forgeHome, 'config'),
    packagesDir: path.join(forgeHome, 'packages'),
    registryDir: path.join(forgeHome, 'registry'),
    dataDir: path.join(forgeHome, 'data'),
    logsDir: path.join(forgeHome, 'logs'),
    workspaceRoot,
    settingsFile: path.join(forgeHome, 'config', 'settings.yaml'),
    modelsFile: path.join(forgeHome, 'config', 'models.yaml'),
    dbFile: path.join(forgeHome, 'data', 'forge.sqlite'),
  };
}

export function getBundledPackagesRoot(): string {
  return path.resolve(process.cwd(), 'packages');
}

export function ensureForgeHomeInitialized(): ForgeEnvironmentPaths {
  const paths = getForgePaths();
  for (const dir of [
    paths.forgeHome,
    paths.configDir,
    paths.packagesDir,
    paths.registryDir,
    paths.dataDir,
    paths.logsDir,
    paths.workspaceRoot,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!fs.existsSync(paths.settingsFile)) {
    const defaultSettings: GlobalSettings = {
      ai: {
        provider: 'omniroute',
        base_url: '${OMNIROUTE_BASE_URL}',
        api_key_env: 'OMNIROUTE_API_KEY',
        default_model: process.env.FORGE_DEFAULT_MODEL?.trim() || null,
        use_test_adapter: process.env.FORGE_USE_TEST_ADAPTER === 'true',
      },
      workspace: {
        root: paths.workspaceRoot,
      },
      interface: {
        theme: 'dark',
        stream: true,
      },
      execution: {
        default_file_write: 'approval',
        default_shell_execute: 'approval',
        default_external_side_effect: 'approval',
      },
    };
    fs.writeFileSync(paths.settingsFile, YAML.stringify(defaultSettings), 'utf8');
  }

  if (!fs.existsSync(paths.modelsFile)) {
    const modelsYaml = {
      schema_version: 1,
      gateway: 'omniroute',
      cached_models: [] as string[],
      last_discovered_at: null as string | null,
    };
    fs.writeFileSync(paths.modelsFile, YAML.stringify(modelsYaml), 'utf8');
  }

  // Sync all bundled packages (engineering, proposal, etc.) into ~/.forge/packages/
  const bundledRoot = getBundledPackagesRoot();
  if (fs.existsSync(bundledRoot)) {
    for (const entry of fs.readdirSync(bundledRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const pkgSrc = path.join(bundledRoot, entry.name);
      if (!fs.existsSync(path.join(pkgSrc, 'package.yaml'))) {
        continue;
      }
      const pkgDest = path.join(paths.packagesDir, entry.name);
      fs.cpSync(pkgSrc, pkgDest, { recursive: true, force: true });
    }
  }

  return paths;
}

export function loadGlobalSettings(): GlobalSettings {
  const paths = ensureForgeHomeInitialized();
  const raw = fs.readFileSync(paths.settingsFile, 'utf8');
  const parsed = YAML.parse(raw) ?? {};
  return GlobalSettingsSchema.parse(parsed);
}

export function saveGlobalSettings(settings: GlobalSettings): void {
  const paths = ensureForgeHomeInitialized();
  const validated = GlobalSettingsSchema.parse(settings);
  fs.writeFileSync(paths.settingsFile, YAML.stringify(validated), 'utf8');
}

export function resolveEffectiveOmniRouteBaseUrl(settings?: GlobalSettings): string {
  const envUrl = process.env.OMNIROUTE_BASE_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  const s = settings ?? loadGlobalSettings();
  const configured = s.ai.base_url;
  if (configured && configured !== '${OMNIROUTE_BASE_URL}') {
    return configured.replace(/\/+$/, '');
  }
  return 'http://127.0.0.1:20128/v1';
}

export function resolveEffectiveOmniRouteApiKey(settings?: GlobalSettings): string | null {
  const s = settings ?? loadGlobalSettings();
  const envName = s.ai.api_key_env || 'OMNIROUTE_API_KEY';
  const val = process.env[envName]?.trim();
  return val || null;
}

export function updateCachedModels(modelIds: string[]): void {
  const paths = ensureForgeHomeInitialized();
  const payload = {
    schema_version: 1,
    gateway: 'omniroute',
    cached_models: modelIds,
    last_discovered_at: new Date().toISOString(),
  };
  fs.writeFileSync(paths.modelsFile, YAML.stringify(payload), 'utf8');
}
