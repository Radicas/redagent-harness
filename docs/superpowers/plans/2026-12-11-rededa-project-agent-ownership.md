# RedEDA Project-Agent Ownership Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

English | [中文](2026-12-11-rededa-project-agent-ownership.zh.md)

**Goal:** Make one durable RedEDA engineering subagent own one project and editor instance, with autonomous and restricted modes differing only in question routing.

**Architecture:** The controller creates or resumes a continuable project child before launch and sends one complete assignment. A child-only launch tool verifies that the requested design hashes to the child identity before starting RedEDA. A host-only, versioned `ctx.storageDomain` domain keeps interaction mode, assignment, instance state, and pending restricted questions outside Session conversation logs; reopen validates stored schemas and cross-validates project, child, and controller identities. The controller reads an operational view without receiving task text, question text, or the child transcript.

**Tech Stack:** Cordis plugins, DeepSeek Harness subagents and `ctx.storageDomain`, Node.js ESM, `node:test`, Vitest, YAML profile patches.

---

### Task 1: Permit explicitly configured delegated questions

**Files:**
- Modify: `packages/interaction/user-questions/src/index.ts`
- Modify: `packages/interaction/user-questions/tests/user-questions.spec.ts`
- Modify: `packages/interaction/user-questions/README.md`
- Modify: `packages/interaction/user-questions/README.zh.md`
- Modify: `packages/interaction/user-questions/README.i18n.yaml`
- Modify: `integrations/redpcb-host/cordis.patch.yml`

- [x] **Step 1: Write a failing service test**

Add a test that composes `UserQuestionService` with `{ allowDelegated: true }`, registers a live `origin: 'subagent'` agent, and verifies that `ask()` reaches the answerer. Retain the existing default test that expects `DELEGATED_CALLER`.

- [x] **Step 2: Run the focused test and verify RED**

Run: `pnpm exec vitest run packages/interaction/user-questions/tests/user-questions.spec.ts`

Expected: the configured delegated-caller test fails with `DELEGATED_CALLER`.

- [x] **Step 3: Implement the narrow config**

Add `Config { allowDelegated?: boolean }`, default it to `false`, store it in the service, and change the live-caller check to reject `origin: 'subagent'` only when the flag is false. Do not change liveness, timed-question, approval-intent, or answer authorization rules.

- [x] **Step 4: Enable the capability only in the RedAgent patch**

Patch the existing `user-questions` row with `allowDelegated: true`. The RedEDA host will still hide the ordinary `ask_user_question` tool from managed children and expose its own mode-aware question tool.

- [x] **Step 5: Update the package README pair and verify GREEN**

Document the opt-in and its security consequence, re-record the pair, then rerun the focused Vitest file.

- [x] **Step 6: Commit**

Commit message: `feat(user-questions): allow configured delegated callers`

### Task 2: Persist and reopen RedEDA domain state

**Files:**
- Create: `integrations/redpcb-host/project-state.js`
- Create: `integrations/redpcb-host/tests/project-state.test.mjs`
- Modify: `integrations/redpcb-host/index.js`
- Modify: `integrations/redpcb-host/package.json`
- Modify: `integrations/redpcb-host/cordis.patch.yml`
- Modify: `integrations/redpcb-host/README.md`
- Modify: `REDEDA-CUSTOMIZATION.md`

- [x] **Step 1: Write failing domain persistence and reopen tests**

Use a real configured storage backend across two host lifecycles to cover:

- the configured default mode and a later persisted mode survive reopen;
- one project assignment retains the verified design path, owning child identity, and controller identity;
- instance phase, failure code, and a pending restricted question survive reopen without Session events or conversation-log records;
- schema-invalid stored data and an incompatible domain version reject open before state is available;
- restored records remain inoperable until project, child, and controller identities all cross-validate;
- the status operational view omits task text, question text and choices, tool arguments, and transcript content.

- [x] **Step 2: Run the focused test and verify RED**

Run: `node --test integrations/redpcb-host/tests/project-state.test.mjs`

Expected: module-not-found for `project-state.js`.

- [x] **Step 3: Implement formal host-only domain storage**

Define a named, versioned, schema-validated RedEDA domain and open it through `ctx.storageDomain`. Keep this state independent of Session conversation logs, expose domain service methods plus a status-only operational view, and cross-validate project, child, and controller identities after reopen. The domain is the sole persistence owner; no copy enters the Session conversation log.

- [x] **Step 4: Verify GREEN and commit**

