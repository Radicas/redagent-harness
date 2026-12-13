---
kind: upgrade-guide
description: 独立 RedAgent 将原有四个权限选项替换为受限模式和自主模式。
---

# RedAgent 工程师权限

[English](guide.md) | 中文

## 变更

本地 RedPCB bundle 提供 `rededa-restricted`（默认）和 `rededa-autonomous`。旧预设名称不能再用来选择工程师模式。自主模式不授予工程师通用终端。普通 DSH profile 不受影响。

## 迁移

1. 在独立 Web profile 恢复 [RedPCB bundle 配置](../../../../integrations/redpcb-host/cordis.patch.yml)。移除优先级更高且仍指定 `rededa-confirm` 或旧预设列表的 `permission` 覆盖项。
2. 仅重启独立 RedAgent 宿主。刷新 Web 页面，新建主控会话，核对权限菜单只有两种模式，且默认选中受限模式。
3. 已有主控如果显示自定义权限，请先选 `/permission rededa-restricted` 再派工。要让工程师在允许范围内行动、不逐次确认时，才选 `/permission rededa-autonomous`。核对可申请的白名单外操作仍需用户授权。
