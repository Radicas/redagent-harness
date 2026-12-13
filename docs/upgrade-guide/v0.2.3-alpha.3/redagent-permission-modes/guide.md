---
kind: upgrade-guide
description: The independent RedAgent profile replaces its four permission choices with restricted and autonomous operation.
---

# RedAgent engineer permissions

English | [中文](guide.zh.md)

## Change

The local RedPCB bundle exposes `rededa-restricted` (default) and `rededa-autonomous`. Previous preset names no longer select an engineer mode. Autonomous operation does not grant engineers a general shell. Ordinary DSH profiles are unaffected.

## Migration

1. Restore the [RedPCB bundle configuration](../../../../integrations/redpcb-host/cordis.patch.yml) in the independent Web profile. Remove higher-priority `permission` overrides that still specify `rededa-confirm` or the old preset list.
2. Restart only the independent RedAgent host. Refresh the Web client and open a new controller session; check that the permission picker offers two modes and selects restricted by default.
3. For an existing controller showing a custom permission, select `/permission rededa-restricted` before assigning work. Select `/permission rededa-autonomous` only to allow the engineer to execute approved categories without per-operation confirmation. Verify an out-of-scope supported operation still requests human permission.
