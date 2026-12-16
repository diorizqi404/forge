# FORGE --- Technical Architecture Blueprint

**Document status:** Architecture blueprint / implementation handoff\
**Version:** 0.1\
**Date:** 2026-12-16\
**Product direction:** CLI-first AI engineering workspace\
**Primary initial use cases:** Hackathon/project proposal engineering
and UI/UX design\
**Future use cases:** Application development, testing, and deployment

------------------------------------------------------------------------

## 1. Executive Summary

Forge is a local-first, CLI-first AI engineering workspace. It provides
one persistent environment in which a user can create a project,
brainstorm, research, prepare proposals, design UI/UX, and eventually
build applications without moving between separate AI products or losing
project context.

Forge is not intended to be a general chatbot wrapper or a proposal
generator tied to one provider. It is a reusable orchestration engine
with:

-   A hybrid terminal interface: interactive conversation plus explicit
    commands.
-   Integrated project workspaces.
-   Modular, reusable skill packages.
-   Explicit workflows with persistent state and resumability.
-   Manual model selection by the user.
-   OmniRoute as the initial OpenAI-compatible AI gateway.
-   Human approval before consequential actions.
-   Durable artifacts stored as ordinary files.
-   LaTeX as the primary proposal authoring format, with PDF as the
    primary export and DOCX as a best-effort alternative.

The first release should focus on a reliable core engine and a complete
proposal workflow. UI/UX workflows follow after the core and proposal
package are stable. Application development is a later extension, not
part of the initial MVP.

## 2. Goals and Non-Goals

### 2.1 Goals

1.  Create and manage multiple independent projects from one CLI
    installation.
2.  Keep each project's context, decisions, workflow runs, artifacts,
    and source code isolated.
3.  Support free-form discussion alongside deterministic workflow
    commands.
4.  Load skills from modular packages without hardcoding individual
    skill behavior into the orchestrator.
5.  Allow the user to choose the model explicitly, with optional
    defaults at global, project, workflow, and skill levels.
6.  Connect to OmniRoute through its OpenAI-compatible API.
7.  Persist workflow state so a run can be inspected, resumed, retried,
    or partially rerun.
8.  Require approval before file writes that modify important project
    artifacts, shell execution, external side effects, or workflow
    transitions marked as approval-required.
9.  Produce usable proposal documents, initially through LaTeX source
    and PDF output.
10. Keep the architecture extensible to UI/UX design and application
    development without rewriting the core.

### 2.2 Non-Goals for the MVP

-   A web dashboard or cross-platform graphical application.
-   Autonomous multi-agent collaboration.
-   A general-purpose RAG platform or mandatory vector database.
-   Automatic model routing based on cost or benchmark scores.
-   A fully autonomous coding agent.
-   Automatic deployment to production.
-   Pixel-perfect LaTeX-to-DOCX conversion for arbitrary templates.
-   Building a new terminal renderer from scratch.
-   Replacing OmniRoute with a custom provider gateway.

## 3. Product and Interaction Model

### 3.1 Project is the primary unit of work

A project---not a chat session---is the durable unit of context and
work. A project may contain multiple conversations, workflow runs,
decisions, documents, designs, and source-code iterations.

Each project owns its own: - Project metadata and configuration. - Input
materials and references. - Curated project knowledge. -
Conversation/session history. - Workflow definitions and execution
state. - Generated and user-edited artifacts. - Optional application
source repository.

No project should implicitly read another project's context.
Cross-project reuse must happen through explicit skill/package reuse or
an explicit import operation.

### 3.2 Hybrid CLI

Forge combines two interaction modes:

**Interactive mode** - Start with `forge` or `forge chat`. - Stream
model responses in a terminal conversation view. - Discuss ideas, ask
follow-up questions, inspect files, and request actions. - Use slash
commands for common operations. - Support session continuity within the
active project.

**Command mode** - Invoke explicit commands for repeatable operations
such as project creation, workflow execution, status inspection,
artifact listing, and export. - Commands should be scriptable and
predictable. - Long-running commands should report progress and preserve
state.

The interactive mode is for exploration and collaboration. Command mode
is for explicit, reproducible operations. Both call the same core
services; neither contains business logic that duplicates the
orchestrator.

### 3.3 Proposed command surface

The following is a proposed UX, not a claim that these commands already
exist.

