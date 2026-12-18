---
date: 2026-12-17
lane: "05 — Human-in-the-loop verification, typed AI judgments, apps that host or call agents"
repos_inspected: 16
resources_read: 22
---

# Human-in-the-loop verification, typed AI judgments, and apps that host or call agents

## TL;DR for the Workbench

The TLP2355 burn was not a datasheet-reading failure that more checks on the netlist would catch. It was an unverified *composition* (chip pin → breakout pad → DIP leg) that ERC and LVS treated as ground truth. Every system inspected here that handles this kind of risk does the same three things: it splits the claim into small facts that each carry evidence (page, quote, crop), it runs cheap deterministic checks first (does the quote exist, do pin counts match, is the map one-to-one), and it sends only the doubtful facts to a person, who confirms them against the evidence. Build that as a **verification session inside the desk**: pins drawn in 3D with their claimed functions, an evidence popover on click, and a **lock** per fact that turns **stale** automatically when the value or its evidence hash changes. Add TypeSafe Jev as an optional, very cheap screen over the cited page *text*: one yes/no question per fact, plus "pick which of these parser-found rows is the one for this package" (it orders the human queue, it does not lock). Jev's image input and Box questions are labeled "Dreamer-ready" (prototype only, off by default), so pin-1 location from a drawing stays a human check for now. Keep the pin-map arithmetic in code; Jev's own docs list indirection, counting and numbers as weak spots. For debugging, have the agent write a typed checklist (probe points, measurement kind, expected range) into SQLite; the multimeter panel answers it, and MCP elicitation is the fallback channel when the desk is closed. For in-app chat, start with **direct BYO-key calls from the Vite/Node side**, with the desk sending typed selection "parts" (the tldraw agent pattern) and a shared tool registry; add **ACP hosting** of Claude Code / Codex / Cursor second. Drop MCP sampling: it is deprecated as of the 2026-07-28 spec and none of the three agents support it.

## 1. Repos

Lane repos (12) plus 4 supporting repos used only to verify client support. All read from shallow clones at `/tmp/hw-bench/` via `git show HEAD:<path>`; nothing installed or executed. A second pass on 2026-12-18 re-checked every cited path and the load-bearing quotes and numbers against the clones and live pages.

