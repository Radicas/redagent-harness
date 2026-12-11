---
kind: upgrade-guide
description: "RedEDA 工程宿主现在要求持久工程 Agent 状态，并且不会在缺少精确所有权核验时接管已有会话。"
---

# RedEDA 工程 Agent 要求持久所有权状态

[English](guide.md) | 中文

## 变更

仓库本地 `redagent-redpcb-host` bundle 过去可以在没有持久 RedEDA 所有权存储的情况下激活工程编排。现在它要求 base profile 提供 `ctx.storageDomain`，打开带版本的 `rededa_project_agents` domain，并在宿主启动时校验每条持久 controller 和 project 记录。缺少存储服务、domain 版本不兼容或记录非法时，工程编排工具不会注册；独立的只读 `pcb_current_design` 核验工具仍可加载。

该 bundle 还新增 `defaultInteractionMode`，只接受 `autonomous` 和 `restricted`。宿主核对工程 ID、子 Agent 会话 ID、主控会话 ID、设计路径和工作区路径全部一致前，恢复出的工程记录不可写。已有的主控启动会话或独立设计会话不会被静默接管为受管工程 Agent。

## 迁移

1. 保留标准 base 存储行（`storage`、一个后端，例如 `storage-json`，以及 `storage-domain`），并把它们放在 `redagent-redpcb-host` 之前；也可以提供等效的 `ctx.storageDomain` 服务。
2. 重新安装或更新本地 bundle，确认 `integrations/redpcb-host/package.json` 包含 `project-state.js` 和 `zod`，并在 bundle patch 中恢复 `defaultInteractionMode: autonomous` 或 `defaultInteractionMode: restricted`。
3. 使用原来的 `DSH_HOME` 和 profile 重启 RedAgent。不要把已有的主控启动会话或独立设计会话复用为受管工程 Agent；工程 Agent 工作流可用后，为该工程创建新的受管任务。
4. 运行 `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/project-tool.test.mjs`。确认 domain 能跨宿主生命周期 reopen，非法状态会拒绝编排，恢复后的所有权需要精确身份核验，并且卸载 bundle 会关闭 domain。