``` bash
# Create and enter a project
forge new hackvidia-2027
forge open hackvidia-2027

# Interactive session
forge
forge chat

# Project context
forge context add ./rulebook.pdf
forge context add ./brief.md
forge context inspect
forge status
forge artifacts
forge history

# Brainstorming and research
forge brainstorm
forge research

# Proposal workflow
forge proposal init
forge proposal run
forge proposal status
forge proposal resume
forge proposal review
forge proposal export --format pdf
forge proposal export --format docx

# UI/UX workflow (later milestone)
forge design init
forge design run
forge design status

# Development workflow (future)
forge develop init
forge develop run
```

In interactive mode, support a small set of slash commands, for example
`/help`, `/status`, `/model`, `/skills`, `/workflow`, `/approve`,
`/reject`, `/undo` (where safe), and `/exit`. Exact syntax can be
refined during implementation.

### 3.4 Project discovery

Forge should support: - Creating a new integrated workspace. - Opening
an existing Forge project by path or project slug. - Listing recent
projects. - Optional linking of an existing external Git repository in a
later milestone.

The MVP default is integrated workspace: project metadata, context,
artifacts, and any generated source code live under one project
directory.

## 4. High-Level Architecture

``` text
                         FORGE CLI / TUI
             interactive chat + explicit commands
                               |
                               v
                    Application / Command Layer
                               |
                               v
                       Core Orchestrator
          +--------------------+--------------------+
          |                    |                    |
          v                    v                    v
    Workflow Engine       Context Manager       Approval Manager
          |                    |                    |
          v                    v                    v
     Skill Registry       Project Store          Tool Registry
          |                    |                    |
          +--------------------+--------------------+
                               |
                               v
                         AI Adapter Layer
                               |
                               v
                    OmniRoute OpenAI-compatible API
                               |
                               v
                       User-selected model(s)

Persistent data:
- SQLite: projects index, sessions metadata, workflow runs, step state,
  approvals, model selections, artifact metadata, and audit events.
- Filesystem: inputs, knowledge, skill packages, workflow definitions,
  generated artifacts, LaTeX sources, exports, and application source.
```

### 4.1 Architectural boundaries

**CLI/TUI layer** - Renders the interface and collects user input. -
Displays streamed output, progress, approval prompts, and errors. -
Calls application services. - Must not contain workflow or
provider-specific business logic.

**Application/command layer** - Parses commands and interactive
intents. - Resolves the active project and requested operation. - Calls
core services and formats results for the interface.

**Core orchestrator** - Coordinates workflow execution. - Resolves skill
inputs and outputs. - Manages state transitions and resumability. -
Requests model completions through the AI adapter. - Requests approvals
before gated actions. - Records execution events.

**Skill registry** - Discovers, validates, and loads installed skill
packages. - Resolves skill versions and dependencies. - Does not execute
arbitrary skill code merely because a directory exists.

**Context manager** - Loads relevant project context and approved
knowledge. - Enforces project boundaries and context selection. - Tracks
provenance of source material where possible. - Avoids blindly sending
an entire project directory to the model.

**Tool registry** - Exposes named tools with schemas and permission
declarations. - Examples: file read, file write, PDF extraction, LaTeX
compilation, Git inspection, shell command. - Tools are invoked through
controlled interfaces, not directly by prompt text.

**AI adapter** - Provides a stable internal interface for chat
completions and streaming. - Encapsulates OmniRoute endpoint,
authentication, request format, and errors. - Keeps provider-specific
details out of skills and workflow definitions.

## 5. Technology Decisions

These are the proposed defaults for the first implementation. The
initial target is Linux-first, matching the current development
environment; do not spend MVP effort promising Windows/macOS
portability. Pin compatible versions during project bootstrap and
validate them in a small technical spike before committing to the full
implementation.

  -----------------------------------------------------------------------------------
  Area                    Proposed choice                     Notes
  ----------------------- ----------------------------------- -----------------------
  Language                TypeScript                          Shared language for
                                                              CLI, orchestration,
                                                              tools, and future app
                                                              integrations

  Runtime/package manager Bun                                 Good fit for TypeScript
                                                              CLI and native SQLite;
                                                              verify target OS
                                                              compatibility

  Terminal UI             OpenTUI with React binding          Reuse a terminal
                                                              renderer rather than
                                                              writing one from
                                                              scratch

  TUI starter             `bun create tui --template react`   Use the official
                                                              starter as a starting
                                                              point; do not fork all
                                                              of OpenCode

  Validation              Zod                                 Runtime validation for
                                                              manifests, tool inputs,
                                                              and structured outputs

  AI gateway              OmniRoute                           Initial gateway, using
                                                              its OpenAI-compatible
                                                              `/v1` API

  Persistence             SQLite                              Metadata, state,
                                                              events, approvals, and
                                                              indexes

  File storage            Local filesystem                    Human-readable inputs
                                                              and artifacts

  Skill definitions       Markdown + YAML                     Human-editable,
                                                              versionable, reusable

  Workflow definitions    YAML initially                      Explicit steps,
                                                              dependencies, inputs,
                                                              outputs, and approval
                                                              gates

  Proposal source         LaTeX                               Canonical proposal
                                                              authoring format

  PDF compilation         XeLaTeX or LuaLaTeX                 Select according to
                                                              font and package
                                                              requirements

  DOCX conversion         Pandoc where compatible             Best effort; validate
                                                              against each
                                                              competition template

  PDF extraction          Pluggable parser                    Select and test a
                                                              maintained library
                                                              during implementation

  Tests                   Bun test or compatible TypeScript   Unit, integration, and
                          test runner                         workflow tests
  -----------------------------------------------------------------------------------

