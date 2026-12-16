import fs from 'node:fs';
import {
  ensureForgeHomeInitialized,
  loadGlobalSettings,
  resolveEffectiveOmniRouteApiKey,
  resolveEffectiveOmniRouteBaseUrl,
} from '../config/global-config.ts';
import { detectBinary, spawnArgvProcess } from '../tools/registry.ts';
import type { DoctorCheckItem, DoctorReport } from '../types.ts';

async function readBinaryVersion(bin: string, args: string[]): Promise<string | null> {
  try {
    const res = await spawnArgvProcess(bin, args, process.cwd(), 5_000);
    const firstLine = (res.stdout || res.stderr).split('\n')[0]?.trim() ?? '';
    return firstLine || null;
  } catch {
    return null;
  }
}

export function getLinuxDependencyInstallScript(): string {
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    '# FORGE Linux System Dependencies Installer (XeLaTeX, LuaLaTeX, Pandoc)',
    'if command -v apt-get >/dev/null 2>&1; then',
    '  sudo apt-get update',
    '  sudo apt-get install -y texlive-xetex texlive-luatex texlive-latex-extra texlive-lang-other pandoc',
    'elif command -v pacman >/dev/null 2>&1; then',
    '  sudo pacman -Sy --noconfirm texlive-xetex texlive-luatex texlive-latexextra pandoc',
    'elif command -v dnf >/dev/null 2>&1; then',
    '  sudo dnf install -y texlive-xetex texlive-luatex texlive-scheme-medium pandoc',
    'else',
    '  echo "Unsupported package manager. Install TeX Live (xelatex/lualatex) and pandoc manually."',
    '  exit 1',
    'fi',
  ].join('\n');
}

export async function runDoctor(): Promise<DoctorReport> {
  const paths = ensureForgeHomeInitialized();
  const settings = loadGlobalSettings();
  const baseUrl = resolveEffectiveOmniRouteBaseUrl(settings);
  const apiKey = resolveEffectiveOmniRouteApiKey(settings);

  const checks: DoctorCheckItem[] = [];

  for (const spec of [
    { name: 'bun', category: 'runtime' as const, vArgs: ['--version'], requiredFor: 'CLI / OpenTUI runtime' },
    { name: 'node', category: 'runtime' as const, vArgs: ['--version'], requiredFor: 'Web Terminal server runtime' },
    {
      name: 'xelatex',
      category: 'tex' as const,
      vArgs: ['--version'],
      requiredFor: 'Primary PDF compilation (Unicode/Indonesian)',
      installHint: 'sudo apt install texlive-xetex',
    },
    {
      name: 'lualatex',
      category: 'tex' as const,
      vArgs: ['--version'],
      requiredFor: 'Alternative LaTeX PDF compilation',
      installHint: 'sudo apt install texlive-luatex',
    },
    {
      name: 'pandoc',
      category: 'export' as const,
      vArgs: ['--version'],
      requiredFor: 'Best-effort LaTeX-to-DOCX export',
      installHint: 'sudo apt install pandoc',
    },
  ]) {
    const det = detectBinary(spec.name);
    const version = det.available ? await readBinaryVersion(spec.name, spec.vArgs) : null;
    checks.push({
      name: spec.name,
      category: spec.category,
      available: det.available,
      path: det.path,
      version,
      requiredFor: spec.requiredFor,
      installHint: spec.installHint,
    });
  }

  const sqliteOk = fs.existsSync(paths.dbFile);
  checks.push({
    name: 'sqlite-store',
    category: 'storage',
    available: sqliteOk,
    path: paths.dbFile,
    version: 'WAL enabled',
    requiredFor: 'Projects, sessions, workflow state, approvals, audit trail',
  });

  let gatewayReachable = false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2_500);
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }
    const res = await fetch(`${baseUrl}/models`, { headers, signal: controller.signal });
    clearTimeout(timer);
    gatewayReachable = res.ok;
  } catch {
    gatewayReachable = false;
  }

  checks.push({
    name: 'omniroute-gateway',
    category: 'gateway',
    available: gatewayReachable,
    path: baseUrl,
    version: apiKey ? 'API key configured in env' : 'No OMNIROUTE_API_KEY in env',
    requiredFor: 'Live AI completions & /v1/models discovery',
    installHint: 'Set OMNIROUTE_BASE_URL and OMNIROUTE_API_KEY, or enable Test Adapter for offline verification',
  });

  return {
    platform: `${process.platform}/${process.arch}`,
    forgeHome: paths.forgeHome,
    workspaceRoot: paths.workspaceRoot,
    gatewayConfigured: Boolean(baseUrl),
    gatewayReachable,
    gatewayBaseUrl: baseUrl,
    useTestAdapter: Boolean(settings.ai.use_test_adapter),
    checks,
    linuxInstallScript: getLinuxDependencyInstallScript(),
  };
}
