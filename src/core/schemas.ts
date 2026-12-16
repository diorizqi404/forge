import { z } from 'zod';

export const PermissionModeSchema = z.enum(['allow', 'approval', 'deny']);

export const ForgeYamlManifestSchema = z.object({
  schema_version: z.number().int().min(1),
  project: z.object({
    id: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-_]*$/i),
    name: z.string().min(1).max(120),
    description: z.string().max(1000).default(''),
    created_at: z.string().min(1),
  }),
  packages: z.array(z.string().min(1)).default(['engineering', 'proposal']),
  models: z
    .object({
      default: z.string().nullable().default(null),
      overrides: z.record(z.string(), z.string()).default({}),
    })
    .default({ default: null, overrides: {} }),
  context: z
    .object({
      include: z.array(z.string()).default([]),
      exclude: z.array(z.string()).default(['source/node_modules/**', 'artifacts/exports/**']),
    })
    .default({ include: [], exclude: ['source/node_modules/**', 'artifacts/exports/**'] }),
  permissions: z
    .object({
      file_write: PermissionModeSchema.default('approval'),
      shell_execute: PermissionModeSchema.default('approval'),
      external_network: PermissionModeSchema.default('approval'),
    })
    .default({
      file_write: 'approval',
      shell_execute: 'approval',
      external_network: 'approval',
    }),
});

export const GlobalSettingsSchema = z.object({
  ai: z.object({
    provider: z.literal('omniroute').default('omniroute'),
    base_url: z.string().default('${OMNIROUTE_BASE_URL}'),
    api_key_env: z.string().default('OMNIROUTE_API_KEY'),
    default_model: z.string().nullable().default(null),
    use_test_adapter: z.boolean().optional().default(false),
  }),
  workspace: z.object({
    root: z.string().default('~/forge-workspaces'),
  }),
  interface: z.object({
    theme: z.enum(['dark', 'auto']).default('dark'),
    stream: z.boolean().default(true),
  }),
  execution: z.object({
    default_file_write: PermissionModeSchema.default('approval'),
    default_shell_execute: PermissionModeSchema.default('approval'),
    default_external_side_effect: PermissionModeSchema.default('approval'),
  }),
});

export const SkillInputDefSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['markdown', 'json', 'latex', 'text', 'file']),
  required: z.boolean().default(true),
  description: z.string().optional(),
});

export const SkillOutputDefSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['markdown', 'json', 'latex', 'text']),
  path: z.string().min(1),
  description: z.string().optional(),
});

export const SkillSchemaFileSchema = z
  .object({
    name: z.string().min(1).regex(/^[a-z0-9-]+$/),
    version: z.string().min(1),
    description: z.string().min(1),
    triggers: z.array(z.string().min(1)).default([]),
    attribution: z.string().optional(),
    inputs: z.array(SkillInputDefSchema).default([]),
    outputs: z.array(SkillOutputDefSchema).min(1),
    model: z
      .object({
        capability_hints: z.array(z.string()).default([]),
        user_selectable: z.boolean().default(true),
        recommended_reasoning_effort: z.enum(['low', 'medium', 'high']).optional(),
      })
      .default({ capability_hints: [], user_selectable: true }),
    tools: z.array(z.string()).default(['project_file_read']),
    permissions: z
      .object({
        file_write: PermissionModeSchema.default('approval'),
        shell_execute: PermissionModeSchema.default('deny'),
        external_network: PermissionModeSchema.default('deny'),
      })
      .default({ file_write: 'approval', shell_execute: 'deny', external_network: 'deny' }),
    approval: z
      .object({
        before_execution: z.boolean().default(false),
        before_persisting_output: z.boolean().default(true),
      })
      .default({ before_execution: false, before_persisting_output: true }),
  })
  .strict();

export const PackageManifestSchema = z
  .object({
    name: z.string().min(1).regex(/^[a-z0-9-]+$/),
    version: z.string().min(1),
    description: z.string().min(1),
    skills: z.array(z.string().min(1)).min(1),
    workflows: z.array(z.string().min(1)).default([]),
    templates: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const WorkflowStepDefSchema = z
  .object({
    id: z.string().min(1).regex(/^[a-z0-9_-]+$/),
    name: z.string().min(1),
    type: z.enum(['skill', 'approval_gate', 'tool']),
    skill: z.string().optional(),
    tool: z.string().optional(),
    depends_on: z.array(z.string()).default([]),
    inputs: z.record(z.string(), z.string()).default({}),
    outputs: z.array(z.string()).default([]),
    approval_required: z.boolean().optional(),
    condition: z.string().optional(),
  })
  .strict();

export const WorkflowDefinitionSchema = z
  .object({
    name: z.string().min(1),
    version: z.string().min(1),
    description: z.string().min(1),
    steps: z.array(WorkflowStepDefSchema).min(1),
  })
  .strict();

export const RulebookAnalysisOutputSchema = z.object({
  competition_name: z.string().min(1),
  theme: z.string().min(1),
  eligibility: z.array(z.string()).default([]),
  rubric: z.array(
    z.object({
      criterion: z.string().min(1),
      weight_percent: z.number().min(0).max(100),
      notes: z.string().default(''),
    }),
  ),
  required_sections: z.array(
    z.object({
      slug: z.string().min(1).regex(/^[a-z0-9-]+$/),
      title: z.string().min(1),
      purpose: z.string().min(1),
    }),
  ),
  formatting_constraints: z.object({
    language: z.string().default('id'),
    max_pages: z.number().int().positive().nullable().default(null),
    font: z.string().default('Times New Roman / Latin Modern'),
    submission_format: z.string().default('PDF'),
    deadline: z.string().nullable().default(null),
  }),
});

export type RulebookAnalysisOutput = z.infer<typeof RulebookAnalysisOutputSchema>;