### 5.1 Why OpenTUI instead of forking OpenCode

OpenTUI is a terminal UI framework used by OpenCode. It provides
rendering, layout, input handling, and React/Solid bindings. Forge
should use OpenTUI as the UI foundation and use OpenCode as a UX
reference.

Do not adopt the entire OpenCode application as Forge's core. Forge has
a broader workflow-engine purpose, different project semantics, and a
stricter approval model. Reusing the renderer avoids inheriting
unrelated coding-agent architecture.

Use the React binding only after confirming runtime and package
compatibility. OpenTUI's current documentation specifies a minimum Bun
version; pin a compatible version in the implementation. If the React
binding proves unstable on the target platform, use OpenTUI Core
directly rather than changing the product direction.

### 5.2 OmniRoute integration

Use OmniRoute as the initial gateway through its OpenAI-compatible API.

Expected integration: - Base URL configured by the user, normally ending
in `/v1`. - Bearer token loaded from an environment variable or local
secret store. - Model IDs obtained from `GET /v1/models` where
available. - Chat requests sent to the supported chat-completions
endpoint. - Streaming responses rendered incrementally in the TUI. -
Model IDs selected explicitly by the user.

Do not hardcode a model ID or assume all model providers support the
same features. Provider capability is not uniform. Treat the live model
catalog and capability metadata as authoritative.

The AI adapter should initially expose a small contract:

``` ts
interface AIProvider {
  listModels(): Promise<ModelInfo[]>;
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  stream(request: CompletionRequest): AsyncIterable<CompletionEvent>;
}
```

The first implementation can have one `OmniRouteProvider`. Keep the
interface generic so another compatible gateway can be added later
without changing skills or workflows.

Do not add a separate routing service or LiteLLM in the MVP. OmniRoute
already fills the gateway role for this setup.

### 5.3 Model selection policy

Model choice is manual, not automatically routed.

Resolution precedence: 1. Explicit model supplied for the current
command or session. 2. Model override configured for the current
workflow step or skill. 3. Project default. 4. Global default. 5. If no
model is configured, prompt the user to select one.

A skill may declare a capability requirement or recommended model class,
but it must not silently choose a different model. The user remains in
control.

Persist the selected model ID with each workflow run and step so results
are reproducible. Store provider/gateway metadata without storing
secrets.

## 6. Project Workspace and Data Layout

### 6.1 Integrated workspace

Proposed layout:

``` text
~/.forge/
├── config/
│   ├── settings.yaml
│   └── models.yaml
├── packages/
│   ├── proposal/
│   ├── uiux/
│   └── development/        # future
├── registry/
├── data/
│   └── forge.sqlite
└── logs/

~/forge-workspaces/
├── hackvidia-2027/
│   ├── forge.yaml
│   ├── input/
│   ├── context/
│   ├── knowledge/
│   ├── sessions/
│   ├── workflows/
│   ├── artifacts/
│   │   ├── proposal/
│   │   ├── design/
│   │   └── reports/
│   ├── source/             # optional application source
│   └── .forge/
│       ├── state/
│       └── cache/
└── another-project/
```

Global configuration and reusable skill packages live under the Forge
home directory. Each project contains its own configuration, inputs,
knowledge, sessions, workflow runs, and artifacts.

A project can later link an external source repository, but integrated
workspace is the default.

### 6.2 Project manifest

Example `forge.yaml`:

``` yaml
schema_version: 1

project:
  id: hackvidia-2027
  name: Hackvidia 2027
  description: Hackathon project workspace
  created_at: "2026-12-16"

packages:
  - proposal

models:
  default: "provider/model-id"
  overrides:
    proposal.research: "provider/research-model-id"
    proposal.writer: "provider/writing-model-id"

context:
  include:
    - context/project-brief.md
    - knowledge/approved-decisions.md
  exclude:
    - source/node_modules/**
    - artifacts/exports/**

permissions:
  file_write: approval
  shell_execute: approval
  external_network: approval
```

