import type {
  ApprovalRecord,
  ArtifactRecord,
  AuditEventRecord,
  ContextAssembly,
  DoctorReport,
  ForgeYamlManifest,
  MessageRecord,
  ModelInfo,
  PackageManifest,
  ProjectRecord,
  QualityCheckResult,
  SessionRecord,
  SkillManifest,
  StepAttemptRecord,
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowStepRecord,
} from '../core/types.ts';

export type ActiveTab = 'terminal' | 'workflows' | 'artifacts' | 'settings';

export interface BootstrapResponse {
  projects: ProjectRecord[];
  settings: {
    provider: string;
    baseUrl: string;
    hasApiKey: boolean;
    defaultModel: string | null;
    useTestAdapter: boolean;
    workspaceRoot: string;
  };
  discovery: {
    provider: string;
    baseUrl: string;
    models: ModelInfo[];
    warning?: string;
  };
  packages: Array<{
    manifest: PackageManifest;
    skills: SkillManifest[];
    workflows: WorkflowDefinition[];
  }>;
}

export interface ProjectDetailResponse {
  project: ProjectRecord;
  manifest: ForgeYamlManifest;
  sessions: SessionRecord[];
  activeSession: SessionRecord;
  messages: MessageRecord[];
  workflowState: {
    run: WorkflowRunRecord;
    steps: WorkflowStepRecord[];
    pendingApprovals: ApprovalRecord[];
  } | null;
  pendingApprovals: ApprovalRecord[];
  artifacts: ArtifactRecord[];
  auditEvents: AuditEventRecord[];
  files: Array<{ relativePath: string; sizeBytes: number; category: string }>;
  contextInspection: ContextAssembly;
  qualityChecks: QualityCheckResult | null;
  stepAttempts: StepAttemptRecord[];
}

export type { DoctorReport };

export interface TerminalEntry {
  id: string;
  kind: 'command' | 'output' | 'error' | 'user' | 'assistant' | 'meta';
  text: string;
  meta?: string;
}
