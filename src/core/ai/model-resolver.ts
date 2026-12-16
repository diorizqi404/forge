import type { ForgeStore } from '../storage/forge-store.ts';
import type { ForgeYamlManifest, GlobalSettings, ProjectRecord } from '../types.ts';

export class ModelSelectionRequiredError extends Error {
  public readonly availableModels: string[];

  constructor(message: string, availableModels: string[] = []) {
    super(message);
    this.name = 'ModelSelectionRequiredError';
    this.availableModels = availableModels;
  }
}

export interface ModelResolutionInput {
  explicitModel?: string | null;
  sessionModel?: string | null;
  stepKey?: string | null;
  projectManifest?: ForgeYamlManifest | null;
  globalSettings: GlobalSettings;
  availableModels?: string[];
}

export interface ModelResolutionResult {
  modelId: string;
  sourcePrecedence:
    | 'explicit_command_or_session'
    | 'step_or_skill_override'
    | 'project_default'
    | 'global_default';
}

export function resolveModelSelection(input: ModelResolutionInput): ModelResolutionResult {
  const explicit = input.explicitModel?.trim() || input.sessionModel?.trim();
  if (explicit) {
    return { modelId: explicit, sourcePrecedence: 'explicit_command_or_session' };
  }

  if (input.stepKey && input.projectManifest?.models?.overrides) {
    const override = input.projectManifest.models.overrides[input.stepKey]?.trim();
    if (override) {
      return { modelId: override, sourcePrecedence: 'step_or_skill_override' };
    }
  }

  const projectDefault = input.projectManifest?.models?.default?.trim();
  if (projectDefault) {
    return { modelId: projectDefault, sourcePrecedence: 'project_default' };
  }

  const envDefault = process.env.FORGE_DEFAULT_MODEL?.trim();
  const globalDefault = input.globalSettings.ai.default_model?.trim() || envDefault;
  if (globalDefault) {
    return { modelId: globalDefault, sourcePrecedence: 'global_default' };
  }

  throw new ModelSelectionRequiredError(
    'No model is selected. Choose a model explicitly with `/model <model-id>` or `forge model <model-id>`.',
    input.availableModels ?? [],
  );
}

export function persistModelSelection(
  store: ForgeStore,
  project: ProjectRecord,
  scope: string,
  resolved: ModelResolutionResult,
): void {
  store.recordModelSelection({
    projectId: project.id,
    scope,
    modelId: resolved.modelId,
    sourcePrecedence: resolved.sourcePrecedence,
  });
}