The model IDs are illustrative placeholders. Do not copy them as real
OmniRoute model IDs.

### 6.3 Project isolation

-   Every database record that belongs to a project must include a
    project ID.
-   Every filesystem operation must resolve and validate paths under the
    active project or an explicitly approved external path.
-   Reject path traversal and symlink escapes where applicable.
-   A skill must not access another project's context unless the user
    explicitly imports it.
-   Do not use global conversation history as implicit project context.

## 7. Skill Package Architecture

### 7.1 Skill design principles

A skill is a reusable capability module, not merely a prompt string. A
skill package may include: - A manifest. - Human-readable
instructions. - Input and output schemas. - Tool requirements. - Model
capability hints. - Approval requirements. - Reference materials. -
Optional templates and helper scripts.

Skills should be data-first. Do not execute arbitrary JavaScript from a
skill package by default. Tool implementations are registered and
trusted by the core engine. A skill can request a registered tool but
cannot silently introduce a new executable capability.

### 7.2 Suggested package structure

``` text
packages/
└── proposal/
    ├── package.yaml
    ├── skills/
    │   ├── rulebook-analysis/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   ├── research/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   ├── ideation/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   ├── idea-evaluation/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   ├── technical-architecture/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   ├── business-impact/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   ├── proposal-writer/
    │   │   ├── SKILL.md
    │   │   └── schema.yaml
    │   └── judge-audit/
    │       ├── SKILL.md
    │       └── schema.yaml
    ├── workflows/
    │   └── standard-proposal.yaml
    └── templates/
        └── latex/
```

### 7.3 Skill manifest example

``` yaml
name: technical-architecture
version: 1.0.0
description: Design a technical architecture from approved requirements.

inputs:
  - name: requirements
    type: markdown
    required: true
  - name: constraints
    type: markdown
    required: true

outputs:
  - name: architecture
    type: markdown
    path: artifacts/proposal/technical-architecture.md

model:
  capability_hints:
    - reasoning
  user_selectable: true

tools:
  - project_file_read

permissions:
  file_write: approval
  shell_execute: deny

approval:
  before_execution: false
  before_persisting_output: true
```

The manifest is validated at package load time. Unknown fields should be
rejected or explicitly tolerated according to the schema version.

### 7.4 Skill execution contract

Each skill execution should receive: - Project identity and scoped
context. - Validated input values. - Skill instructions. - Selected
model ID. - Allowed tool list and permission context. - Output schema
and destination. - Workflow run and step identifiers.

Each skill should return: - Structured result matching its output
schema. - Human-readable explanation or summary. - Source references for
factual claims where available. - Warnings, assumptions, and unresolved
questions. - Proposed artifact writes, not unapproved writes.

The orchestrator validates the result before storing it.

## 8. Workflow Engine

### 8.1 Workflow principles

Workflows are explicit and inspectable. The initial engine should
support: - Ordered steps. - Step dependencies. - Input/output mapping. -
Conditional branches. - Approval gates. - Retry of a failed step. -
Resume from the last valid state. - Re-run of a selected step and its
dependent downstream steps. - Versioned workflow definitions.

Do not begin with an autonomous agent swarm. A deterministic workflow
runner is easier to debug and better suited to proposal production.

### 8.2 Workflow state model

Suggested states:

``` text
pending
  -> ready
  -> running
  -> awaiting_approval
  -> succeeded

running -> failed
failed -> retrying -> running
awaiting_approval -> approved -> ready/running
awaiting_approval -> rejected -> cancelled
running -> cancelled
```

A workflow run stores: - Workflow name and version. - Project ID. -
Input snapshot or references. - Selected model per step. - Current
state. - Step execution records. - Output artifact references. -
Approval decisions. - Error and retry information. - Timestamps.

### 8.3 Initial proposal workflow

``` text
Project Brief + Rulebook
          |
          v
   Rulebook Analysis
          |
          v
      Research
          |
          v
      Ideation
          |
          v
   Idea Evaluation
          |
          v
    HUMAN APPROVAL
          |
          v
 Technical Architecture
          |
          v
 Business & Impact Analysis
          |
          v
   Proposal Generation
          |
          v
    Proposal Audit
          |
          +---- revision required ----> relevant step
          |
          v
   HUMAN FINAL APPROVAL
          |
          v
     LaTeX Compilation
          |
          v
     PDF / DOCX Export
```

