---
kind: upgrade-guide
description: "RedEDA 工程宿主现在要求持久工程 Agent 状态，并且不会在缺少精确所有权核验时接管已有会话。"
---

# RedEDA 工程 Agent 要求持久所有权状态

[English](guide.md) | 中文

## 变更

仓库本地 `redagent-redpcb-host` bundle 过去可以在没有持久 RedEDA 所有权存储的情况下激活工程编排。现在它要求 base profile 提供 `ctx.storageDomain`，打开带版本的 `rededa_project_agents` domain，并在宿主启动时校验每条持久 controller 和 project 记录。缺少存储服务、domain 版本不兼容或记录非法时，工程编排工具不会注册；独立的只读 `pcb_current_design` 核验工具仍可加载。

该 bundle 还新增 `defaultInteractionMode`，只接受 `autonomous` 和 `restricted`。宿主核对工程 ID、子 Agent 会话 ID、主控会话 ID、设计路径和工作区路径全部一致前，恢复出的工程记录不可写。已有的主控启动会话或独立设计会话不会被静默接管为受管工程 Agent。

`rededa_project` 不再由主控预留窗口或启动 RedEDA。它持久化完整任务，创建或恢复精确的持久工程子 Agent，并返回 `status: "assigned"`。子 Agent 必须调用自己的私有工具 `rededa_project_instance`；该工具在记录 `ready` 前核对所有权、工作区、sandbox、文件状态、实际启动文档和 MCP 绑定。无法确认的原生结果会记录为 `unknown`，启动工具拒绝自动重试。

受管工程子 Agent 不再通过 `rededa_assign_action` 接单，业务包声明的编辑器写入也不再等待 `rededa_approve_write`。每个子 Agent 用 `rededa_list_skills` 列出已启用 skill，通过 `rededa_read_skill` 读取任意正文并自行组合。开发 skill 需要启用 `includeDevelopmentActions`。读取正文不会缩减目录或工具。即使配置了 `exposeTools`，schema 兼容的声明能力仍保持可用并直接执行，同时保留身份、取消、schema 和未知结果检查。独立设计会话保留自身审批。

工程问题统一使用 `rededa_ask_user`：自主模式在子 Agent 提问；受限模式转给主控，再由主控用匹配的 `rededa_answer_question` 回传。模式切换只影响后续问题。

`rededa_project_status` 返回脱敏状态；陈旧或冲突所有权绝不启动另一实例。

## 迁移

1. 保留标准 base 存储行（`storage`、一个后端，例如 `storage-json`，以及 `storage-domain`），并把它们放在 `redagent-redpcb-host` 之前；也可以提供等效的 `ctx.storageDomain` 服务。
2. 更新本地 bundle，确认 `package.json` 包含 `project-state.js`、`project-instance-tool.js`、`skill-catalog.js` 和 `zod`。在 patch 中恢复 `defaultInteractionMode`，并恢复 `business-policy.js`、`binding.js` 和 `index.js` 中的受管子 Agent 检查。
3. 使用原来的 `DSH_HOME` 和 profile 重启 RedAgent。不要复用主控启动会话或独立设计会话。通过 `rededa_project` 提交完整任务，再确认子 Agent 调用 `rededa_project_instance`、到达 `ready` 并读取已启用 skill；`assigned` 只表示派发成功。删除仍要求受管子 Agent 调用 `rededa_assign_action` 或 `rededa_approve_write` 的提示和集成。
4. 启动状态为 `unknown` 时，先检查编辑器和目标文件，再使用恢复控制。不要再次调用启动工具，也不要为同一工程创建替代子 Agent。
5. 运行 `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/interaction-router.test.mjs integrations/redpcb-host/tests/project-status-tool.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/delegated-approval.test.mjs integrations/redpcb-host/project-tool.test.mjs`。确认持久所有权、精确路由、脱敏状态、完整 skill、声明写入直达、独立会话审批、结构化失败和未知结果拒绝。
