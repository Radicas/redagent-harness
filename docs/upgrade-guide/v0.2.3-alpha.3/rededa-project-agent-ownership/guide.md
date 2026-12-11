---
kind: upgrade-guide
description: "The RedEDA project host now requires durable project-agent state and refuses to adopt existing sessions without exact ownership verification."
---

# RedEDA project agents require durable ownership state

English | [中文](guide.zh.md)

## Change

The repository-local `redagent-redpcb-host` bundle previously activated project orchestration without a durable RedEDA ownership store. It now requires the base profile's `ctx.storageDomain`, opens the versioned `rededa_project_agents` domain, and validates every persisted controller and project record when the host starts. A missing storage service, an incompatible domain version, or an invalid record prevents project orchestration tools from registering; the independent read-only `pcb_current_design` inspector can still load.

The bundle also adds `defaultInteractionMode`, whose accepted values are `autonomous` and `restricted`. Restored project records are not writable until the host verifies the exact project ID, child Agent session ID, controller session ID, design path, and workspace path. Existing controller-launched or standalone design sessions are not silently adopted as managed project Agents.

## Migration

1. Keep the standard base storage rows (`storage`, one backend such as `storage-json`, and `storage-domain`) ahead of `redagent-redpcb-host`, or provide an equivalent `ctx.storageDomain` service.
2. Reinstall or update the local bundle so `integrations/redpcb-host/package.json` includes `project-state.js` and `zod`, and restore `defaultInteractionMode: autonomous` or `defaultInteractionMode: restricted` in the bundle patch.
3. Restart RedAgent with the same `DSH_HOME` and profile. Do not reuse an existing controller-launched or standalone design session as a managed project Agent; create a new managed project assignment when the project-Agent workflow is available.
4. Run `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/project-tool.test.mjs`. Confirm the domain reopens across host lifecycles, invalid state refuses orchestration, restored ownership requires exact identity verification, and unloading the bundle closes the domain.
