import fs from 'node:fs';
import path from 'node:path';
import { extractText, inspectPages } from 'unpdf';
import { resolveProjectPath, toProjectRelativePath } from '../security/paths.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { ProjectRecord } from '../types.ts';
import type { ProjectManager } from '../workspace/project-manager.ts';

export interface IngestionResult {
  originalRelativePath: string;
  extractedRelativePath: string;
  totalPages: number | null;
  warnings: string[];
  extractedChars: number;
}

function sanitizeFilename(filename: string): string {
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '-');
  return base || `document-${Date.now()}.txt`;
}

export async function ingestDocument(input: {
  project: ProjectRecord;
  projectManager: ProjectManager;
  store: ForgeStore;
  sourceFilePath?: string;
  filename?: string;
  contentBuffer?: Buffer;
}): Promise<IngestionResult> {
  const { project, projectManager, store } = input;
  let buffer: Buffer;
  let originalName: string;

  if (input.sourceFilePath) {
    const absSource = path.resolve(input.sourceFilePath);
    if (!fs.existsSync(absSource)) {
      throw new Error(`Input file not found: ${absSource}`);
    }
    buffer = fs.readFileSync(absSource);
    originalName = sanitizeFilename(input.filename ?? path.basename(absSource));
  } else if (input.contentBuffer && input.filename) {
    buffer = input.contentBuffer;
    originalName = sanitizeFilename(input.filename);
  } else {
    throw new Error('Either sourceFilePath or contentBuffer + filename must be provided.');
  }

  const ext = path.extname(originalName).toLowerCase();
  const baseStem = path.basename(originalName, ext);
  const inputTarget = resolveProjectPath(project.rootPath, `input/${originalName}`);
  fs.mkdirSync(path.dirname(inputTarget), { recursive: true });
  fs.writeFileSync(inputTarget, buffer);

  const warnings: string[] = [];
  let totalPages: number | null = null;
  let bodyText = '';

  if (ext === '.pdf') {
    const bytes = new Uint8Array(buffer);
    const extracted = await extractText(bytes, { mergePages: false });
    totalPages = extracted.totalPages;
    const pagesText = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text)];

    try {
      const inspection = await inspectPages(bytes);
      inspection.pages.forEach((p, idx) => {
        if (p.textLength < 25 && p.imageCoverage > 0.5) {
          warnings.push(
            `Page ${idx + 1} has low extractable text (${p.textLength} chars) and high image coverage (${Math.round(p.imageCoverage * 100)}%); tables or scanned figures may need manual verification.`,
          );
        }
      });
    } catch {
      // Non-fatal if page inspection unavailable
    }

    bodyText = pagesText
      .map((pageContent, idx) => `## [Page ${idx + 1}]\n\n${pageContent.trim()}`)
      .join('\n\n');

    if (bodyText.trim().length < 20) {
      warnings.push('PDF produced minimal extracted text. Verify if the file is a scanned image PDF.');
    }
  } else if (['.md', '.txt', '.tex', '.yaml', '.yml', '.json', '.csv'].includes(ext)) {
    bodyText = buffer.toString('utf8');
  } else {
    warnings.push(`Unsupported binary format "${ext}"; stored raw file in input/ without full text extraction.`);
    bodyText = `[Binary file stored at input/${originalName}, size=${buffer.byteLength} bytes]`;
  }

  const extractedRel = `context/${baseStem}.md`;
  const extractedAbs = resolveProjectPath(project.rootPath, extractedRel);
  fs.mkdirSync(path.dirname(extractedAbs), { recursive: true });

  const provenanceDoc = [
    '---',
    `source_file: input/${originalName}`,
    `ingested_at: ${new Date().toISOString()}`,
    `total_pages: ${totalPages ?? 'n/a'}`,
    `warnings: ${warnings.length}`,
    '---',
    '',
    `# Extracted Context: ${originalName}`,
    '',
    ...(warnings.length > 0
      ? ['## Extraction Warnings', ...warnings.map((w) => `- ${w}`), '']
      : []),
    bodyText,
  ].join('\n');

  fs.writeFileSync(extractedAbs, provenanceDoc, 'utf8');

  // Update forge.yaml context.include cleanly
  const manifest = projectManager.getManifest(project);
  if (!manifest.context.include.includes(extractedRel)) {
    manifest.context.include.push(extractedRel);
    projectManager.saveManifest(project, manifest);
  }

  const originalRel = toProjectRelativePath(project.rootPath, inputTarget);
  store.recordArtifact({
    projectId: project.id,
    relativePath: extractedRel,
    status: 'promoted',
    content: provenanceDoc,
    mimeType: 'text/markdown',
  });

  store.recordAuditEvent({
    projectId: project.id,
    eventType: 'context.ingested',
    actor: 'user',
    summary: `Ingested "${originalRel}" -> "${extractedRel}"`,
    metadata: { originalRel, extractedRel, totalPages, warningCount: warnings.length },
  });

  return {
    originalRelativePath: originalRel,
    extractedRelativePath: extractedRel,
    totalPages,
    warnings,
    extractedChars: provenanceDoc.length,
  };
}