The workflow must not assume every competition uses the same chapter
structure. The rulebook analysis step should identify required sections,
formatting constraints, scoring rubric, page limits, submission formats,
and deadlines. A competition-specific template/configuration can then
drive proposal generation.

### 8.4 Human-in-the-loop

Approval is a core product behavior, not an afterthought.

Require approval before: - Persisting generated content over an existing
important artifact. - Replacing a previously approved idea or
decision. - Executing shell commands. - Installing packages or changing
project dependencies. - Running tools with external side effects. -
Deleting or moving project files. - Exporting or submitting a final
deliverable when that action has external consequences.

Read-only operations may run without approval. New generated draft files
may be written to a staging area, but promoting them to canonical
project artifacts should require approval. The user can configure
narrowly scoped approvals later; the default is approval-required.

Approval UI should show: - Action description. - Target file or
command. - Relevant diff or preview. - Reason the action is requested. -
Approve, reject, and optionally edit/modify choices.

Never claim an action succeeded before the tool reports success.

## 9. Context and Knowledge Management

### 9.1 Context layers

Use separate context layers:

1.  **Global instructions:** Forge operating principles and safety
    rules.
2.  **Package context:** Skill package instructions and references.
3.  **Project context:** Brief, rulebook, team profile, constraints, and
    approved decisions.
4.  **Session context:** Recent interactive conversation.
5.  **Workflow context:** Inputs and outputs relevant to the current
    workflow step.
6.  **Artifact context:** Existing drafts or designs explicitly selected
    for revision.

Context assembly should be deliberate and inspectable. Provide a command
to show which files and knowledge items were included in a model
request.

### 9.2 Knowledge promotion

Do not automatically turn every conversation message into permanent
project knowledge.

A user or skill may propose a knowledge item. The user approves
promotion into `knowledge/`. Keep provenance and status, for example: -
`proposed` - `approved` - `superseded`

Store important decisions with date, rationale, and affected artifacts.

### 9.3 File ingestion

Initial inputs: - PDF. - Markdown. - Plain text. - DOCX (if a suitable
parser is selected). - Images for later multimodal analysis.

The ingestion pipeline should preserve: - Original file. - Extracted
text. - Metadata. - Page numbers or source locations where possible. -
Extraction warnings.

Do not silently discard tables, figures, or layout information from
rulebooks. If extraction is incomplete, report the limitation and allow
page/image inspection in a later enhancement.

## 10. Proposal Engineering Package

### 10.1 Initial skills

1.  **Rulebook Analysis** --- extract theme, eligibility, rubric,
    required sections, format, page limits, and submission requirements.
2.  **Research** --- investigate the problem domain, evidence, existing
    solutions, competitors, and relevant references. Distinguish sourced
    facts from hypotheses.
3.  **Ideation** --- generate alternative concepts based on the brief
    and constraints.
4.  **Idea Evaluation** --- score concepts against the competition
    rubric and feasibility criteria; explain trade-offs.
5.  **Technical Architecture** --- define system components, data flow,
    infrastructure, stack, security, and MVP boundaries.
6.  **Business & Impact Analysis** --- explain users, value proposition,
    adoption, impact, sustainability, and feasibility.
7.  **Proposal Writer** --- turn approved material into the
    competition's required document structure.
8.  **Judge Audit** --- critique the proposal against the rubric,
    identify unsupported claims and weaknesses, and suggest targeted
    revisions.

### 10.2 LaTeX as the proposal source

LaTeX is the canonical authoring format for the initial proposal
package. Keep source modular rather than generating one monolithic
`.tex` file.

Example:

``` text
artifacts/proposal/
├── proposal/
│   ├── main.tex
│   ├── preamble.tex
│   ├── metadata.tex
│   ├── chapters/
│   │   ├── 01-summary.tex
│   │   ├── 02-background.tex
│   │   ├── 03-problem.tex
│   │   ├── 04-solution.tex
│   │   ├── 05-technical-design.tex
│   │   └── 06-impact.tex
│   ├── figures/
│   ├── tables/
│   ├── references.bib
│   └── template/
├── review/
│   ├── rubric-audit.md
│   └── revision-log.md
└── exports/
    ├── proposal.pdf
    └── proposal.docx
```

The actual chapter set must be derived from the competition's rulebook
and selected template, not hardcoded as universal.

### 10.3 Export policy

-   PDF is the primary deliverable and should be compiled directly from
    LaTeX.
-   Prefer XeLaTeX or LuaLaTeX when Unicode fonts or Indonesian
    typography require it.
