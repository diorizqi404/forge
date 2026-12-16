export type WorkflowRunStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type WorkflowStepStatus =
  | 'pending'
  | 'ready'
  | 'running'
  | 'awaiting_approval'
  | 'succeeded'
  | 'failed'
  | 'retrying'
  | 'cancelled';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'edited';

export type PermissionMode = 'allow' | 'approval' | 'deny';

export interface ProjectRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  rootPath: string;
  activePackages: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ForgeYamlManifest {
  schema_version: number;
  project: {
    id: string;
    name: string;
    description: string;
    created_at: string;
  };
  packages: string[];
  models: {
    default: string | null;
    overrides: Record<string, string>;
  };
  context: {
    include: string[];
    exclude: string[];
  };
  permissions: {
    file_write: PermissionMode;
    shell_execute: PermissionMode;
    external_network: PermissionMode;
  };
}

export interface GlobalSettings {
  ai: {
    provider: 'omniroute';
    base_url: string;
    api_key_env: string;
    default_model: string | null;
    use_test_adapter?: boolean;
  };
  workspace: {
    root: string;
  };
  interface: {
    theme: 'dark' | 'auto';
    stream: boolean;
  };
  execution: {
    default_file_write: PermissionMode;
    default_shell_execute: PermissionMode;
    default_external_side_effect: PermissionMode;
  };
}

export interface SessionRecord {
  id: string;
  projectId: string;
  title: string;
  modelId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  sessionId: string;
  projectId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning?: string | null;
  modelId: string | null;
  createdAt: string;
}

export interface SkillInputDef {
  name: string;
  type: 'markdown' | 'json' | 'latex' | 'text' | 'file';
  required: boolean;
  description?: string;
}

export interface SkillOutputDef {
  name: string;
  type: 'markdown' | 'json' | 'latex' | 'text';
  path: string;
  description?: string;
}

export interface SkillManifest {
  name: string;
  packageName: string;
  version: string;
  description: string;
  instructions: string;
  triggers?: string[];
  attribution?: string;
  inputs: SkillInputDef[];
  outputs: SkillOutputDef[];
  model: {
    capability_hints: string[];
    user_selectable: boolean;
    recommended_reasoning_effort?: 'low' | 'medium' | 'high';
  };
  tools: string[];
  permissions: {
    file_write: PermissionMode;
    shell_execute: PermissionMode;
    external_network?: PermissionMode;
  };
  approval: {
    before_execution: boolean;
    before_persisting_output: boolean;
  };
}

export interface PackageManifest {
  name: string;
  version: string;
  description: string;
  skills: string[];
  workflows: string[];
  templates?: string[];
}

export interface WorkflowStepDef {
  id: string;
  name: string;
  type: 'skill' | 'approval_gate' | 'tool';
  skill?: string;
  tool?: string;
  depends_on: string[];
  inputs: Record<string, string>;
  outputs: string[];
  approval_required?: boolean;
  condition?: string;
}

export interface WorkflowDefinition {
  name: string;
  version: string;
  packageName: string;
  description: string;
  steps: WorkflowStepDef[];
}

export interface WorkflowRunRecord {
  id: string;
  projectId: string;
  packageName: string;
  workflowName: string;
  workflowVersion: string;
  status: WorkflowRunStatus;
  selectedModel: string | null;
  inputSnapshotJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepRecord {
  id: string;
  runId: string;
  projectId: string;
  stepId: string;
  name: string;
  stepType: 'skill' | 'approval_gate' | 'tool';
  skillName: string | null;
  skillVersion: string | null;
  status: WorkflowStepStatus;
  attemptCount: number;
  modelId: string | null;
  outputSummary: string | null;
  outputArtifactsJson: string;
  errorMessage: string | null;
  errorCategory: 'model_failure' | 'tool_failure' | 'validation_failure' | 'user_rejection' | null;
  createdAt: string;
  updatedAt: string;
}

export interface StepAttemptRecord {
  id: string;
  workflowStepRowId: string;
  runId: string;
  projectId: string;
  stepId: string;
  attemptNumber: number;
  status: WorkflowStepStatus;
  modelId: string | null;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  outputSummary: string | null;
}

export interface ArtifactRecord {
  id: string;
  projectId: string;
  runId: string | null;
  stepId: string | null;
  relativePath: string;
  stagingPath: string | null;
  status: 'staged' | 'promoted' | 'superseded' | 'rejected';
  contentHash: string;
  mimeType: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRecord {
  id: string;
  projectId: string;
  runId: string | null;
  stepId: string | null;
  actionType:
    | 'artifact_promote'
    | 'knowledge_promote'
    | 'shell_execute'
    | 'workflow_gate'
    | 'file_overwrite'
    | 'network_search';
  description: string;
  reason: string;
  targetPath: string;
  stagingPath: string | null;
  diffPreview: string;
  status: ApprovalStatus;
  decisionRationale: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface AuditEventRecord {
  id: string;
  projectId: string | null;
  eventType: string;
  actor: string;
  summary: string;
  metadataJson: string;
  createdAt: string;
}

export interface ModelInfo {
  id: string;
  object?: string;
  owned_by?: string;
  capabilities?: {
    streaming?: boolean;
    reasoning?: boolean;
    tool_calling?: boolean;
    structured_output?: boolean;
    vision?: boolean;
  };
}

export interface ChatMessageInput {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessageInput[];
  temperature?: number;
  max_tokens?: number;
  reasoning_effort?: 'low' | 'medium' | 'high';
  signal?: AbortSignal;
}

export interface CompletionResponse {
  id: string;
  model: string;
  content: string;
  reasoning?: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export type CompletionEvent =
  | { type: 'delta'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'done'; response: CompletionResponse }
  | { type: 'error'; error: string };

export interface AIProvider {
  readonly name: string;
  listModels(): Promise<ModelInfo[]>;
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  stream(request: CompletionRequest): AsyncIterable<CompletionEvent>;
}

export interface ContextLayerEntry {
  layer:
    | 'global_instructions'
    | 'package_context'
    | 'project_context'
    | 'session_context'
    | 'workflow_context'
    | 'artifact_context';
  source: string;
  chars: number;
  estimatedTokens: number;
  included: boolean;
  reason?: string;
  preview: string;
}

export interface ContextAssembly {
  projectId: string;
  projectSlug: string;
  layers: ContextLayerEntry[];
  totalChars: number;
  totalEstimatedTokens: number;
  compiledSystemPrompt: string;
}

export interface DoctorCheckItem {
  name: string;
  category: 'runtime' | 'tex' | 'export' | 'gateway' | 'storage';
  available: boolean;
  version: string | null;
  path: string | null;
  requiredFor: string;
  installHint?: string;
}

export interface DoctorReport {
  platform: string;
  forgeHome: string;
  workspaceRoot: string;
  gatewayConfigured: boolean;
  gatewayReachable: boolean;
  gatewayBaseUrl: string;
  useTestAdapter: boolean;
  checks: DoctorCheckItem[];
  linuxInstallScript: string;
}

export interface QualityCheckResult {
  passed: boolean;
  checks: Array<{
    name: string;
    passed: boolean;
    details: string;
  }>;
}
