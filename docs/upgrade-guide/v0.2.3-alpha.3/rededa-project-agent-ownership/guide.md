---
kind: upgrade-guide
description: "The RedEDA project host now requires durable project-agent state and refuses to adopt sessions without exact ownership verification."
---

# RedEDA project agents require durable ownership state

English | [中文](guide.zh.md)

## Change

The repository-local `redagent-redpcb-host` now requires `ctx.storageDomain`. Missing storage, an incompatible domain version, or invalid `rededa_project_agents` data prevents orchestration tools from registering; the read-only inspector can still load.

`rededa_project` now persists the complete assignment and creates or resumes one durable child. It no longer launches RedEDA. The child calls `rededa_project_instance`, which verifies ownership, workspace, sandbox, file state, document identity, and binding. After Host restart, only this verification tool is available until those identities match; skills, questions, bindings, and writes remain unavailable. Existing controller-launched or standalone sessions are not adopted. Unknown native outcomes cannot be retried automatically.

Managed children list and read the complete enabled skill catalog and directly execute package-declared editor capabilities. `rededa_assign_action` and `rededa_approve_write` are removed from this flow. Standalone design sessions retain their own approvals.

`rededa_ask_user` asks in the child in autonomous mode. Restricted mode durably records the question and answer around controller delivery. Retrying identical content after delivery failure reuses the question ID; receivers deduplicate by that ID. Mode changes affect later questions only.

`rededa_project_status` reports redacted ownership, agent, assignment, instance, binding, waiting, and failure state. Each child run records `working`, then `completed`, `interrupted`, or `failed`. There is no explicit close-and-release operation; closing the editor does not release durable ownership.

## Migration

1. Keep `storage`, one backend such as `storage-json`, and `storage-domain` before `redagent-redpcb-host`, or provide equivalent `ctx.storageDomain`.
2. Update the bundle files and dependencies for `project-state.js`, `project-instance-tool.js`, `skill-catalog.js`, and `zod`. Restore `defaultInteractionMode`, `user-questions.config.allowDelegated`, and managed-child checks in `business-policy.js`, `binding.js`, and `index.js`.
3. Restart with the same `DSH_HOME`. Submit a fresh complete task through `rededa_project`; do not reuse controller-launched or standalone sessions. Confirm the child first receives `rededa_project_instance`, reaches `ready`, then regains skills and editor capabilities. Remove prompts that call the retired action or approval tools.
4. For `unknown` launch state, inspect the editor and target file before using recovery controls. Do not relaunch or create a replacement child.
5. Test restricted question and answer delivery failure; retries must retain the ID and persisted answer.
6. Run `node --test integrations/redpcb-host/tests/*.test.mjs integrations/redpcb-host/*.test.mjs` and `pnpm run test:snapshot snapshots/session/headless.snapshot.ts -t rededa-project-agent`.