-   DOCX is an alternative export generated with Pandoc where supported.
-   LaTeX-to-DOCX conversion is not guaranteed to preserve arbitrary
    packages, macros, layout, or complex tables. Test every competition
    template.
-   If a competition requires a strict DOCX template, consider a
    dedicated DOCX exporter using the same approved content model rather
    than forcing all layout through LaTeX conversion.
-   Keep source files and export logs so a failed compilation can be
    diagnosed.

### 10.4 Document quality checks

Before final export, validate: - Required sections are present. - Page
and word limits are satisfied where machine-checkable. - Citations and
bibliography resolve. - Figures and tables have captions and
references. - No placeholder text remains. - No unresolved TODO markers
remain. - LaTeX compilation succeeds. - Final PDF can be opened and page
count is recorded. - DOCX export, if requested, is checked for layout
regressions.

## 11. UI/UX Design Package

This is the second major package, implemented after the core and
proposal workflow.

Suggested workflow:

``` text
Approved Project Requirements
          |
          v
   User / Stakeholder Research
          |
          v
       User Personas
          |
          v
       User Journey
          |
          v
  Information Architecture
          |
          v
        User Flows
          |
          v
        Wireframes
          |
          v
      Visual Direction
          |
          v
       Design System
          |
          v
    Prototype / UI Output
          |
          v
       Design Review
```

Potential skills: - Requirements analysis. - User research synthesis. -
Persona and journey creation. - Information architecture. - User-flow
design. - Wireframe specification. - Visual design direction. - Design
system definition. - Accessibility review. - UX and UI audit.

UI/UX artifacts must not be restricted to Markdown. Support typed
artifacts such as: - Markdown specifications. - Mermaid diagrams. - SVG
diagrams. - HTML/CSS prototypes. - Image assets. - Design tokens in
JSON/CSS. - Later, integration with external design tools if needed.

The initial UI/UX package should produce inspectable, editable
artifacts. Do not promise direct native Figma file generation until a
reliable integration is designed.

## 12. Application Development Package (Future)

Application development is explicitly out of scope for the MVP, but the
core should make it possible later.

Future capabilities: - Repository inspection. - Requirements-to-task
breakdown. - Architecture and database design. - Code generation and
file editing. - Test generation and execution. - Code review. -
Dependency management. - Git operations. - Local application preview. -
Deployment workflows.

The development package will require stronger sandboxing and permission
controls than proposal writing. Shell access, network access, package
installation, destructive operations, and deployment must be
individually gated.

Do not grant unrestricted shell access to all skills. Use registered
tools with declared permissions and explicit approval.

## 13. Tool and Permission Model

Every tool must declare: - Name and version. - Input schema. - Output
schema. - Required permissions. - Whether it is read-only or mutating. -
Whether external network access is used. - Whether user approval is
required.

Initial tool candidates: - `project_file_read` - `project_file_write` -
`document_extract` - `artifact_stage` - `artifact_promote` -
`latex_compile` - `pandoc_export` - `git_status` (later) -
`shell_execute` (restricted; later)

Use a staging model for generated files: 1. Skill proposes content or
file changes. 2. Engine validates the output. 3. Engine displays a
preview or diff. 4. User approves. 5. Engine commits the change to its
canonical destination. 6. Engine records an audit event.

For shell execution, show the exact command, working directory, and
expected side effects before approval. Avoid shell interpolation from
untrusted model output. Prefer argument-array process invocation over
constructing a shell command string.

## 14. Persistence and Database Model

SQLite is the source of truth for execution metadata; the filesystem is
the source of truth for document and source artifacts.

Suggested tables: - `projects` - `sessions` - `messages` (or
message/event records, depending on retention design) - `packages` -
`skills` - `workflow_definitions` - `workflow_runs` - `workflow_steps` -
`artifacts` - `approvals` - `tool_executions` - `audit_events` -
`model_selections`

Important rules: - Use stable IDs, not directory names, as database
identities. - Store paths relative to the project root where
practical. - Store timestamps in UTC. - Use transactions for state
transitions. - Record workflow and skill versions with every run. -
Record model ID and relevant generation settings with every step. - Do
not store API keys in SQLite or project manifests. - Support schema
migrations from the first release.

## 15. Configuration and Secrets

Global configuration should contain: - OmniRoute base URL. - Default
model ID. - TUI preferences. - Default workspace root. - Installed
package registry. - Logging preferences.

Secrets: - Load API credentials from environment variables initially. -
Provide a local `.env` option only if it is excluded from Git and
protected by appropriate filesystem permissions. - Never write secrets
into workflow state, logs, prompts, artifacts, or project manifests. -
Redact authorization headers and secret-like values from errors. - Do
not commit `.env` files.

