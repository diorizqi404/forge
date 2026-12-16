import fs from 'node:fs';
import path from 'node:path';
import type { RulebookAnalysisOutput } from '../schemas.ts';
import { resolveProjectPath } from '../security/paths.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type { ProjectRecord } from '../types.ts';

export interface ModularLatexBundle {
  mainTex: string;
  preambleTex: string;
  metadataTex: string;
  referencesBib: string;
  chapters: Array<{ relativePath: string; title: string; content: string }>;
}

function escapeLatexText(text: string): string {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([%$#&_])/g, '\\$1')
    .replace(/\^/g, '\\textasciicircum{}')
    .replace(/~/g, '\\textasciitilde{}');
}

function markdownToBasicLatex(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        out.push('\\end{itemize}');
        inList = false;
      }
      out.push('');
      continue;
    }
    if (line.startsWith('### ')) {
      if (inList) {
        out.push('\\end{itemize}');
        inList = false;
      }
      out.push(`\\subsubsection*{${escapeLatexText(line.slice(4))}}`);
      continue;
    }
    if (line.startsWith('## ')) {
      if (inList) {
        out.push('\\end{itemize}');
        inList = false;
      }
      out.push(`\\subsection{${escapeLatexText(line.slice(3))}}`);
      continue;
    }
    if (line.startsWith('# ')) {
      if (inList) {
        out.push('\\end{itemize}');
        inList = false;
      }
      continue;
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!inList) {
        out.push('\\begin{itemize}');
        inList = true;
      }
      const itemText = escapeLatexText(line.slice(2).replace(/\*\*(.*?)\*\*/g, '$1'));
      out.push(`  \\item ${itemText}`);
      continue;
    }
    if (line.startsWith('|')) {
      continue;
    }
    if (inList) {
      out.push('\\end{itemize}');
      inList = false;
    }
    const clean = escapeLatexText(line.replace(/\*\*(.*?)\*\*/g, '$1'));
    out.push(clean);
  }
  if (inList) {
    out.push('\\end{itemize}');
  }
  return out.join('\n');
}

