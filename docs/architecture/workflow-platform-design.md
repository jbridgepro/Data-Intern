# Workflow Automation Platform — Architecture & Design (Phase 0 / Phase 1)

> **Status**: Phase 0 Design Approved → Phase 1 Core Engine Implementation  
> **Target Audience**: Data and analytics teams (confirmed)  
> **Deployment Model**: Cloud-first architecture with self-hosted Docker / local Node.js support  
> **Core Stack**: TypeScript / Node.js (`v22+`), integrated into `Data-Intern/` under `src/workflow-engine/`

---

## 1. Product Principles

Every design decision in the workflow engine follows six non-negotiable rules:

1. **Write once, run deterministically**: A person or AI writes or records an automation once; the run engine executes it with **zero AI calls** at runtime.
2. **One saved workflow format**: Visual canvas, code SDK, plain-English agent, and API/MCP session recorder all compile to the exact same Git-versionable plain-text file.
3. **Never fail silently**: Every failing step retries according to policy, then emits a structured alert and records a full run history entry.
4. **MCP and OpenAPI first**: Avoid hand-building long-tail vendor connectors. Support generic HTTP, OpenAPI 3.x spec import, and Model Context Protocol (MCP) first; hand-build only high-value data connectors later.
5. **Visible AI cost & hard caps**: Every run record tracks `aiCalls` and `aiCostUsd` (both `0` for deterministic Phase 1 runs) and enforces a per-workflow budget cap when judgment steps are added in Phase 3.
6. **Transparent execution pricing (proposal, unverified)**: Flat credits per execution rather than per-step billing.

---

## 2. Decoupled Five-Part Architecture

The platform is split into five independent subsystems inside `Data-Intern/src/workflow-engine/` with **zero React, DOM, or Tauri dependencies**, so the exact same engine runs in local desktop/CLI, self-hosted Docker, and cloud workers.

```mermaid
flowchart LR
  Authoring["1. Authoring\nCode SDK + Canvas Serializer\n(Later: Agent + API/MCP Recorder)"]
  Format["2. Saved Workflow\nCanonical .workflow.json\nGit-versioned, no secrets"]
  Engine["3. Run Engine\nDeterministic runner\nRetries, timeouts, 0 AI calls"]
  Connectors["4. Connectors\nHTTP, OpenAPI 3.x, MCP"]
  Control["5. Control Plane\nRun History, Alerts, Secrets, Cost Cap"]

  Authoring --> Format
  Format --> Engine
  Engine --> Connectors
  Engine --> Control
```

### 2.1 Authoring (`src/workflow-engine/authoring/`)
- **Code SDK (`code.ts`)**: Fluent TypeScript builder (`defineWorkflow(...)`) for analytics engineers who prefer version-controlled code.
- **Canvas Serializer (`canvas.ts`)**: Converts a visual node-and-edge graph (`CanvasGraph`) into the exact same `SavedWorkflow` by topologically ordering steps and stripping visual-only coordinates (`x`, `y`, viewport).
- **Parity guarantee**: Building the same workflow via Code SDK or Canvas produces **byte-for-byte identical** saved workflow files.
- **Future (Phase 3)**: Plain-English agent authoring and API/MCP session recorder (capture API/MCP calls → one-time AI generalization → human review → deterministic saved workflow).

### 2.2 Saved Workflow Format (`src/workflow-engine/format/`)
- **Canonical JSON (`.workflow.json`)**: Plain text, recursively sorted keys, 2-space indent, trailing newline.
- **Schema validation (`schema.ts`)**: Validates required fields, unique step IDs, forward-only step references (`{{steps.<priorId>.output.*}}`), retry/timeout bounds, and enforces a **secret-leak guard** that rejects literal tokens/keys in saved workflow files.
- **Secret syntax**: Secrets may only appear as references (`{{secrets.WAREHOUSE_TOKEN}}`).

### 2.3 Deterministic Run Engine (`src/workflow-engine/engine/`)
- **Zero runtime AI calls**: `WorkflowRunner` reads only the `SavedWorkflow`, resolves templates (`{{inputs.*}}`, `{{steps.<id>.output.*}}`, `{{secrets.*}}`), and invokes registered connectors.
- **Reliability**: Per-step timeouts (`AbortController`) and configurable exponential-backoff retries (`maxAttempts`, `backoffMs`, `backoffMultiplier`).
- **No silent failures**: Exhausting retries always triggers an `AlertEvent` on the `AlertSink` and persists a failed `RunRecord` to the `RunHistoryStore`.

### 2.4 Connectors (`src/workflow-engine/connectors/`)
- **Generic HTTP (`http.ts`)**: Standard REST/HTTP requests (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`) with query params, headers, JSON/text bodies, expected status checks, and timeout cancellation.
- **OpenAPI 3.x (`openapi.ts`)**: Dynamically imports an OpenAPI 3.x spec and executes any `operationId` with path/query/header/body binding through the HTTP connector.
- **MCP (`mcp.ts`)**: Speaks JSON-RPC 2.0 Model Context Protocol (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) over `stdio` (local/self-hosted MCP servers) and `http` (remote/cloud MCP servers).

### 2.5 Control Plane (`src/workflow-engine/control/`)
- **Pluggable storage (`history.ts`)**: `RunHistoryStore` interface with `InMemoryRunHistoryStore` and `FileRunHistoryStore` for local/self-hosted use, ready for Postgres/cloud storage without touching engine code.
- **Pluggable alerting (`alerts.ts`)**: `AlertSink` interface with `InMemoryAlertSink`, `ConsoleAlertSink`, and `WebhookAlertSink`.
- **Runtime-only secrets & redaction**: `SecretProvider` resolves secrets only at step execution time; `redactSecrets()` scrubs any resolved secret value from logs, run history, and alerts before persistence.

---

## 3. Cloud & Self-Hosted Deployment Boundary

| Concern | Local / Self-Hosted (Phase 1) | Cloud / Enterprise (Phase 4) |
|---|---|---|
| Workflow storage | Git repository (`.workflow.json`) | Git sync + object store |
| Run history | `FileRunHistoryStore` (JSON files) | Postgres / ClickHouse adapter |
| Secrets | Env / local `SecretProvider` | KMS / Vault `SecretProvider` |
| Alerts | `ConsoleAlertSink` / `WebhookAlertSink` | Slack, PagerDuty, email sinks |
| MCP servers | Local `stdio` or HTTP MCP servers | Managed / remote HTTP MCP |

---

## 4. Integration with Existing `Data-Intern`

`Data-Intern` already ships a desktop file-automation module under `src/features/automations/`. That module remains untouched and verified via `npm run check:automations`. The new platform core lives in `src/workflow-engine/` so future UI work (canvas editor, run history panel) can import it directly without coupling the engine to React or Tauri.

---

## 5. Unverified Claims & Open Assumptions

> [!NOTE]
> Per project rules, all external vendor claims, pricing structures, and roadmap timelines from the December 2026 competitive brief (e.g., Zapier connector counts, Power Automate pricing/reliability complaints, 3-month MVP / 12-month enterprise timelines, flat-credit pricing model) are treated as **unverified** until validated with primary sources and target data/analytics users.