Run the focused test, then commit with: `feat(rededa): persist project ownership state`

### Task 3: Create the project child before launch and let it own RedEDA

**Files:**
- Modify: `integrations/redpcb-host/project-agent.js`
- Modify: `integrations/redpcb-host/project-tool.js`
- Create: `integrations/redpcb-host/project-instance-tool.js`
- Modify: `integrations/redpcb-host/business-policy.js`
- Modify: `integrations/redpcb-host/index.js`
- Modify: `integrations/redpcb-host/tests/project-agent.test.mjs`
- Modify: `integrations/redpcb-host/project-tool.test.mjs`
- Create: `integrations/redpcb-host/tests/project-instance-tool.test.mjs`

- [x] **Step 1: Write failing ownership tests**

Assert that `rededa_project` validates the request, creates or resumes the durable child, records the assignment, and performs no launcher or reservation call. Assert that fresh handoff text instructs the child to call the child-only launch tool and does not tell it to wait idle.

- [x] **Step 2: Write failing child-launch tests**

Assert that the child-only tool rejects controllers, unrelated children, wrong design hashes, wrong directories, unsupported platforms, and insufficient sandbox mode before native work. Assert that a valid managed child reserves, launches, verifies the exact document, waits for binding, and records `launching`, `ready`, or a structured failure without automatically retrying an unknown outcome.

- [x] **Step 3: Run the three focused files and verify RED**

Run: `node --test integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/project-tool.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs`

- [x] **Step 4: Implement the child-owned launch path**

Move `launch`, reservation, exact-file checks, and binding readiness from the controller tool to `rededa_project_instance`. The tool accepts the assigned action and path but trusts them only after `rededaDesignIdentity(path).id === exec.agent.id` and the derived directory matches the child workspace. Reject legacy ordinary Sessions instead of silently adopting them.

- [x] **Step 5: Verify GREEN and commit**

Commit message: `feat(rededa): move project launch to owning child`

### Task 4: Give every project child the complete domain skill and editor capability set

**Files:**
- Create: `integrations/redpcb-host/skill-catalog.js`
- Create: `integrations/redpcb-host/tests/skill-catalog.test.mjs`
- Modify: `integrations/redpcb-host/binding.js`
- Modify: `integrations/redpcb-host/business-policy.js`
- Modify: `integrations/redpcb-host/index.js`
- Modify: `integrations/redpcb-host/tests/binding.test.mjs`
- Modify: `integrations/redpcb-host/tests/business-policy.test.mjs`
- Modify: `integrations/redpcb-host/tests/action-handoff.test.mjs`

- [x] **Step 1: Write failing catalog and capability tests**

Assert that every managed child receives the same `rededa_list_skills`, `rededa_read_skill`, RedEDA query, launch, and bound editor definitions in both interaction modes. The enabled catalog includes all product actions and includes development actions only when configured. Reading one body does not narrow later tools.

- [x] **Step 2: Write failing no-controller-approval tests**

Assert that a package-declared write runs from the managed child without `rededa_approve_write`, a delegated write proposal, or an action assignment. Retain binding-change, design-identity, cancellation, and unknown-outcome protections.

- [x] **Step 3: Run the focused host tests and verify RED**

Run: `node --test integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/action-handoff.test.mjs`

- [x] **Step 4: Implement full project-scoped capability access**

Replace action-scoped handoffs with catalog listing and on-demand body reads. Remove `actionScope` filtering and per-write controller authorization for managed project children. Keep the controller unable to call launch or editor tools and keep unrelated host tools denied.

- [x] **Step 5: Verify GREEN and commit**

Commit message: `feat(rededa): give project agents full domain capabilities`

### Task 5: Route autonomous and restricted questions through one child tool

**Files:**
- Create: `integrations/redpcb-host/interaction-router.js`
- Create: `integrations/redpcb-host/tests/interaction-router.test.mjs`
- Modify: `integrations/redpcb-host/business-policy.js`
- Modify: `integrations/redpcb-host/index.js`
- Modify: `rededa_bussiness_package/主控Agent/skill.md`

- [x] **Step 1: Write failing interaction tests**

Cover:

- autonomous mode calls `ctx.userQuestions.ask()` with the child as owner and never messages the controller;
- restricted mode records a unique pending id, sends the exact question and choices to the owning controller, returns pending to the child, and does not ask in the child UI;
- only the owning controller can answer, the answer id must match, and the answer is sent to the same child;
- a mode change affects later questions only;
- both modes expose the same project tool definitions.

