---
kind: upgrade-guide
description: "RedEDA 工程宿主现在要求持久工程 Agent 状态，并且不会在缺少精确所有权核验时接管会话。"
---

# RedEDA 工程 Agent 要求持久所有权状态

[English](guide.md) | 中文

## 变更

仓库本地 `redagent-redpcb-host` 现在要求 `ctx.storageDomain`。缺少存储、domain 版本不兼容或 `rededa_project_agents` 数据非法时，编排工具不会注册；只读核验工具仍可加载。

`rededa_project` 现在持久化完整任务并创建或恢复唯一持久子 Agent，不再启动 RedEDA。子 Agent 调用 `rededa_project_instance`，由它核对所有权、工作区、sandbox、文件状态、文档身份和绑定。Host 重启后，在这些身份全部匹配前只开放该核验工具；skill、提问、绑定和写入都不可用。已有主控启动会话或独立会话不会被接管。原生结果未知时禁止自动重试。

受管子 Agent 可列出并读取全部已启用 skill，直接执行业务包声明的编辑器能力；该流程不再使用 `rededa_assign_action` 和 `rededa_approve_write`。独立设计会话保留自身审批。

`rededa_ask_user` 在自主模式由子 Agent 提问。受限模式在主控投递前后持久化问题和答案。发送失败后重试相同内容会复用问题 ID；接收端按 ID 去重。模式切换只影响后续问题。

`rededa_project_status` 返回脱敏的所有权、Agent、任务、实例、绑定、等待和失败状态。每轮子 Agent 运行记录 `working`，随后记录 `completed`、`interrupted` 或 `failed`。当前没有显式关闭并释放所有权的操作；关闭编辑器不会释放持久所有权。

## 迁移

1. 在 `redagent-redpcb-host` 前保留 `storage`、一个后端（例如 `storage-json`）和 `storage-domain`，或提供等效的 `ctx.storageDomain`。
2. 更新 bundle 文件和依赖，包含 `project-state.js`、`project-instance-tool.js`、`skill-catalog.js` 与 `zod`。恢复 `defaultInteractionMode`、`user-questions.config.allowDelegated`，以及 `business-policy.js`、`binding.js`、`index.js` 中的受管子 Agent 检查。
3. 使用同一 `DSH_HOME` 重启。通过 `rededa_project` 提交新的完整任务，不复用主控启动会话或独立会话。确认子 Agent 首轮获得 `rededa_project_instance`、到达 `ready`，然后恢复 skill 和编辑器能力。删除仍调用旧动作或审批工具的提示。
4. 启动状态为 `unknown` 时，先检查编辑器和目标文件，再使用恢复控制；不要重新启动或创建替代子 Agent。
5. 模拟受限问题与答案发送失败，确认重试保留原 ID 和已持久化答案。
6. 运行 `node --test integrations/redpcb-host/tests/*.test.mjs integrations/redpcb-host/*.test.mjs` 和 `pnpm run test:snapshot snapshots/session/headless.snapshot.ts -t rededa-project-agent`。