export function generateModularLatexProposal(input: {
  project: ProjectRecord;
  rulebookAnalysis: RulebookAnalysisOutput;
  approvedIdeaMarkdown: string;
  researchMarkdown: string;
  architectureMarkdown: string;
  businessImpactMarkdown: string;
  store?: ForgeStore;
  runId?: string;
  stepId?: string;
}): ModularLatexBundle {
  const { project, rulebookAnalysis } = input;

  const preambleTex = [
    '\\usepackage{fontspec}',
    '\\usepackage[indonesian,english]{babel}',
    '\\usepackage{geometry}',
    '\\geometry{a4paper, margin=2.5cm}',
    '\\usepackage{graphicx}',
    '\\usepackage{booktabs}',
    '\\usepackage{hyperref}',
    '\\usepackage{xcolor}',
    '\\usepackage{cite}',
    '',
    '\\hypersetup{',
    '  colorlinks=true,',
    '  linkcolor=blue!60!black,',
    '  citecolor=teal!60!black,',
    '  urlcolor=blue!70!black',
    '}',
  ].join('\n');

  const metadataTex = [
    `\\title{\\textbf{${escapeLatexText(project.name)}} \\\\ \\large ${escapeLatexText(rulebookAnalysis.competition_name)}}`,
    `\\author{${escapeLatexText(project.slug)} Engineering Team}`,
    `\\date{${new Date().toISOString().slice(0, 10)}}`,
  ].join('\n');

  const referencesBib = [
    '@techreport{forge_project_brief2026,',
    `  title = {${rulebookAnalysis.competition_name} Project Brief and Scope},`,
    `  author = {${project.slug} Team},`,
    '  year = {2026},',
    '  institution = {Local-First Engineering Workspace}',
    '}',
    '',
    '@misc{local_first_software2019,',
    '  title = {Local-First Software: You Own Your Data, in spite of the Cloud},',
    '  author = {Kleppmann, Martin and Wiggins, Adam and van Hardenberg, Peter and McGranaghan, Mark},',
    '  year = {2019},',
    '  note = {Ink \\& Switch Research Essay}',
    '}',
  ].join('\n');

  const chapters: ModularLatexBundle['chapters'] = [];
  const includeLines: string[] = [];

  const sections = rulebookAnalysis.required_sections;
  sections.forEach((sec, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const relPath = `artifacts/proposal/proposal/chapters/${num}-${sec.slug}.tex`;
    includeLines.push(`\\input{chapters/${num}-${sec.slug}}`);

    let bodyLatex = '';
    const slugLower = sec.slug.toLowerCase();
    if (slugLower.includes('summary') || slugLower.includes('ringkasan') || idx === 0) {
      bodyLatex = [
        markdownToBasicLatex(input.approvedIdeaMarkdown),
        '',
        'Pendekatan ini dirancang agar selaras dengan tema kompetisi \\textit{' +
          escapeLatexText(rulebookAnalysis.theme) +
          '} serta memenuhi standar ketahanan operasional \\cite{local_first_software2019}.',
      ].join('\n');
    } else if (slugLower.includes('background') || slugLower.includes('problem') || slugLower.includes('latar')) {
      bodyLatex = [
        markdownToBasicLatex(input.researchMarkdown),
        '',
        'Data baseline dirujuk dari dokumen brief resmi proyek \\cite{forge_project_brief2026}.',
      ].join('\n');
    } else if (slugLower.includes('arch') || slugLower.includes('tech') || slugLower.includes('arsitektur')) {
      bodyLatex = [
        markdownToBasicLatex(input.architectureMarkdown),
        '',
        '\\begin{table}[htbp]',
        '  \\centering',
        '  \\caption{Ringkasan Lapisan Arsitektur dan Batasan Keamanan}',
        '  \\label{tab:arch-layers}',
        '  \\begin{tabular}{lll}',
        '    \\toprule',
        '    Lapisan & Komponen Utama & Kontrol Keamanan \\\\',
        '    \\midrule',
        '    Persistence & SQLite WAL & Parameterized queries \\\\',
        '    Workspace & Local Filesystem & Path confinement \\\\',
        '    Execution & Approval Gates & Human-in-the-loop \\\\',
        '    \\bottomrule',
        '  \\end{tabular}',
        '\\end{table}',
      ].join('\n');
    } else if (slugLower.includes('impact') || slugLower.includes('business') || slugLower.includes('dampak')) {
      bodyLatex = markdownToBasicLatex(input.businessImpactMarkdown);
    } else {
      bodyLatex = [
        escapeLatexText(sec.purpose),
        '',
        markdownToBasicLatex(input.approvedIdeaMarkdown),
      ].join('\n');
    }

    const chapterContent = [
      `\\section{${escapeLatexText(sec.title)}}`,
      `\\label{sec:${sec.slug}}`,
      '',
      bodyLatex,
      '',
    ].join('\n');

    chapters.push({
      relativePath: relPath,
      title: sec.title,
      content: chapterContent,
    });
  });

  const mainTex = [
    '\\documentclass[12pt,a4paper]{article}',
    '\\input{preamble}',
    '\\input{metadata}',
    '',
    '\\begin{document}',
    '',
    '\\maketitle',
    '\\thispagestyle{empty}',
    '\\newpage',
    '',
    '\\tableofcontents',
    '\\newpage',
    '',
    ...includeLines,
    '',
    '\\bibliographystyle{IEEEtran}',
    '\\bibliography{references}',
    '',
    '\\end{document}',
    '',
  ].join('\n');

  // Persist modular LaTeX files into canonical proposal directory (or staging when gated)
  const filesToWrite: Array<{ rel: string; content: string; mime: string }> = [
    { rel: 'artifacts/proposal/proposal/main.tex', content: mainTex, mime: 'text/x-tex' },
    { rel: 'artifacts/proposal/proposal/preamble.tex', content: preambleTex, mime: 'text/x-tex' },
    { rel: 'artifacts/proposal/proposal/metadata.tex', content: metadataTex, mime: 'text/x-tex' },
    { rel: 'artifacts/proposal/proposal/references.bib', content: referencesBib, mime: 'text/plain' },
    ...chapters.map((c) => ({ rel: c.relativePath, content: c.content, mime: 'text/x-tex' })),
  ];

  for (const f of filesToWrite) {
    const abs = resolveProjectPath(project.rootPath, f.rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content, 'utf8');
    input.store?.recordArtifact({
      projectId: project.id,
      runId: input.runId,
      stepId: input.stepId,
      relativePath: f.rel,
      status: 'promoted',
      content: f.content,
      mimeType: f.mime,
    });
  }

  return {
    mainTex,
    preambleTex,
    metadataTex,
    referencesBib,
    chapters,
  };
}