- [x] **Step 2: Run the focused test and verify RED**

Run: `node --test integrations/redpcb-host/tests/interaction-router.test.mjs`

- [x] **Step 3: Implement mode and relay tools**

Expose root-only `rededa_set_interaction_mode` and `rededa_answer_question`, plus child-only `rededa_ask_user`. Always deny the generic `ask_user_question` tool to managed RedEDA children. In restricted mode, the controller prompt must relay the exact question through its own `ask_user_question` tool and return the selected answer through `rededa_answer_question`.

- [x] **Step 4: Verify GREEN and commit**

Commit message: `feat(rededa): route project questions by global mode`

### Task 6: Add structured monitoring and retire the old controller workflow

**Files:**
- Create: `integrations/redpcb-host/project-status-tool.js`
- Create: `integrations/redpcb-host/tests/project-status-tool.test.mjs`
- Modify: `integrations/redpcb-host/index.js`
- Modify: `integrations/redpcb-host/business-policy.js`
- Remove or stop exporting: `integrations/redpcb-host/action-handoff.js`
- Remove or stop exporting: `integrations/redpcb-host/controller-approval.js`
- Remove or stop exporting: `integrations/redpcb-host/write-proposals.js`
- Modify obsolete tests under: `integrations/redpcb-host/tests/`

- [x] **Step 1: Write failing monitoring tests**

Assert that the controller can list each owned child with agent lifecycle, assignment state, instance/binding state, waiting state, and failure code, but no task text, question text, tool arguments, or transcript content. Assert that stale or conflicting ownership is reported rather than repaired by launching a second instance.

- [x] **Step 2: Run the focused test and verify RED**

Run: `node --test integrations/redpcb-host/tests/project-status-tool.test.mjs`

- [x] **Step 3: Implement status-only supervision**

Read the domain service's operational view and binding descriptions. Keep generic adjacent-agent messaging and interruption available only for catalogued owned children. Remove the old `rededa_assign_action` and `rededa_approve_write` registrations and their runtime stores.

- [x] **Step 4: Verify GREEN and commit**

Commit message: `feat(rededa): add project supervision status`

### Task 7: Update user-visible documentation, upgrade guidance, and snapshots

**Files:**
- Modify: `integrations/redpcb-host/README.md`
- Modify: `rededa_bussiness_package/AGENTS.md`
- Modify: `rededa_bussiness_package/主控Agent/skill.md`
- Modify: `rededa_bussiness_package/主控Agent/development.md`
- Modify: `REDEDA-CUSTOMIZATION.md`
- Modify: `docs/rededa/cordis.patch.yml`
- Create: `docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.md`
- Create: `docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.zh.md`
- Create: `docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.i18n.yaml`
- Update: relevant keyless recorded-Session snapshot owner

- [x] **Step 1: Rewrite current-state instructions**

Document child-owned launch, persistent project ownership, full skill access, autonomous and restricted question routes, controller monitoring, failure handling, and explicit close limitations. Remove instructions for per-action assignment and per-write controller approval.

- [x] **Step 2: Record the breaking migration**

Explain that existing controller-launched or legacy standalone project Sessions are not silently adopted. Migration requires reopening through a fresh controller-owned project child, selecting the interaction mode, and verifying child launch, exact design identity, status, and question routing.

- [x] **Step 3: Update the keyless snapshot**

Add a scenario that records one project assignment, child-owned launch result, autonomous question, restricted relay, matching answer, and status output without routine child transcript mirroring.

- [x] **Step 4: Run focused verification**

Run:

```powershell
node --test integrations/redpcb-host/tests/*.test.mjs integrations/redpcb-host/*.test.mjs
pnpm exec vitest run packages/interaction/user-questions/tests/user-questions.spec.ts
pnpm run build:artifacts
pnpm run build:check
pnpm run test:snapshot snapshots/session/headless.snapshot.ts -t rededa-project-agent
pnpm run verify-upgrade-guides
pnpm run verify-translation-pairing docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.md packages/interaction/user-questions/README.md docs/superpowers/plans/2026-12-11-rededa-project-agent-ownership.md
pnpm run test:docs
git diff --check
```

- [x] **Step 5: Self-review and final commit**

Review against `docs/core-guidelines/README.md`, confirm no `vendor/` changes, and commit with: `docs(rededa): document project-agent ownership migration`
