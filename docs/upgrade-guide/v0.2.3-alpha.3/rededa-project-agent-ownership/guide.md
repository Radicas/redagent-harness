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

## Migration

1. Keep the standard base storage rows (`storage`, one backend such as `storage-json`, and `storage-domain`) ahead of `redagent-redpcb-host`, or provide an equivalent `ctx.storageDomain` service.
2. Reinstall or update the local bundle so `integrations/redpcb-host/package.json` includes `project-state.js`, `project-instance-tool.js`, and `zod`, and restore `defaultInteractionMode: autonomous` or `defaultInteractionMode: restricted` in the bundle patch.
3. Restart RedAgent with the same `DSH_HOME` and profile. Do not reuse an existing controller-launched or standalone design session as a managed project Agent. Submit the full task through `rededa_project`, then confirm the returned child calls `rededa_project_instance` and reaches `ready`; `assigned` alone means only that dispatch succeeded.
4. If launch status is `unknown`, inspect the editor and target file before recovery. Do not call the launch tool again or create a replacement child for the same project.
5. Run `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/project-tool.test.mjs`. Confirm durable reopen, exact identity verification, controller-only assignment, child-only launch, structured failure state, and refusal to retry an unknown outcome.
