---
kind: upgrade-guide
description: "The RedEDA project host now requires durable project-agent state and refuses to adopt existing sessions without exact ownership verification."
---

# RedEDA project agents require durable ownership state

English | [中文](guide.zh.md)

## Change

The repository-local `redagent-redpcb-host` bundle previously activated project orchestration without a durable RedEDA ownership store. It now requires the base profile's `ctx.storageDomain`, opens the versioned `rededa_project_agents` domain, and validates every persisted controller and project record when the host starts. A missing storage service, an incompatible domain version, or an invalid record prevents project orchestration tools from registering; the independent read-only `pcb_current_design` inspector can still load.

The bundle also adds `defaultInteractionMode`, whose accepted values are `autonomous` and `restricted`. Restored project records are not writable until the host verifies the exact project ID, child Agent session ID, controller session ID, design path, and workspace path. Existing controller-launched or standalone design sessions are not silently adopted as managed project Agents.

`rededa_project` no longer reserves a window or launches RedEDA from the controller. It persists the complete assignment, creates or resumes the exact durable project child, and returns `status: "assigned"`. The child must call its private `rededa_project_instance` tool, which verifies ownership, workspace, sandbox, file state, the launched document, and MCP binding before recording `ready`. An uncertain native outcome is recorded as `unknown`, and the launch tool refuses an automatic retry.

Managed project children no longer receive actions through `rededa_assign_action`, and package-declared editor writes no longer wait for `rededa_approve_write`. Each child lists enabled skills with `rededa_list_skills`, reads any body with `rededa_read_skill`, and combines them for the assignment. Development skills require `includeDevelopmentActions`. Reading does not narrow the catalog or tools. Compatible declared capabilities remain available with `exposeTools` and execute directly, while identity, cancellation, schema, and unknown-outcome checks remain. Standalone design sessions keep their own approvals.

Project questions use `rededa_ask_user`: autonomous asks in the child; restricted relays to the controller, which returns the matching `rededa_answer_question`. Mode changes affect later questions only.

`rededa_project_status` reports redacted state; stale or conflicting ownership never starts another instance.

## Migration

1. Keep the standard base storage rows (`storage`, one backend such as `storage-json`, and `storage-domain`) ahead of `redagent-redpcb-host`, or provide an equivalent `ctx.storageDomain` service.
2. Update the local bundle so `package.json` includes `project-state.js`, `project-instance-tool.js`, `skill-catalog.js`, and `zod`. Restore `defaultInteractionMode` in the patch and the managed-child checks in `business-policy.js`, `binding.js`, and `index.js`.
3. Restart RedAgent with the same `DSH_HOME` and profile. Do not reuse controller-launched or standalone design sessions. Submit the complete task through `rededa_project`, then confirm the child calls `rededa_project_instance`, reaches `ready`, and reads enabled skills; `assigned` means only dispatch succeeded. Remove managed-child prompts or integrations that still call `rededa_assign_action` or `rededa_approve_write`.
4. If launch status is `unknown`, inspect the editor and target file before recovery. Do not call the launch tool again or create a replacement child for the same project.
5. Run `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/interaction-router.test.mjs integrations/redpcb-host/tests/project-status-tool.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/delegated-approval.test.mjs integrations/redpcb-host/project-tool.test.mjs`. Confirm durable ownership, exact routing, redacted status, full skills, direct declared writes, standalone approvals, structured failures, and unknown-outcome refusal.
