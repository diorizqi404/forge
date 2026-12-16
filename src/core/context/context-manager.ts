import fs from 'node:fs';
import path from 'node:path';
import { resolveProjectPath } from '../security/paths.ts';
import type { ForgeStore } from '../storage/forge-store.ts';
import type {
  ContextAssembly,
  ContextLayerEntry,
  ProjectRecord,
  SkillManifest,
} from '../types.ts';
import type { ProjectManager } from '../workspace/project-manager.ts';

export interface ContextAssemblyOptions {
  project: ProjectRecord;
  projectManager: ProjectManager;
  store: ForgeStore;
  sessionId?: string | null;
  activeSkill?: SkillManifest | null;
  secondarySkill?: SkillManifest | null;
  availableSkills?: SkillManifest[];
  workflowInputs?: Record<string, string>;
  artifactPaths?: string[];
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function matchesGlobSuffix(relPath: string, patterns: string[]): boolean {
  for (const p of patterns) {
    const cleaned = p.replace(/\/\*\*$/, '').replace(/\*+$/, '');
    if (cleaned && relPath.startsWith(cleaned)) {
      return true;
    }
  }
  return false;
}

export function assembleContext(options: ContextAssemblyOptions): ContextAssembly {
  const { project, projectManager, store } = options;
  const manifest = projectManager.getManifest(project);
  const layers: ContextLayerEntry[] = [];
  const promptBlocks: string[] = [];

  // Layer 1: Global instructions
  const globalInstructions = [
    'You are working inside FORGE, a local-first, project-isolated engineering workspace.',
    'Respect project isolation: only reference facts and files from the active project.',
    'Do not fabricate tool execution results or claim files were written unless confirmed.',
  ].join(' ');
  layers.push({
    layer: 'global_instructions',
    source: 'forge://global-operating-rules',
    chars: globalInstructions.length,
    estimatedTokens: estimateTokens(globalInstructions),
    included: true,
    reason: 'Mandatory Forge safety & isolation baseline',
    preview: globalInstructions.slice(0, 140),
  });
  promptBlocks.push(`## Layer 1: Global Instructions\n${globalInstructions}`);

  // Layer 2: Package / Skill context (progressive disclosure: catalog metadata + activated skill instructions)
  const layer2Blocks: string[] = [];
  if (options.availableSkills && options.availableSkills.length > 0 && !options.activeSkill) {
    const catalogLines = options.availableSkills.map(
      (s) => `- ${s.packageName}/${s.name}: ${s.description}`,
    );
    const catalogText = `Installed Forge Skills Catalog:\n${catalogLines.join('\n')}`;
    layers.push({
      layer: 'package_context',
      source: 'forge://skills-catalog',
      chars: catalogText.length,
      estimatedTokens: estimateTokens(catalogText),
      included: true,
      reason: `${options.availableSkills.length} skill metadata entries (progressive disclosure)`,
      preview: catalogText.slice(0, 140),
    });
    layer2Blocks.push(catalogText);
  }

  const activated = [options.activeSkill, options.secondarySkill].filter(
    (s): s is SkillManifest => Boolean(s),
  );
  for (const [idx, skill] of activated.entries()) {
    const skillText = [
      `${idx === 0 ? 'Primary Active Skill' : 'Supporting Skill'}: ${skill.packageName}/${skill.name} (v${skill.version})`,
      skill.instructions,
    ].join('\n\n');
    layers.push({
      layer: 'package_context',
      source: `package://${skill.packageName}/skills/${skill.name}/SKILL.md`,
      chars: skillText.length,
      estimatedTokens: estimateTokens(skillText),
      included: true,
      reason: idx === 0 ? 'Active skill contract' : 'Supporting auto-activated skill contract',
      preview: skillText.slice(0, 140),
    });
    layer2Blocks.push(skillText);
  }

  if (layer2Blocks.length > 0) {
    promptBlocks.push(`## Layer 2: Package & Skill Instructions\n${layer2Blocks.join('\n\n')}`);
  }

  // Layer 3: Project context (strictly confined to active project root)
  const includePaths = new Set<string>(manifest.context.include);
  const contextDir = resolveProjectPath(project.rootPath, 'context');
  if (fs.existsSync(contextDir)) {
    for (const entry of fs.readdirSync(contextDir)) {
      if (entry.endsWith('.md') || entry.endsWith('.txt')) {
        includePaths.add(`context/${entry}`);
      }
    }
  }
  const approvedKnowledgeDir = resolveProjectPath(project.rootPath, 'knowledge/approved');
  if (fs.existsSync(approvedKnowledgeDir)) {
    for (const entry of fs.readdirSync(approvedKnowledgeDir)) {
      if (entry.endsWith('.md') || entry.endsWith('.txt')) {
        includePaths.add(`knowledge/approved/${entry}`);
      }
    }
  }
  // Also include approved root knowledge files like knowledge/approved-idea.md
  const rootKnowledgeDir = resolveProjectPath(project.rootPath, 'knowledge');
  if (fs.existsSync(rootKnowledgeDir)) {
    for (const entry of fs.readdirSync(rootKnowledgeDir)) {
      const full = path.join(rootKnowledgeDir, entry);
      if (fs.statSync(full).isFile() && (entry.endsWith('.md') || entry.endsWith('.txt'))) {
        includePaths.add(`knowledge/${entry}`);
      }
    }
  }

  const projectContextBlocks: string[] = [];
  for (const rel of includePaths) {
    if (matchesGlobSuffix(rel, manifest.context.exclude)) {
      layers.push({
        layer: 'project_context',
        source: rel,
        chars: 0,
        estimatedTokens: 0,
        included: false,
        reason: 'Excluded by forge.yaml context.exclude',
        preview: '',
      });
      continue;
    }
    try {
      const abs = resolveProjectPath(project.rootPath, rel);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        continue;
      }
      const content = fs.readFileSync(abs, 'utf8');
      const truncated = content.length > 16_000 ? `${content.slice(0, 16_000)}\n...[truncated]` : content;
      layers.push({
        layer: 'project_context',
        source: rel,
        chars: truncated.length,
        estimatedTokens: estimateTokens(truncated),
        included: true,
        reason: 'Scoped project context/knowledge file',
        preview: truncated.slice(0, 140),
      });
      projectContextBlocks.push(`### File: ${rel}\n${truncated}`);
    } catch {
      // Blocked or invalid path omitted
    }
  }
  if (projectContextBlocks.length > 0) {
    promptBlocks.push(
      `## Layer 3: Project Context (${project.slug})\n${projectContextBlocks.join('\n\n')}`,
    );
  }