Example global config:

``` yaml
ai:
  provider: omniroute
  base_url: ${OMNIROUTE_BASE_URL}
  api_key_env: OMNIROUTE_API_KEY
  default_model: null

workspace:
  root: ~/forge-workspaces

interface:
  theme: auto
  stream: true

execution:
  default_file_write: approval
  default_shell_execute: approval
  default_external_side_effect: approval
```

The user should configure the actual OmniRoute endpoint and model IDs
from their own instance. Never assume a fixed localhost port or model
catalog.

## 16. Observability, Errors, and Recovery

Provide: - Human-readable progress in the TUI. - Structured logs for
debugging. - Workflow run inspection. - Step-level error messages. -
Retry and resume support. - Cancellation handling. - Timeouts and
bounded retries for transient gateway failures. - Explicit distinction
between model failure, tool failure, validation failure, and user
rejection.

A failed step must not silently mark the workflow as successful.
Retrying a step should preserve previous attempts and record the new
attempt separately.

## 17. Testing Strategy

### Unit tests

-   Manifest parsing and validation.
-   Project path isolation.
-   Model configuration resolution.
-   Workflow state transitions.
-   Permission checks.
-   Artifact path validation.
-   Output schema validation.

### Integration tests

-   OmniRoute connection and model listing against a test gateway.
-   Streaming response parsing.
-   Error handling for unavailable models and unsupported features.
-   File staging and approval.
-   SQLite persistence and migrations.
-   LaTeX compilation on a small fixture.
-   Pandoc conversion on a supported fixture.

### Workflow tests

-   Complete proposal workflow with mocked AI responses.
-   Resume after a failed step.
-   Retry a single step.
-   Reject an approval and verify no mutation occurs.
-   Re-run a step and invalidate dependent outputs.
-   Verify that project A cannot read project B's context.

### TUI tests

-   Input and command dispatch.
-   Streaming rendering.
-   Approval prompt interactions.
-   Terminal restoration after exit or crash.
-   Basic snapshot/render tests where supported by OpenTUI.

## 18. Implementation Roadmap

### Milestone 0 --- Technical spikes

Before building the full system: 1. Create an OpenTUI React starter
using the official Bun template. 2. Verify it runs on the target
development OS and terminal. 3. Connect a minimal TypeScript client to
the user's OmniRoute endpoint. 4. Verify `/v1/models`, a non-streaming
completion, and streaming. 5. Verify the selected model supports the
required request features. 6. Compile a small Indonesian-language LaTeX
fixture to PDF. 7. Test a simple Pandoc LaTeX-to-DOCX conversion and
document limitations.

Deliverable: a short compatibility report and pinned dependency
versions.

### Milestone 1 --- Core foundation

-   CLI executable and project discovery.
-   `forge new`, `forge open`, `forge status`.
-   Integrated project workspace.
-   SQLite schema and migrations.
-   OmniRoute adapter.
-   Manual model selection.
-   Basic interactive chat.
-   Session persistence.
-   Basic context loading.
-   Skill registry and manifest validation.
-   Permission and approval primitives.

Acceptance criteria: - Create two projects and prove their context is
isolated. - Start an interactive session and resume it. - Select a model
manually. - Stream a response through OmniRoute. - Load a skill package
without changing core source. - Reject a mutating action without
approval.

### Milestone 2 --- Workflow engine

-   YAML workflow definitions.
-   Step execution and dependencies.
-   Persistent workflow state.
-   Approval gates.
-   Retry, resume, and step rerun.
-   Artifact staging and promotion.
-   Workflow status and history commands.

Acceptance criteria: - Execute a multi-step mock workflow. - Stop and
resume it without rerunning successful steps. - Reject an approval and
verify no protected action occurred. - Re-run one step and invalidate
only its dependent outputs.

### Milestone 3 --- Proposal Engineering MVP

-   PDF and text ingestion.
-   Rulebook analysis.
-   Research and ideation skills.
-   Idea evaluation.
-   Technical architecture.
-   Business/impact analysis.
-   Proposal writer.
-   Judge audit.
-   LaTeX template and modular document generator.
-   PDF compilation.
-   DOCX export where supported.

Acceptance criteria: - Create a proposal project from a rulebook and
brief. - Produce a rubric-aligned outline. - Require approval of the
selected idea. - Generate modular LaTeX source. - Compile a valid PDF. -
Produce a review report and preserve revisions. - Resume from a failed
or interrupted step.

### Milestone 4 --- UI/UX package

