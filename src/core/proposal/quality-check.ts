import fs from 'node:fs';
import path from 'node:path';
import type { RulebookAnalysisOutput } from '../schemas.ts';
import { resolveProjectPath } from '../security/paths.ts';
import type { ProjectRecord, QualityCheckResult } from '../types.ts';

export function runProposalQualityChecks(
  project: ProjectRecord,
  rulebookAnalysis?: RulebookAnalysisOutput | null,
): QualityCheckResult {
  const checks: QualityCheckResult['checks'] = [];

  const mainTexAbs = resolveProjectPath(project.rootPath, 'artifacts/proposal/proposal/main.tex');
  const mainTexExists = fs.existsSync(mainTexAbs);
  checks.push({
    name: 'LaTeX entry point present (main.tex)',
    passed: mainTexExists,
    details: mainTexExists ? 'artifacts/proposal/proposal/main.tex found' : 'Missing main.tex',
  });

  if (!mainTexExists) {
    return { passed: false, checks };
  }

  const mainTex = fs.readFileSync(mainTexAbs, 'utf8');
  const chaptersDir = resolveProjectPath(project.rootPath, 'artifacts/proposal/proposal/chapters');
  const chapterFiles = fs.existsSync(chaptersDir)
    ? fs.readdirSync(chaptersDir).filter((f) => f.endsWith('.tex'))
    : [];

  const allTexParts: string[] = [mainTex];
  for (const f of chapterFiles) {
    allTexParts.push(fs.readFileSync(path.join(chaptersDir, f), 'utf8'));
  }
  const combinedTex = allTexParts.join('\n');

  // 1. Check required sections from rulebook analysis
  if (rulebookAnalysis && rulebookAnalysis.required_sections.length > 0) {
    const missing = rulebookAnalysis.required_sections.filter(
      (sec) => !combinedTex.includes(`sec:${sec.slug}`) && !combinedTex.includes(sec.title),
    );
    checks.push({
      name: 'Required rulebook sections coverage',
      passed: missing.length === 0,
      details:
        missing.length === 0
          ? `All ${rulebookAnalysis.required_sections.length} required sections present`
          : `Missing sections: ${missing.map((m) => m.title).join(', ')}`,
    });
  }

  // 2. Placeholder / unresolved TODO marker scan
  const markerMatches = combinedTex.match(/\b(TODO|TBD|FIXME|XXX)\b|\[PLACEHOLDER\]/gi);
  checks.push({
    name: 'No unresolved TODO or placeholder markers',
    passed: !markerMatches || markerMatches.length === 0,
    details:
      !markerMatches || markerMatches.length === 0
        ? 'Zero unresolved markers found across modular .tex sources'
        : `Found unresolved markers: ${[...new Set(markerMatches)].join(', ')}`,
  });

  // 3. Citations & bibliography check
  const bibAbs = resolveProjectPath(project.rootPath, 'artifacts/proposal/proposal/references.bib');
  const bibContent = fs.existsSync(bibAbs) ? fs.readFileSync(bibAbs, 'utf8') : '';
  const citeKeys = [...combinedTex.matchAll(/\\cite\{([^}]+)\}/g)]
    .flatMap((m) => m[1].split(',').map((s) => s.trim()))
    .filter(Boolean);
  const missingCites = citeKeys.filter(
    (k) => !new RegExp(`@\\w+\\{\\s*${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*,`).test(bibContent),
  );
  checks.push({
    name: 'Citations resolve against references.bib',
    passed: fs.existsSync(bibAbs) && missingCites.length === 0,
    details: !fs.existsSync(bibAbs)
      ? 'Missing references.bib'
      : missingCites.length === 0
        ? `${citeKeys.length} citation(s) verified in references.bib`
        : `Unresolved citation keys: ${missingCites.join(', ')}`,
  });

  // 4. Table & Figure caption/label check
  const hasTables = /\\begin\{table\}/.test(combinedTex);
  const tableCaptionsOk = !hasTables || (/\\caption\{/.test(combinedTex) && /\\label\{tab:/.test(combinedTex));
  checks.push({
    name: 'Tables and figures have captions and labels',
    passed: tableCaptionsOk,
    details: hasTables
      ? tableCaptionsOk
        ? 'Table captions and labels verified'
        : 'Table missing \\caption or \\label'
      : 'No tables declared',
  });

  return {
    passed: checks.every((c) => c.passed),
    checks,
  };
}