  // Layer 4: Session context (strictly active project's session)
  if (options.sessionId) {
    const msgs = store.listMessages(options.sessionId, project.id, 12);
    if (msgs.length > 0) {
      const sessionText = msgs.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n');
      layers.push({
        layer: 'session_context',
        source: `session://${options.sessionId}`,
        chars: sessionText.length,
        estimatedTokens: estimateTokens(sessionText),
        included: true,
        reason: `${msgs.length} recent messages in project session`,
        preview: sessionText.slice(0, 140),
      });
    }
  }

  // Layer 5: Workflow step inputs
  if (options.workflowInputs && Object.keys(options.workflowInputs).length > 0) {
    const wfBlocks: string[] = [];
    for (const [k, v] of Object.entries(options.workflowInputs)) {
      const clipped = v.length > 12_000 ? `${v.slice(0, 12_000)}\n...[truncated]` : v;
      layers.push({
        layer: 'workflow_context',
        source: `workflow_input://${k}`,
        chars: clipped.length,
        estimatedTokens: estimateTokens(clipped),
        included: true,
        reason: `Explicit workflow step input "${k}"`,
        preview: clipped.slice(0, 140),
      });
      wfBlocks.push(`### Input: ${k}\n${clipped}`);
    }
    promptBlocks.push(`## Layer 5: Workflow Step Inputs\n${wfBlocks.join('\n\n')}`);
  }

  // Layer 6: Explicit artifact context for revision
  if (options.artifactPaths && options.artifactPaths.length > 0) {
    const artBlocks: string[] = [];
    for (const rel of options.artifactPaths) {
      try {
        const abs = resolveProjectPath(project.rootPath, rel);
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          continue;
        }
        const content = fs.readFileSync(abs, 'utf8');
        layers.push({
          layer: 'artifact_context',
          source: rel,
          chars: content.length,
          estimatedTokens: estimateTokens(content),
          included: true,
          reason: 'Explicit artifact selected for inspection/revision',
          preview: content.slice(0, 140),
        });
        artBlocks.push(`### Artifact: ${rel}\n${content}`);
      } catch {
        // Ignore out-of-scope paths
      }
    }
    if (artBlocks.length > 0) {
      promptBlocks.push(`## Layer 6: Artifact Context\n${artBlocks.join('\n\n')}`);
    }
  }

  const totalChars = layers.filter((l) => l.included).reduce((sum, l) => sum + l.chars, 0);
  const totalEstimatedTokens = layers
    .filter((l) => l.included)
    .reduce((sum, l) => sum + l.estimatedTokens, 0);

  return {
    projectId: project.id,
    projectSlug: project.slug,
    layers,
    totalChars,
    totalEstimatedTokens,
    compiledSystemPrompt: promptBlocks.join('\n\n'),
  };
}