-   Requirements analysis.
-   User flows and information architecture.
-   Wireframe specification.
-   SVG/HTML artifacts.
-   Design tokens.
-   Visual review and revision workflow.

### Milestone 5 --- Development package

-   Repository-aware context.
-   Controlled file editing.
-   Git inspection and diffs.
-   Test execution.
-   Sandboxed command execution.
-   Application preview.
-   Deployment only after a separate permission and safety design.

## 19. MVP Definition of Done

The MVP is complete when a user can:

1.  Install Forge once.
2.  Create an integrated project for a new hackathon.
3.  Add a rulebook PDF, brief, and other project files.
4.  Start an interactive conversation in the terminal.
5.  Choose a model manually through OmniRoute.
6.  Run the proposal workflow through explicit commands.
7.  Review and approve important decisions.
8.  Inspect, revise, and rerun individual workflow steps.
9.  Close Forge and later resume the same project and workflow.
10. Generate modular LaTeX proposal source.
11. Compile a PDF and optionally export DOCX.
12. Inspect the project status, history, and artifacts.

The MVP does not need UI/UX generation or application coding to be
considered complete.

## 20. Key Architecture Rules for the Implementing Agent

1.  Do not build a web application or cross-platform GUI; the primary
    interface is CLI/TUI.
2.  Do not build a terminal renderer from scratch; evaluate and use
    OpenTUI.
3.  Do not fork the entire OpenCode application as the core engine.
4.  Do not hardcode Gemini or any other model into skills.
5.  Do not bypass OmniRoute by calling a provider SDK directly in the
    initial implementation.
6.  Do not add automatic model routing; model choice is user-controlled.
7.  Do not make skills equal to raw prompt strings; validate skill
    manifests and contracts.
8.  Do not begin with autonomous multi-agent execution.
9.  Do not make project context global or implicitly shared.
10. Do not store all artifacts inside SQLite; keep documents and source
    files on disk.
11. Do not let model output execute arbitrary shell commands.
12. Do not perform consequential mutations without approval.
13. Do not make LaTeX-to-DOCX fidelity guarantees.
14. Do not over-engineer the first release with vector databases,
    distributed queues, or a web backend.
15. Keep core orchestration independent from the TUI, skill packages,
    and AI gateway.
16. Keep workflow and skill versions with each execution for
    reproducibility.
17. Prefer small, testable modules and explicit contracts over a large
    agent framework.

## 21. Open Technical Questions for Implementation

These questions should be resolved through technical spikes or small
design decisions, not by expanding the MVP scope:

-   Which Linux distributions and terminal emulators must be supported
    for the first release? Treat other operating systems as out of scope
    unless explicitly requested later.
-   Does the current OpenTUI React binding work reliably on the user's
    exact Bun/runtime/platform combination?
-   Which OmniRoute model IDs are available, and what capabilities does
    each expose?
-   Does the user's OmniRoute authentication and usage arrangement
    permit the intended application integration? Follow the applicable
    provider and gateway terms and limits.
-   Which PDF extraction library best preserves page references and
    tables?
-   Which LaTeX engine and package set best match the expected
    competition templates?
-   Which proposal templates should be bundled initially?
-   Should project sessions be stored as append-only events or
    conventional message records?
-   What exact diff/preview UX is practical in the first TUI release?

Do not block the architecture on optional future integrations. Resolve
only what is necessary for the current milestone.

## 22. Reference Documentation

Use current official documentation and re-check version compatibility
during implementation:

-   OpenTUI documentation: https://opentui.com/docs/
-   OpenTUI runtime support:
    https://opentui.com/docs/getting-started/runtime-support/
-   OpenTUI React binding: https://opentui.com/docs/bindings/react/
-   OpenCode repository (UX and implementation reference):
    https://github.com/anomalyco/opencode
-   OmniRoute OpenAI-compatible protocol:
    https://omniroute.qjai.org/docs/reference/OPENAI_COMPATIBILITY
-   Bun SQLite documentation: https://bun.com/docs/runtime/sqlite
-   LaTeX project: https://www.latex-project.org/
-   Pandoc documentation: https://pandoc.org/

------------------------------------------------------------------------

## Final Direction

Build Forge as a local-first, CLI-first, workflow-oriented AI
engineering workspace. Use OpenTUI for the terminal experience,
TypeScript/Bun for the engine, OmniRoute as the initial AI gateway,
SQLite for execution metadata, filesystem-backed integrated project
workspaces, modular skill packages, and explicit approval gates.

Deliver the core and proposal workflow first. Add UI/UX generation next,
then application development. Keep the engine independent of both the
interface and the model gateway so future capabilities can be added
without rebuilding the foundation.
