# Agent Note: RedEDA project-agent ownership and interaction routing

Status: proposed

English | [中文](2026-12-11-rededa-project-agent-ownership-and-interaction-routing.zh.md)

## Problem

RedAgent currently treats a RedEDA engineering child as a narrow action executor. The controller launches or opens RedEDA, assigns one action, limits the child to that action's tools, and receives questions that the child cannot ask the user directly. The nominal autonomous mode removes some approvals but retains controller-owned launch, action-scoped authority, and controller-mediated interaction.

The intended product gives each engineering child durable responsibility for one project and one RedEDA instance. Autonomous and restricted operation require the same RedEDA capabilities; they differ only in how a child obtains a user decision. The controller must supervise projects and agents without becoming the routine execution or conversation path.

## Proposal

### Project ownership and lifecycle

The controller creates one continuable engineering subagent for each RedEDA project before any editor launch. The assignment identifies whether to create or open the project, its path or name, the user's original objective, confirmed background and constraints, acceptance criteria, and unresolved questions.

The engineering subagent owns the project, launches and verifies its RedEDA instance, and binds every editor operation to that verified design identity. One project has at most one owning engineering subagent and one managed RedEDA instance. The controller cannot launch or edit that project through a parallel path.

The engineering subagent remains active after a task completes and waits for follow-up work in the same conversation. Only an explicit user close ends the continuing conversation, closes the managed instance, and releases project ownership. A controller interruption stops new work but does not silently transfer ownership.

A host-only RedEDA domain opened through `ctx.storageDomain` records project ownership, global interaction mode, assignment state, managed-instance state, and pending restricted questions. The named, versioned domain is independent of Session conversation logs and validates every stored record against its schema when it opens. Process-local handles remain runtime state and are reacquired by verified project identity after restart. The formal integration does not append experimental plugin records or derive this state from a Session projection.

### Assignment and skill access

An assignment transfers the complete project task rather than one atomic action. It contains:

- the create or open request and project identity;
- the user's objective and original wording;
- confirmed background, constraints, and acceptance criteria;
- unresolved questions that the child must answer before dependent work;
- the controller identity used for supervision and restricted question routing.

Every engineering subagent can discover the complete installed RedEDA skill catalog for its bound project. Skill bodies load on demand so the model receives only the instructions needed for the current work. The child may select and sequence multiple skills without a new controller assignment.

Tool authorization remains domain-scoped. The child receives package-declared RedEDA operations, the project launch and binding operations, and project-scoped file access. It does not receive unrestricted host tools or authority over another project. The global interaction mode never changes this tool set.

### Interaction routing

One global interaction mode belongs to the controller's subagent tree and applies to every RedEDA engineering child. This mode is distinct from sandbox and tool permission configuration.

In autonomous mode, the user continues project work in the engineering subagent conversation. The child asks the user directly when it needs a decision, clarification, or additional authorization. The controller does not receive or mirror routine conversation.

In restricted mode, the child emits a structured question request to the controller and pauses only work that depends on the answer. The request carries a unique identity, the child and project identities, the exact question, available choices when present, and the blocked operation or decision. The controller presents that question to the user without answering or materially rewriting it, then returns the selected answer to the same child under the request identity.

Normal RedEDA operations do not require per-step controller approval in either mode. A mode change affects questions created after the change; an in-flight question retains the route selected when it was created.

### Supervision and control

The controller's status tool reads a structured operational view from the RedEDA domain service instead of receiving child transcripts. The view reports engineering subagent lifecycle, RedEDA instance state, current task phase, waiting-for-answer state, and actionable failures. It never includes assignment or task text, question text or choices, tool arguments, or transcript content.

The controller may list, pause, interrupt, resume, reassign, or explicitly close an owned project agent. It may not execute the child's editor tools, impersonate the child in its conversation, or infer project identity from a foreground window, process port, or file name.

The host uses the existing subagent, tool, storage-domain, and interaction extension points described in [the architecture](../../../../docs/architecture.md). This proposal does not require an agent-loop change.

### Failure and recovery

A failed launch remains the child's failure; the controller reports the status but does not launch RedEDA as a fallback. A design-identity mismatch stops editor operations. A disconnected instance permits bounded reconnection attempts, but no write with an unknown outcome is replayed automatically.

If an engineering subagent stops unexpectedly, the host restores the same durable child Session and project ownership instead of creating a second owner. After a controller restart, the host reopens the RedEDA domain, validates its schema and version, and cross-validates every restored project's identity, owning child identity, and controller identity before treating the record as operable. It then verifies any live editor instance before exposing tools.

Restricted-mode questions remain pending while the controller is unavailable. Autonomous-mode questions may block dependent work while independent work continues. Forced termination records an unknown instance state when the host cannot confirm that RedEDA closed.

## Alternatives considered

**Keep controller-owned RedEDA launch and patch child permissions.** This requires less code movement, but it preserves two owners for one project: the controller owns launch and instance lifecycle while the child owns engineering work. Recovery, direct child conversation, and multi-instance monitoring remain ambiguous.

**Keep one-action assignments and broaden the autonomous allowlist.** This still makes the controller choose every next business action and prevents the project agent from sequencing the installed skill catalog as one engineering task.

**Represent every project as an Agent Team task.** The task board can coordinate work, but it does not own a persistent application instance or the one-project-to-one-agent lifecycle. Adding Team state would duplicate rather than replace project ownership and interaction routing.

**Persist ownership in experimental Session plugin records and fold a Host projection.** Plugin records are tied to conversation persistence and carry best-effort experimental retention, while project ownership is Host product state with its own version and validation requirements. A formal `ctx.storageDomain` domain keeps this state independent of the transcript and refuses to open when stored records are invalid.

## Acceptance criteria

- A controller can create or open a project by creating one engineering subagent and sending one complete assignment; the child launches and binds RedEDA.
- The controller has no RedEDA editor or launch path for a project owned by a child.
- One engineering subagent can use multiple installed RedEDA skills without a new action assignment.
- Autonomous and restricted modes expose the same RedEDA tools and project-scoped file permissions.
- An autonomous child asks the user in its own conversation without a controller relay.
- A restricted child sends a uniquely identified question through the controller and resumes only from the matching answer.
- The controller receives lifecycle, instance, task phase, wait, and failure status without receiving task text, question text, or routine child conversation.
- Completed project agents and RedEDA instances remain available until the user explicitly closes them.
- Restart and disconnect recovery preserve one owner, verify design identity, and never replay an unknown write.
- Focused unit, integration, recorded-Session snapshot, and recovery coverage exercises both interaction routes and the shared capability set.

## Risks

- Moving launch authority into a child requires the host to expose a narrowly scoped native-launch operation without granting unrelated process access.
- Persisted ownership and live process discovery can disagree after a crash; recovery must prefer verified project identity and report unknown state instead of guessing.
- A global mode change can race with a pending question; pinning each question's route at creation prevents split delivery.
- The status operational view can become a transcript side channel if it includes task text, question text, choices, tool arguments, or conversation content; it must retain only operational state and actionable failure details.
- Existing controller-launched project Sessions require an explicit upgrade and verification path rather than an implicit mixed-ownership fallback.