| Repo | What it is | Language | License | Last commit |
| --- | --- | --- | --- | --- |
| [humanlayer/humanlayer](https://github.com/humanlayer/humanlayer) | Control plane that runs Claude Code / Codex / OpenCode / Pi sessions and syncs approvals across desktop, web and a host daemon | TypeScript (Bun, Effect, Drizzle/Postgres, Electric) | Apache-2.0 | 2026-12-06 |
| [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph) | Graph agent runtime with `interrupt()` + checkpointers | Python | MIT | 2026-12-17 |
| [mastra-ai/mastra](https://github.com/mastra-ai/mastra) | TS agent/workflow framework with typed suspend/resume | TypeScript | Apache-2.0 (except `ee/` dirs) | 2026-12-17 |
| [BoundaryML/baml](https://github.com/BoundaryML/baml) | Typed language for LLM functions; schema-aligned parser | Rust (+ TS/Python bindings) | Apache-2.0 | 2026-12-17 |
| [vercel/ai](https://github.com/vercel/ai) | AI SDK: typed outputs (`Output.*`), tool approval | TypeScript | Apache-2.0 | 2026-12-17 |
| [CopilotKit/CopilotKit](https://github.com/CopilotKit/CopilotKit) | In-app copilot kit: app context + frontend tools + HITL | TypeScript (React/Vue/Angular, runtimes in several languages) | MIT | 2026-12-17 |
| [ag-ui-protocol/ag-ui](https://github.com/ag-ui-protocol/ag-ui) | Agent ↔ frontend event protocol (state, tools, interrupts) | TypeScript + Python + other SDKs | MIT | 2026-12-17 |
| [agentclientprotocol/agent-client-protocol](https://github.com/agentclientprotocol/agent-client-protocol) (also at `zed-industries/…`, same commit) | ACP: a client app hosts any external coding agent over JSON-RPC | Rust + JSON Schema; SDKs in Rust/TS/Kotlin/Python | Apache-2.0 | 2026-12-16 |
| [tldraw/tldraw](https://github.com/tldraw/tldraw) `templates/agent` | Canvas agent starter: selection/context "parts", typed actions | TypeScript/React + Cloudflare Worker | Template MIT; tldraw SDK under its own license (separates development and production use) | 2026-12-11 |
| [modelcontextprotocol/ext-apps](https://github.com/modelcontextprotocol/ext-apps) | MCP Apps: interactive UI returned by MCP tools | TypeScript | Apache-2.0 (MIT → Apache transition) | 2026-12-17 |
| [MCP-UI-Org/mcp-ui](https://github.com/MCP-UI-Org/mcp-ui) | Former MCP-UI, now an SDK implementing MCP Apps | TypeScript (+ Ruby/Python servers) | Apache-2.0 | 2026-07-08 |
| [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui) | React chat UI kit, incl. an ACP adapter | TypeScript/React | MIT | 2026-12-17 |
| Supporting: [openai/codex](https://github.com/openai/codex) | Codex CLI/app-server (MCP client capabilities) | Rust | Apache-2.0 | 2026-12-17 |
| Supporting: [anthropics/claude-code](https://github.com/anthropics/claude-code) | `CHANGELOG.md` for MCP feature history | — | Proprietary (Anthropic commercial terms) | 2026-12-17 |
| Supporting: [modelcontextprotocol/modelcontextprotocol](https://github.com/modelcontextprotocol/modelcontextprotocol) | MCP spec, SEPs, extension support matrix | MDX/TS | Apache-2.0 / MIT transition | 2026-12-17 |
| Supporting: [humanlayer/12-factor-agents](https://github.com/humanlayer/12-factor-agents) | "Contact humans with tool calls" essay | Markdown | Apache-2.0 | 2025-09-21 |

### 1.1 humanlayer/humanlayer

The repo no longer ships the old `require_approval` / "human as tool" SDK. It is now "riptide": a daemon that runs coding agents and turns their permission prompts into approval rows that any of your devices can answer.

- **Mechanism.**
  - `packages/db/src/tables/approvals.ts`: one row per approval with `status` (`pending | approved | denied`), `tool_name`, `tool_input` (jsonb), `approved_by_user_id`, `responded_at`, `comment`, `suggestions` (what the agent proposed to "always allow") and `applied_suggestions` (the subset the human accepted).
  - `apps/riptide-daemon/src/effects/services/claude-sessions/workflows/approvals.ts`: `requestToolApproval` is wired into the Claude Agent SDK's `canUseTool`. It checks a static whitelist, then previously accepted "always allow" rules, then creates a row and races a stream of row changes against the session's abort signal.
  - `apps/riptide-api/src/orpc/api/approvals/resolve.effect.ts`: resolving is idempotent (an already-resolved row returns success). A denial with feedback becomes the string `The user denied this tool call with feedback: …`, which goes back to the model. When no pending approvals remain, the session status goes back to `running`.
  - `apps/riptide-api/src/db/reject-pending-approvals.ts`: on shutdown, every pending approval is set to `denied` with a comment.
  - `apps/riptide-daemon/src/agents/claudecode/approvals.ts`: `isAllowedByAppliedSuggestions` is recomputed from approved rows at every tool call. "Allowed" is derived, never stored as a flag.
- **Steal.** A one-off decision and a remembered rule are stored separately. Denial text is fed back to the agent. Dangling questions are closed when a session ends. Resolution is idempotent and records who answered. Permission state is derived from the log at check time.
- **Avoid.** The infrastructure (Postgres + Electric sync + Effect + Pulumi) is built for teams and is far too heavy for one person on SQLite.

### 1.2 langchain-ai/langgraph

- **Mechanism.** `libs/langgraph/langgraph/types.py`:
  - `interrupt(value, *, response_schema=None)` raises `GraphInterrupt` carrying an `Interrupt(value, id, response_schema)`. It needs a checkpointer.
  - The client resumes with `Command(resume=…)`, either a single value or a map from interrupt id to value.
  - `response_schema` accepts a Pydantic model, a TypedDict or a dataclass. It is converted to JSON Schema for the client and used to validate the resume value. An invalid resume "saves nothing, so the interrupt can be answered again".
  - Interrupt ids are derived deterministically from the checkpoint namespace and an index.
  - On resume the node **re-runs from the start**, and several interrupts in one node are matched by order.
  - SQLite persistence (`libs/checkpoint-sqlite/.../sqlite/__init__.py`) uses two tables: `checkpoints(thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, checkpoint BLOB, metadata BLOB)` and `writes(...)`.
  - The prebuilt `HumanInterrupt` / `HumanResponse` (`accept | ignore | response | edit`) in `libs/prebuilt/langgraph/prebuilt/interrupt.py` is deprecated and has moved to `langchain.agents.interrupt`.
- **Steal.** A typed answer schema attached to the question. Invalid answers do not consume the question. Ids are stable and deterministic. The response vocabulary (accept / edit / respond / ignore) suits "confirm this extracted fact".
- **Avoid.** The re-execution-on-resume semantics: any side effect before the question runs twice. It is also Python.

### 1.3 mastra-ai/mastra

- **Mechanism.**
  - `packages/core/src/workflows/step.ts`: a `Step` has `inputSchema`, `outputSchema`, and optional `suspendSchema` / `resumeSchema` (Standard Schema with JSON).
  - `execute()` receives `suspend(payload, { resumeLabel })`, `resumeData` and `suspendData`. `suspend()` returns a branded `InnerOutput` type that only `suspend()` can produce, so a step cannot fake a suspension.
  - Run snapshots go in `mastra_workflow_snapshot(workflow_name, run_id, resourceId, snapshot jsonb, createdAt, updatedAt)` (`packages/core/src/storage/constants.ts`). Snapshots track `suspendedPaths` and `resumeLabels`. There is a libsql (SQLite-family) store in `stores/libsql/`.
- **Steal.** Typed payloads in both directions: what the step shows the human, and what it accepts back. Named resume labels let a resume target one specific pause.
- **Avoid.** Taking the whole framework for a single-user tool. The Workbench needs the shape, not the engine.

### 1.4 BoundaryML/baml

The README now presents BAML as "the programming language for agents". Its schema-aligned parser is still there.

- **Mechanism.**
  - `baml_language/crates/bex_sap/src/deserializer/deserialize_flags.rs` tags every coercion it applied while parsing model output: `SubstringMatch`, `StringToInt`, `ObjectFromMarkdown`, `DefaultButHadValue`, `ImpliedKey`, `StrMatchOneFromMany`, and others.
  - `score.rs` gives each flag a penalty (for example `DefaultButHadValue` = 110, `DefaultFromNoValue` = 100) and the lowest-scoring parse wins.
  - Field-level `@check` / `@assert` validators appear in blog posts (`typescript2/app-website/blog-articles/2025-01-29-launch-week-day-3.mdx`). Whether they still exist in the new language is unverified.
- **Steal.** Record *how* a value was obtained. A pin function that only matched as a substring, or a number parsed out of a string, is weaker evidence than an exact table cell, and should never be auto-trusted.
- **Avoid.** Adopting a new language and toolchain to get typed outputs; Zod plus the provider SDKs already cover this in TypeScript.

### 1.5 vercel/ai (AI SDK)

- **Mechanism.**
  - `packages/ai/src/generate-object/generate-object.ts` is marked `@deprecated Use generateText with an output setting instead`. The replacements are `Output.object`, `Output.array` and `Output.choice` in `packages/ai/src/generate-text/output.ts`. `choice` sends an enum JSON Schema and rejects values outside the options.
  - Tool approval lives in `resolve-tool-approval.ts` and `tool-approval-configuration.ts`. Statuses are `not-applicable | approved | denied | user-approval`, each with an optional `reason`. A user-level `toolApproval` config (generic or per tool) takes precedence over a tool's own `needsApproval`, and tool names are looked up as own properties only, to block prototype-name tricks.
- **Steal.** A closed-set `choice` output when a general LLM must pick, not generate. A clear precedence order for approval policy. A reason string on every approval status.
- **Avoid.** Using strict structured outputs as the only check. TypeSafe's cascade cookbook deliberately does *not* use structured outputs, so that a malformed answer shows up as an escalation signal instead of being forced into valid JSON.

### 1.6 CopilotKit/CopilotKit

- **Mechanism.**
  - `packages/react-core/src/v2/hooks/use-agent-context.tsx`: `useAgentContext({ description, value })` stringifies `value` and registers it with `copilotkit.addContext`. It is removed on unmount, so context tracks what is mounted on screen.
  - `use-human-in-the-loop.tsx`: a HITL tool is a frontend tool whose handler returns a Promise. A rendered component resolves it with `respond(result)`, and an abort signal rejects it.
  - Agents speak AG-UI.
  - `packages/core` is a framework-neutral client. `packages/web-components` currently ships only a threads drawer.
  - `packages/mcp-apps-renderer` hosts MCP Apps (inline and fullscreen display modes; `pip` is never granted).
- **Steal.** "Context = list of `{description, value}` that follows what is on screen." "A human question = a tool call that resolves when the user clicks."
- **Avoid.** It is React-first and needs a CopilotRuntime plus an agent backend. The desk is vanilla TS + Three.js with no React (checked in `package.json`).

### 1.7 ag-ui-protocol/ag-ui

- **Mechanism.**
  - `docs/concepts/interrupts.mdx` is the most complete human-in-the-loop contract found in this lane.
    - `RunFinished.outcome = { type: "interrupt", interrupts: [...] }`.
    - Each `Interrupt` has `id`, `reason` (`tool_call | input_required | confirmation | <framework>:<name>`), `message`, `toolCallId`, `responseSchema`, `expiresAt`, `metadata`.
    - The next run sends `resume: [{ interruptId, status: "resolved" | "cancelled", payload, metadata }]`. A denial goes inside the payload, and `metadata` can carry a signature proving the human decision was not tampered with.
    - Rules: same thread; a resume must cover *all* open interrupts; pending interrupts block new input; replaying the same resume is safe; past `expiresAt` → `RunError`; the agent must emit `StateSnapshot` and `MessagesSnapshot` **before** the interrupt, so a resume works whether the backend replays or checkpoints.
  - `sdks/typescript/packages/core/src/generated/schemas.ts`: `RunAgentInput = { threadId, runId, state, messages, tools, context: [{description, value}], forwardedProps, resume }`.
  - Frontend-defined tools are passed per run (`docs/concepts/tools.mdx`). State is synced by snapshot plus JSON-Patch deltas (`docs/concepts/state.mdx`).
  - Integrations include LangGraph, Mastra, Vercel AI SDK, OpenAI Agents SDK and the Claude Agent SDK (`integrations/claude-agent-sdk/{python,typescript}`). There is none for Codex or Cursor.
- **Steal.** Copy the interrupt rules nearly verbatim for Workbench checklist and verification questions, even without adopting the AG-UI transport.
- **Avoid.** Adopting AG-UI as the wire protocol. It needs an agent backend you host, and it does not reach the agents Maxence already uses.

### 1.8 agentclientprotocol/agent-client-protocol (ACP)

- **Mechanism.**
  - `docs/protocol/v1/tool-calls.mdx`: `session/request_permission` offers options of kind `allow_once | allow_always | reject_once | reject_always`. "The Agent owns remembered decisions" and should state the scope of an "always" in the option name.
  - `docs/protocol/v1/elicitation.mdx` (stabilized 2026-07-24): `elicitation/create` in form or URL mode, scoped by `sessionId` (+ `toolCallId`) or `requestId`. Unlike MCP, each mode must be declared explicitly.
  - `docs/protocol/v1/session-setup.mdx`: `session/new` passes `mcpServers`. "All Agents **MUST** support connecting to MCP servers via stdio", so the host can always hand the agent its own local MCP server. Clients "SHOULD NOT send a stdio server from workspace files or Agent output until the user has approved its exact command, arguments, and environment variable names."
  - `docs/protocol/v1/transports.mdx`: stdio is the only defined agent transport ("Agents and clients SHOULD support stdio"); Streamable HTTP / WebSocket is still an RFD.
  - `docs/protocol/v1/content.mdx`: prompts carry `text`, `image`, embedded `resource` (needs the `embeddedContext` capability) and `resource_link`. This is how a selection reaches the agent.
  - Agents in `docs/get-started/agents.mdx` include Cursor (CLI), the Claude Agent SDK via the `claude-agent-acp` adapter, Codex CLI via the `codex-acp` adapter, Gemini CLI, GitHub Copilot CLI, OpenCode, Goose and Grok Build.
  - ACP v2 reached Preview on 2026-11-20 (`docs/announcements/acp-v2-preview.mdx`).
- **Steal.** The permission-option vocabulary with explicit scope. Passing the Workbench MCP server into a hosted agent's session. Sending selected desk items as `resource_link`s (e.g. `workbench://part/U3/pin/5`).
- **Avoid.** Assuming a browser can speak it directly. Only stdio is finalized, so a Node process must spawn the agent and bridge to the page. v2 is still moving.

### 1.9 tldraw/tldraw — `templates/agent`

- **Mechanism.**
  - The agent sees typed **prompt parts** (`client/parts/*PartUtil.ts`): `SelectedShapesPartUtil` (ids of the user's selection), `ContextItemsPartUtil` (`shared/types/ContextItem.ts`: `shape | shapes | area | point`, each with `source: 'agent' | 'user'`), viewport bounds, a screenshot, user action history, and canvas lints.
  - The agent acts through typed **actions** (Zod schemas in `shared/schema/AgentActionSchemas.ts`; `client/actions/*ActionUtil.ts`).
  - Modes (`client/modes/AgentModeDefinitions.ts`) choose which parts it sees and which actions it may take.
  - `client/agent/managers/AgentLintManager.ts` computes deterministic lints (`growY-on-shape | overlapping-text | friendless-arrow`) on shapes the agent created and dedupes the ones already shown to it.
  - Provider keys live in the Worker's `.dev.vars`, never in the browser.
  - A turn is capped at 20 follow-up requests (README).
- **Steal.** Almost all of it, conceptually: selection as typed parts with stable short ids; context items tagged by who added them; deterministic lints fed back to the agent (the desk's ERC/LVS/sim results play that role); typed actions; keys on the server.
- **Avoid.** React and Cloudflare specifics, and a full screenshot on every turn when the board's state is already structured data.

### 1.10 modelcontextprotocol/ext-apps (MCP Apps)

- **Mechanism.** `specification/2026-01-26/apps.mdx`:
  - A tool declares `_meta.ui.resourceUri: "ui://…"`. The host renders that HTML in a sandboxed iframe and talks to it over postMessage JSON-RPC.
  - `ui/update-model-context` lets the view replace the context the model sees in future turns. The host may defer it to the next user message.
  - `ui/message` posts into the chat. The view can call server tools through the host.
  - Tools with `visibility: ["app"]` are hidden from the model but callable by the UI.
  - There is a Three.js example (`examples/threejs-server/`, `registerAppTool` with `_meta: { ui: { resourceUri } }`).
- **Steal.** `update-model-context` is exactly "push my current selection to the agent". `visibility: app` cleanly separates UI-only tools from model tools.
- **Avoid.** Making the in-chat iframe the main desk. Claude Code does not render MCP Apps, Codex has them behind an off-by-default flag, and a Three.js bundle inside a sandboxed iframe adds CSP and size constraints.

### 1.11 MCP-UI-Org/mcp-ui

- **Mechanism.** The README says `@mcp-ui/*` now implements the MCP Apps standard: `createUIResource` on the server, and `AppRenderer` (MCP Apps) or `UIResourceRenderer` (legacy hosts) on the client.
- **Steal.** Nothing beyond MCP Apps itself, unless the desk ever has to *host* other servers' MCP Apps.
- **Avoid.** Building on the legacy MCP-UI format.

### 1.12 assistant-ui/assistant-ui

- **Mechanism.**
  - `packages/acp/README.md`: a private, unpublished ACP v1 adapter. It speaks JSON-RPC over a **single WebSocket** as a custom transport, because ACP has finalized only stdio. Options include `mcpServers` and `permissions: "ask" | "auto-allow"`, with one `AcpClient` per session.
  - `packages/core` holds framework-agnostic runtime types. Other packages include `react-ag-ui`, `react-mcp`, `react-opencode` and `react-pi`.
  - `packages/agent-launcher` spawns the `claude` CLI with a plugin dir and skill.
- **Steal.** The bridge pattern (Node holds the stdio agent, the browser talks WebSocket) and "one client per session".
- **Avoid.** The React UI kit for a vanilla Three.js desk, and depending on a private package.

### 1.13 Supporting repos (used for support verification only)

- `openai/codex`:
  - `codex-rs/codex-mcp/src/rmcp_client.rs` (`mcp_initialize_request_params`) declares `capabilities.elicitation` and never `sampling`, and pins `ProtocolVersion::V_2025_06_18`. So by default Codex receives elicitation as a plain server-to-client `elicitation/create` request, not the 2026-07-28 `InputRequiredResult` shape that Claude Code uses on new connections. A Workbench MCP server that asks questions has to serve both shapes (normally handled by the MCP SDK's version negotiation).
  - `codex-rs/rmcp-client/src/elicitation_client_service.rs` adds OpenAI-specific `openai/form` and `openai/elicitation/create`.
  - `codex-rs/features/src/lib.rs` has `enable_mcp_apps` and `mcp_2026_07_28`, both `Stage::UnderDevelopment, default_enabled: false`. App-server clients such as the VS Code extension can declare `io.modelcontextprotocol/ui` (`codex-rs/app-server-protocol/src/protocol/common.rs`).
- `anthropics/claude-code` `CHANGELOG.md`: elicitation support with `Elicitation` / `ElicitationResult` hooks; URL mode on 2025-11-25 and 2026-07-28 connections; "MCP resource lists … skip MCP Apps UI resources". No entry mentions sampling.
- `modelcontextprotocol/modelcontextprotocol`: `docs/extensions/client-matrix.mdx`, `seps/2577-deprecate-roots-sampling-and-logging.md`, `docs/extensions/tasks/overview.mdx`.
- `humanlayer/12-factor-agents`: `content/factor-07-contact-humans-with-tools.md` (see 2.9).

## 2. Resources

1. **MCP spec 2026-07-28 — Elicitation** ([link](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)).
   - Form mode takes only flat schemas: string (formats `email | uri | date | date-time`), number/integer with min/max, boolean, single- or multi-select enums with optional titles, and defaults. No nesting.
   - The answer is `accept` (with `content`), `decline` or `cancel`; servers must handle all three.
   - Requests now travel inside `InputRequiredResult.inputRequests`, and the answer comes back as `inputResponses` on a retried request. This is stateless; the server may echo `requestState`.
   - Secrets must never go through form mode. URL mode is for them, and the client must show the full URL and get consent.
   - Clients should let users review and edit answers before sending.
2. **MCP spec 2026-07-28 — Sampling** ([link](https://modelcontextprotocol.io/specification/2026-07-28/client/sampling)).
   - "Deprecated … (SEP-2577) … New implementations SHOULD NOT adopt it; existing implementations SHOULD migrate to integrating directly with LLM provider APIs."
   - Per SEP-2577, it stays fully functional in every spec version released within one year, and each of those versions supports it for one year after its own release.
   - `includeContext: thisServer | allServers` is separately deprecated (SEP-2596).
   - A human should be able to review and edit sampling prompts.
3. **SEP-2577, "Deprecate Roots, Sampling, and Logging"** (`docs/seps/2577-deprecate-roots-sampling-and-logging.mdx`, Final).
   - The stated reasons are that sampling is complex to implement (HITL approval, model selection, tool loops), has low client adoption, and has a direct alternative (call provider APIs).
   - Wire behavior is unchanged during deprecation.
4. **MCP Apps spec 2026-01-26** (`ext-apps/specification/2026-01-26/apps.mdx`).
   - `ui://` resources rendered in a sandboxed iframe.
   - `visibility: ["model","app"]` defaults; hosts must hide `app`-only tools from the model and reject UI calls to `model`-only tools.
   - `ui/update-model-context` overwrites the previous context.
   - Display modes are inline, fullscreen and pip. External URLs were deferred from the MVP.
5. **MCP Extension Support Matrix** (`docs/extensions/client-matrix.mdx`).
   - MCP Apps: ✓ Claude web/desktop, VS Code Copilot, Goose, ChatGPT, Cursor; blank for Claude Code, OpenCode, Docker Agent.
   - Tasks: ✓ Claude Code, Claude web, Kiro.
   - Codex is not listed. The matrix is community-maintained.
6. **MCP Tasks extension** (`docs/extensions/tasks/overview.mdx`).
   - A tool call can return a durable task handle with status `working | input_required | completed | failed | cancelled`.
   - Input is provided via `tasks/update`, and the task survives reconnects. This is the standard way to make "ask now, answer later" survive a dropped connection.
7. **ACP docs** (`docs/protocol/v1/{tool-calls,elicitation,session-setup,content}.mdx`, `docs/get-started/agents.mdx`, `docs/announcements/acp-v2-preview.mdx`).
   - Permission options carry an explicit scope.
   - ACP elicitation is adapted from the MCP 2026-07-28 elicitation model but requires explicit modes.
   - The host passes MCP servers to the agent in `session/new`.
   - Cursor, Claude (adapter) and Codex (adapter) are all listed as ACP agents.
   - v2 Preview (2026-11-20) adds background work, a `paused` tool status and subagents.
8. **AG-UI docs** (`docs/concepts/{interrupts,tools,state}.mdx`).
   - Interrupt contract rules: cover all open interrupts; pending interrupts block new input; idempotent replay; `expiresAt`; state snapshot before interrupt.
   - Denial lives inside the payload; `cancelled` is a separate status.
   - The reason taxonomy has core values plus namespaced custom reasons.
9. **12-factor agents, factor 7: "Contact humans with tool calls"** (`humanlayer/12-factor-agents`).
   - `request_human_input` is an intent with `question`, `context` and `options { urgency, format: free_text | yes_no | multiple_choice, choices }`.
   - The loop saves state, notifies the human and returns. A webhook appends `response_from_human` and the loop continues.
   - Factors 5–6 pair this with unified execution/business state and launch/pause/resume.
10. **Anthropic — Reduce hallucinations** ([link](https://docs.claude.com/en/docs/test-and-evaluate/strengthen-guardrails/reduce-hallucinations)).
    - Allow "I don't know".
    - For long documents (>20k tokens), extract word-for-word quotes first and work only from them.
    - Verify each claim with a supporting quote and retract claims without one.
    - Best-of-N inconsistency signals hallucination.
    - Restrict the model to the provided documents.
11. **Anthropic — "Demystifying evals for AI agents"** (2026-01-09, [link](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)).
    - Prefer deterministic graders where possible, LLM graders where necessary, humans judiciously.
    - Calibrate LLM judges against human experts.
    - Give the judge an "Unknown" way out.
    - Use one isolated judge per rubric dimension, not one judge for everything.
    - Read transcripts. Opus 4.5 went from 42% to 95% on CORE-Bench after grading bugs and ambiguous tasks were fixed and a less constrained scaffold was used.
12. **TypeSafe — SDE cascade** ([link](https://docs.typesafe.ai/cookbooks/sde_cascade.md)).
    - A cheap model extracts; Jev asks one Noul per rule ("P(rule broken)"); escalate if any rule fires above 0.7 (a max, not a mean).
    - On 1,000 scheduling tasks, **72 of the cheap model's 74 wrong answers passed the JSON-Schema check**.
    - Jev checks cost $0.04 per 1,000 tasks.
    - Escalating the 13% most-flagged tasks reached 96.5% correct at about a quarter of the strong model's cost.
13. **TypeSafe — Double-checking citations** ([link](https://docs.typesafe.ai/cookbooks/citation_check.md)).
    - Step 1 is a plain normalized string match: a missing quote is "fabricated" and needs no model.
    - Step 2 is one `Choice` over the cited section: `supports | contradicts | says nothing`.
    - Verdicts below confidence 0.8 go to a human ("start high … as you build trust").
14. **TypeSafe — Model jaggedness** ([link](https://docs.typesafe.ai/model-jaggedness.md)).
    - Jev is weak at counting, math/numbers, date comparison, **indirection** (multi-hop questions), large irrelevant state, and generation. It can lean toward the first Choice option.
    - Advice: keep arithmetic and counting in code, filter the state, and turn extraction into a choice over candidates.
15. **EviSearch: Trustworthy Extraction and Synthesis of Clinical Trial Evidence** (arXiv 2604.14165, 2026-03, [link](https://arxiv.org/html/2604.14165)). Domain is clinical-trial tables, not datasheets, but the mechanism transfers directly.
    - Two extractors with *different access*: agent A reads the full PDF (text + page images) in one structured call; agent B runs a retrieval loop over page text. A third, reconciliation agent extracts on its own first, then adjudicates the three candidates.
    - A value is admitted only after an attribution verifier reads the cited page and answers independently. Admission is "conditioned on provenance rather than on agreement".
    - When the verifier cannot reproduce a value, it is still admitted with its quote but marked "uncorroborated" and routed to review.
    - The triage queue (disagreed or uncorroborated cells first) held 15.6% of cells and 40% of the errors, at 27% precision. Reviewing it raised accuracy from 91.70% to 95.22%; random review of the same share reached 93.00%.
    - Runs offline on open-weight models.
16. **Faithful hardware knowledge graphs from datasheets** (arXiv 2610.12762, [link](https://arxiv.org/abs/2610.12762)).
    - One-shot extraction omits specs even when the datasheet fits in context.
    - Table-aware chunking with per-property source provenance helps.
    - The LLM emits *operations* that deterministic local code applies, so values are never regenerated.
    - Property faithfulness: 98.8% vs 76.1% for the one-shot baseline (20 datasheets).
17. **Hauser & Pennekamp, "[Tool] Automatically Extracting Hardware Descriptions from PDF Technical Documentation"**, Journal of Systems Research 3(1), 2023 ([DOI 10.5070/SR33162446](https://doi.org/10.5070/sr33162446); preprint [OpenReview PDF](https://openreview.net/pdf?id=YLpU1vHVxC)). Older than the 2024–2026 window and not LLM-based; included because it is the only large measured study of pin-table extraction found.
    - Rule-based table processing matched 247,466 of 247,756 pin names and positions (99.88%) against STM32CubeMX, over 2,819 devices. Finding the right package first succeeded for 2,810 devices.
    - The **largest error source was package confusion between near-identical variants** (devices with an optional SMPS feature), then missing entries or typos in datasheet tables.
    - Manual review of the remaining issues found 12 mistakes in the datasheets and 8 in the CubeMX database: the datasheet is not always ground truth.
18. **Claude Code — MCP docs** ([link](https://code.claude.com/docs/en/mcp)).
    - Elicitation dialogs in form and URL mode; it declares `elicitation: {form: {}, url: {}}` on recent protocol connections.
    - `Elicitation` hooks can auto-answer.
    - MCP Tasks with `input_required` can be answered later via `/tasks`.
    - In `claude -p` / SDK runs, task elicitations are cancelled.
    - MCP Apps UI resources are hidden from resource lists. Sampling is not mentioned.
19. **Cursor — MCP docs** ([cursor.com/docs/context/mcp](https://cursor.com/docs/context/mcp); the URL now serves a Grok Build page from docs.grok.com).
    - Supported: Tools, Prompts, Resources, Roots, **Elicitation**, **Apps (extension)**. Sampling is not listed.
    - MCP Apps degrade gracefully: if a host cannot render the UI, the same tool still returns normal output.
20. **Cursor — ACP / headless docs** ([cursor.com/docs/cli/acp](https://cursor.com/docs/cli/acp); now served as the Grok Build "Headless & scripting" page).
    - `grok agent stdio` runs the agent as an ACP server over stdin/stdout, with a full Node client example: `initialize` → `authenticate` → `session/new` with `mcpServers` → `session/prompt` → `session/update` chunks.
    - The ACP registry (`docs/get-started/agents.mdx`) lists "Cursor" (linking to this URL) and "Grok Build" (`grok agent stdio`) as separate rows; both now resolve to the same page.
21. **TypeSafe — Pre-parsed value extraction** ([link](https://docs.typesafe.ai/cookbooks/pre_parsed_value_extraction_cookbook.md)).
    - A regex finds every candidate span, Jev picks the one the question asks for (a `Choice` whose options are the spans, plus "none of these"), and code copies it verbatim and normalizes it.
    - "Jev only chooses among spans a regex already found, so it cannot invent a value or transpose a digit."
    - Tune the finder for recall (catch every real value, accept some wrong ones); the model supplies precision.
22. **TypeSafe — Images and Models pages** ([images](https://docs.typesafe.ai/go/images.md), [models](https://docs.typesafe.ai/go/models.md)).
    - Images and Box questions are "Dreamer-ready": "aren't yet up to our standards to call ready for production". They are off by default and need the `TypeSafe-Danger-Zone-Images: true` header on each request.
    - Current model `jev-1.16.0` (24-month long-term support): text and image input; Choice, Score, Noul, Box.
    - Price is per input token only: $0.042 per million (introductory $0.021 until 2026-12-31); output is free.
    - Limits: 64k tokens per request, 32k per question (262k with an opt-in long-context header). A whole datasheet will often not fit, so send the cited page or table, not the PDF.

Also seen at abstract level only (not counted): SFgen ([alphaXiv 2607.19767](https://www.alphaxiv.org/abs/2607.19767)): multimodal-LLM symbol/footprint generation, 0% exact pin count on 41–100-pin parts per a summary (unverified, summary only). A dual-LLM plus human-arbitration workflow ([Research Square rs-10038039](https://doi.org/10.21203/rs.3.rs-10038039/v1)): disagreements go to humans, and agreed items are sampled to catch shared errors.

## 3. Mechanism comparison: "the framework uses the agent"

Support status checked on 2026-12-17 against the sources in sections 1.13 and 2. "Cursor" means the agent whose docs now live under Grok Build.

| Mechanism | What it does | Setup for a local Vite/Three.js desk | Cost and keys | Cursor | Claude Code | Codex | Fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Direct BYO key** | Desk's Node side calls Anthropic / OpenAI / TypeSafe APIs | One endpoint in the Vite dev server (or a small Node server); tools in-process | Per-token on Maxence's keys. Keys in `.env` **without** `VITE_` prefix (Vite exposes only `envPrefix` vars, default `VITE_`, to client code; checked in `vite@8.3.5` types) | n/a | n/a | n/a | **First** |
| **ACP** (desk hosts an agent) | Node spawns the agent over stdio and bridges it to the page; desk renders chat, permissions and diffs | Process management, WebSocket bridge, permission UI; pass the Workbench MCP server in `session/new` | Agent's own login or subscription; no new keys | Yes: listed in the ACP registry; its guide now serves the Grok Build page (`grok agent stdio`) | Yes, via the `claude-agent-acp` adapter (Claude Agent SDK) | Yes, via the `codex-acp` adapter | **Second** |
| **AG-UI / CopilotKit** | Your frontend ↔ an agent backend you host | Run Mastra / LangGraph / Claude-Agent-SDK adapter + client; kits are React-first | Your keys on the backend | No integration found | Not the CLI; an AG-UI adapter exists for the Claude Agent SDK | None found (OpenAI Agents SDK adapter is a different product) | Skip |
| **MCP sampling** | MCP server asks the client's LLM for a completion | — | Client's model | Not listed as supported | No mention in docs or changelog (absence, unverified) | Not declared by the MCP client | **Rule out** (deprecated 2026-07-28) |
| **MCP elicitation** | MCP server asks the *user*, through the agent's UI, for typed input | Workbench MCP tools return an `elicitation/create` request | None | Supported | Supported (form + URL, hooks; 2026-07-28 shape on new connections) | Declared, on the 2025-06-18 protocol by default; plus `openai/form` extension (per-surface UI unverified) | Fallback channel for questions and checklists |
| **MCP Apps** | Tool returns `ui://` HTML rendered inside the agent's chat; view can push context | Build a slim desk view as an MCP App; CSP/sandbox | None | Supported | Not rendered (UI resources hidden) | Behind `enable_mcp_apps` flag, off by default | Later, Cursor-only |
| *MCP Tasks* (bonus) | Durable handle; `input_required` → answer later | Server returns task results | None | Not in matrix | Supported | Not in matrix (unverified) | Optional for long debug sessions |

## 4. Cross-cutting patterns

1. **A question is a typed object; an answer is an action plus a payload.** Every mechanism has an id, a human-readable message, a response schema and sometimes an expiry. The answer distinguishes "answered" from "dismissed". Sources: MCP elicitation (`accept | decline | cancel`), ACP elicitation, AG-UI `Interrupt` + `resume.status`, LangGraph `interrupt(response_schema=…)`, Mastra `suspendSchema`/`resumeSchema`, 12-factor `request_human_input`.
2. **Pausing means persisting.** The pending question lives in durable storage keyed by thread or run, and resuming is a new call that carries the answer. Sources: LangGraph needs a checkpointer; Mastra `mastra_workflow_snapshot`; HumanLayer `approvals` rows; AG-UI requires a state snapshot before the interrupt; MCP Tasks `input_required`.
3. **Resolution is idempotent and records who answered.** The first answer wins and replays are harmless. Sources: HumanLayer `resolve.effect.ts`; AG-UI idempotency rule.
4. **Close dangling questions on purpose.** Use `expiresAt`, or deny everything pending (with a reason) when a session ends. Sources: AG-UI `expiresAt`; HumanLayer `reject-pending-approvals.ts`.
5. **A remembered decision is separate from a one-off decision and carries its scope.** Sources: ACP `allow_always` with the scope stated in the option name; HumanLayer `applied_suggestions`; Vercel per-tool approval config.
6. **Validity is derived at check time, not stored as a flag.** Source: HumanLayer recomputes "allowed" from approved rows at every tool call (`isAllowedByAppliedSuggestions`).
7. **Schema-valid is not correct.** Sources: TypeSafe cascade (72 of 74 wrong answers passed the schema); BAML flags every coercion; the TLP2355 incident (ERC and LVS clean).
8. **Decompose verification into one rule per question, and combine in code with "any fires", not an average.** Sources: TypeSafe cascade; Anthropic evals (isolated judge per dimension); Jev jaggedness (one judgment per question).
9. **Evidence first, models second.** A quote that is not in the source is caught by string matching. Claims without a supporting quote are retracted. Every value keeps page-level provenance. Sources: TypeSafe citation check; Anthropic reduce-hallucinations; EviSearch provenance-gated admission; hardware KG paper.
10. **Independent readers with different access paths, and disagreement goes to the human queue.** Agreed items are still spot-sampled, because both readers can share an error. Sources: EviSearch (40% of errors in 15.6% of cells); dual-LLM arbitration preprint; Anthropic best-of-N.
11. **The checker forms its own reading before judging the candidate.** This avoids confirming a number simply because it appears somewhere on the page. Source: EviSearch (the reconciliation agent extracts before adjudicating; the attribution verifier "answers independently").
12. **Models propose operations; deterministic code applies them to the source of truth.** Sources: hardware KG paper; tldraw typed actions; 12-factor "tools are structured outputs".
13. **Select, don't generate.** Code finds candidates (table rows, spans, package sections); the model only picks one; code copies the picked value verbatim. The model cannot invent or transpose a value. Sources: TypeSafe pre-parsed value extraction; Jev jaggedness ("turn extraction into a choice"); Vercel `Output.choice`.
14. **Selection context is typed parts assembled by the app, not prose.** Sources: tldraw `SelectedShapesPart` / `ContextItem` with `source: user | agent`; CopilotKit `{description, value}`; AG-UI `RunAgentInput.context`; MCP Apps `ui/update-model-context`; ACP `resource_link`.
15. **Deterministic lints flow back to the agent, deduplicated.** Source: tldraw `AgentLintManager`. ERC, LVS and simulator results are the Workbench's equivalent.
16. **Keys stay on the server, and secrets never go through form prompts.** Sources: tldraw worker `.dev.vars`; MCP and ACP elicitation rules; TypeSafe skill ("Keep API keys on the server"); Vite `envPrefix`.
17. **Give judges and humans an "unsettled / unknown" outcome.** Sources: Jev's 0.3–0.7 band as its own truth-table row; Anthropic's "Unknown" way out; the citation check's "says nothing" option.

## 5. Implications for the Hardware Workbench

### 5.1 Where verification has to sit

The netlist was internally consistent. The bad fact was an *input*: which chip pin lands on which DIP leg after a 6-pin SO-6 part is placed on an 8-pad SOIC-8 breakout. That map comes from three separate sources:

- the chip datasheet's pin table,
- the breakout's own pad → leg wiring (BOB-13655 documentation, schematic or a continuity measurement — not the TLP2355 datasheet),
- a placement choice (orientation and offset).

Only the first is "on the datasheet". So the verification session must treat all three as separately evidenced facts. The composed map must be *computed* by code from them, never typed by the agent, and shown on the 3D breadboard as "VCC lands on leg 3", or whatever the computation gives, before anything is powered.

### 5.2 Datasheet verification flows, simplest to richest

**Flow A — Cite, check, lock (no extra models). Recommended starting point.**

1. *Harnessed retrieval.* The agent writes each fact as an atom (one pin's function, the package, the pin-1 corner, one breakout pad → leg) with a citation: document sha256, page, verbatim quote or table row, and an optional crop box.
2. *Deterministic checks in code:*
   - the quote exists in the page text (normalized match), otherwise the atom is "fabricated";
   - pin count equals the package's pin count;
   - pin numbers are unique;
   - the cited package matches the ordered part number's package, since package confusion was the main error in the STM32 study;
   - the composed chip → pad → leg map is one-to-one and leaves no used pin on an unconnected pad;
   - the circuit YAML's pin names equal the composed map.
3. *Verification session in the desk.* The part and breakout appear in 3D with every pin and leg labeled by its claimed function. Clicking a pin opens an evidence popover (page crop + quote). Maxence locks atoms one by one or in groups ("lock all 6 pins"). Breakout atoms are verified from the breakout schematic or from a bench continuity checklist (see 5.5).
4. Locks are recorded with value and evidence hashes; any edit makes them stale (see 5.4).

**Flow B — A, plus a Jev screen (one cheap TypeSafe request per part, run after harnessed retrieval).**

Jev fit: **yes** for per-atom yes/no judgments and for picking among candidates that code found, against supplied page text ("where is it in this image" only as an experiment while Box is "Dreamer-ready"). **No** for producing the pin table or composing the map: that is generation plus multi-hop indirection plus counting, all listed as weak spots in the jaggedness docs.

One request per part, with the cited page *text* as state (the pin table page and the ordering-information page, not the whole PDF: the per-question limit is 32k tokens):

- One Noul per atom: "Does the pin table in `page` assign pin 5 to Vo?"
- Select, don't generate, for the package variant: code lists the package/variant sections it found in the text (e.g. every heading or table caption that names a package); one `Choice` asks "Which of these sections describes the package of the ordered part `part_number`?", paired with a companion Noul "Does `page` describe the package of `part_number` at all?". This targets the top error in the STM32 study (package confusion) without letting the model write any value.
- Optional, prototype only: a Box "Where is the pin-1 marker in `package_drawing`?" with a companion Noul, then code compares the box corner with the claimed orientation. TypeSafe labels images and Box "Dreamer-ready" (not production, header-gated), so treat this as an experiment and keep pin-1 a human check.

Code applies the TypeSafe-recommended starting thresholds of 0.7 and 0.3, and the band in between gets an "unsettled" badge. The results order the human queue (flagged atoms first) and appear as badges. They **never lock**. Log the exact request payload so any verdict can be rerun. Cost estimate (not measured): a ~10k-token state with 20 questions is ~$0.0005 per part at the $0.042-per-million standard rate, so cost is not a design constraint.

**Flow C — Two readers plus bench evidence (for parts that can burn: optocouplers, regulators, anything mapped through an adapter).**

- Add a second, independent extraction with a different access path. For example, the agent's text-layer retrieval vs a vision model on rendered pages, or a deterministic table parser when the PDF has a clean table.
- A reconciler compares field by field. Disagreements and uncorroborated atoms go first, and a few agreed atoms are sampled.
- The reconciler makes its own reading of the cited page before it sees the candidates (EviSearch).
- Before insertion, require bench evidence: continuity pad → leg on the empty breakout, then voltage checks after insertion.
- Lock rule for this class (advisory until Maxence decides to enforce): a human lock **plus** either two-reader agreement or a bench measurement.

| Check | Best tool | Why |
| --- | --- | --- |
| Pin count, uniqueness, package match, composed-map consistency, rails | Code | Exact and free |
| Quote exists in the source | Code (normalized string match) | Fabrications need no model |
| "Does this row say pin N = function F?" | Jev Noul, one per atom | One-hop judgment against evidence, calibrated, cents |
| "Which section is the ordered part's package?" | Jev Choice over code-found sections + companion Noul | Variant confusion is the top real-world error; picking cannot invent a value |
| Pin-1 marker location | Human, from the drawing crop (Jev Box only as an experiment) | Box and image input are "Dreamer-ready", not production |
| Extract the pin table | Agent LLM or deterministic table parser | Jev does not generate |
| Second opinion | Different LLM or different access path | Errors must be uncorrelated |
| Breakout pad → leg | Breakout docs + bench continuity | Not on the chip datasheet |
| Acceptance | Human lock | Accountability, and it calibrates the rest |

### 5.3 How each piece fits together without a Compare screen

There is no side-by-side screen. Evidence appears inline: hovering a pin shows the cited crop and quote, and a status glyph on the pin shows one of:

- unverified,
- checked (code and Jev passed),
- locked,
- stale (a broken lock).

A "verification session" is just a filtered queue of atoms for one part or subcircuit, ordered by flags, which Maxence walks with one key to lock and one to flag.

### 5.4 Lock and unlock semantics

None of the inspected code implements "invalidate the approval when its evidence changes". This is a floor, not a full search. Recommended semantics, assembled from the patterns above:

- A lock is an **append-only event**: fact id, value hash, evidence hashes (document sha256 + page + quote or box), who locked it, method (`eye | bench | jev-assisted | two-reader`), time, and an optional note.
- "Is it locked?" is **computed on read**, as in HumanLayer: the latest lock event's hashes must equal the current value and evidence hashes. Otherwise the fact shows **stale**, and dependents show stale too.
- **Derived facts** (the composed pin map, the netlist's pin names) are locked only while all their inputs are locked and re-running the derivation gives the same hash. A new datasheet revision or a different breakout invalidates downstream facts automatically.
- **Unlock** is an explicit event with a reason; nothing is ever deleted. A remembered rule ("trust resistor values from this distributor") would be a separate, scoped record (ACP and HumanLayer pattern), and is deferred.
- **No bans now.** Locks are signals in the UI and in MCP tool results ("3 of 6 pins locked, 1 stale"). Enforcement later can be a single gate: steps like "order" or "apply power" require `locked` on the facts they consume.

### 5.5 Agent-generated debug checklists

- **Shape.** The agent calls a Workbench tool to start a checklist for a goal ("LED D2 does not light").
  - Each step names probe points as netlist references (so the desk highlights where the red and black probes go), a measurement kind (continuity, voltage, resistance, observation), an expected value or range, and an answer type.
  - Steps are append-only. The agent adds follow-ups based on answers and never edits answered steps.
  - Pass/fail against the expected range is computed in code, not by the agent. Where the simulator can compute the same probe pair, show "simulated vs measured" side by side in the multimeter panel. This is a cheap, strong signal unique to this Workbench.
- **Answering.** The source of truth is SQLite. Answers can arrive from two channels, and the first answer wins (idempotent, as in HumanLayer and AG-UI):
  1. The desk's multimeter panel. This is the primary channel.
  2. MCP elicitation, used when Maxence is in the agent's chat without the desk. The flat number/enum/boolean schema fits a measurement exactly.
- **Waiting.** The agent should not block on one long tool call. Use a short `wait` tool that returns "still pending (n open)". Claude Code can use MCP Tasks (`input_required`) for long sessions.
- **Lifecycle.**
  - Statuses: pending, answered, skipped, cancelled, expired.
  - "Cancelled" (dismissed) is distinct from a "can't measure" answer.
  - Open steps are closed with a reason when the session ends.
  - Pending steps block a new checklist on the same goal (the AG-UI rule).
- **Verification reuse.** The bench continuity steps in Flow C are this same mechanism. A passed continuity step is evidence that can lock a breakout atom.

### 5.6 In-app chat with selection context: what to build first

**Pick: direct BYO-key chat served by the Vite/Node side, plus selection published to SQLite for external agents.**

- The desk sends typed parts with stable short ids (tldraw pattern):
  - selected items (parts, pins, nets, holes, wires) with their lock status;
  - the facts and evidence ids behind them;
  - the current simulator/multimeter state;
  - the open checklist;
  - recent user actions;
  - an optional screenshot.
- The model gets the same tool registry the MCP server exposes, plus desk-only tools (highlight, select, open evidence). That is MCP Apps' `visibility: app` idea, applied in-process.
- Keys live in `.env` on the Node side; Anthropic, OpenAI and TypeSafe are all just providers.
- This matches the MCP maintainers' own advice when deprecating sampling: integrate directly with provider APIs.
- Publishing the current selection to SQLite (readable through an MCP tool such as "what is selected in the desk") gives Cursor, Claude Code and Codex selection context today, with no new protocol.

**Second: ACP hosting.**

- A Node process spawns `claude-agent-acp`, `codex-acp` or `grok agent stdio` and bridges it over WebSocket, as in `@assistant-ui/acp`.
- The Workbench MCP server is passed in `session/new`, and selection goes in as `resource_link` content.
- The desk renders `session/request_permission` with the four scoped options.
- Prefer ACP v1 until v2 leaves Preview.

**Not now:**

- MCP sampling: deprecated and unsupported by all three agents.
- AG-UI / CopilotKit: React, needs an agent backend you run, and does not reach these agents.
- MCP Apps: optional later, for a "show this subcircuit" view inside Cursor's chat. Claude Code and Codex will not render it, but the tool still returns normal output there.

### 5.7 Storage, big picture

Keep it SQLite-friendly with JSON columns:

- **sessions**: kind = verification, debug or chat.
- **asks**: questions and checklist steps, with a typed answer schema, status and expiry.
- **answers**: payload, actor, channel (desk, elicitation or chat).
- **facts / atoms**: subject, predicate, value, the run that produced them.
- **evidence**: document sha256, page, quote or box, crop path.
- **checks**: deterministic, Jev and LLM verdicts, with model and version, probabilities, and the exact request payload.
- **lock events**: append-only.
- **events**: an append-only log tying it all together (12-factor "unify execution and business state").

Store the exact payload of every model call so any verdict can be replayed (TypeSafe skill). Mastra's single `snapshot jsonb` per run and LangGraph's `checkpoints` + `writes` split are the two reference shapes.

## 6. Open questions

1. Is a human lock always required, or may some low-risk atoms (resistor values, LED color) count as accepted after deterministic checks plus Jev plus two-reader agreement?
2. Where does page evidence come from: the PDF text layer, rendered page images, or both? This sets whether Jev gets text, crops or both, and whether a deterministic table parser is worth building for common vendors. While Jev's image input is "Dreamer-ready", the text layer is the only production path for Jev; scanned or image-only datasheets fall back to a vision LLM plus the human.
3. Should bench measurements be a first-class evidence type that can lock facts? Recommended yes for breakouts and adapters.
4. Which agent to host over ACP first, and whether to pin ACP v1 while v2 is in Preview. The Claude and Codex adapters are wrappers, not the vendors' own ACP servers.
5. TypeSafe probing: does Maxence approve sending datasheet pages (public) and project pin tables to the live API, and what is the experiment budget? Per the skill, `TYPESAFE_API_KEY` must be present in the project `.env` before any test.
6. Should elicitation ever be the primary answer channel, or only a fallback when the desk is closed?
7. Is "desk inside the agent chat" (MCP Apps) worth building given that only Cursor renders it today, and Codex only behind a flag?
8. How should a lock survive a datasheet revision that leaves the cited row unchanged? Either re-verify automatically when the quote still matches verbatim, or always mark stale.
