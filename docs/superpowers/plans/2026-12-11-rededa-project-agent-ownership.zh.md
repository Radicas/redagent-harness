# RedEDA 工程 subagent 所有权实施计划

> **供 agent 执行：** 必须使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans，按任务逐项实施本计划。步骤使用复选框（`- [ ]`）跟踪。

[English](2026-12-11-rededa-project-agent-ownership.md) | 中文

**目标：** 让一个持久 RedEDA 工程 subagent 独占一个工程和一个编辑器实例；自主模式和受限模式只在问题路由上不同。

**架构：** 主控在启动编辑器之前创建或恢复可继续的工程子 agent，并发送一次完整任务。仅子 agent 可用的启动工具先验证请求设计的 hash 与子 agent 身份一致，再启动 RedEDA。仅 Host 可见的版本化 `ctx.storageDomain` domain 在 Session 对话日志之外保存交互模式、任务、实例状态和待处理的受限问题；重新打开时校验存储 schema，并交叉验证工程、子 agent 和主控身份。主控只读取不含任务正文、问题正文或子 agent transcript 的 operational view。

**技术栈：** Cordis 插件、DeepSeek Harness subagent 与 `ctx.storageDomain`、Node.js ESM、`node:test`、Vitest、YAML profile patch。

---

### 任务 1：允许明确配置的委派问题

**文件：**
- 修改：`packages/interaction/user-questions/src/index.ts`
- 修改：`packages/interaction/user-questions/tests/user-questions.spec.ts`
- 修改：`packages/interaction/user-questions/README.md`
- 修改：`packages/interaction/user-questions/README.zh.md`
- 修改：`packages/interaction/user-questions/README.i18n.yaml`
- 修改：`integrations/redpcb-host/cordis.patch.yml`

- [x] **步骤 1：先写失败的服务测试**

增加测试：用 `{ allowDelegated: true }` 组合 `UserQuestionService`，注册实时 `origin: 'subagent'` agent，并确认 `ask()` 到达回答提供方。保留默认返回 `DELEGATED_CALLER` 的现有测试。

- [x] **步骤 2：运行聚焦测试并确认 RED**

运行：`pnpm exec vitest run packages/interaction/user-questions/tests/user-questions.spec.ts`

预期：允许委派调用方的新测试因 `DELEGATED_CALLER` 失败。

- [x] **步骤 3：实现最窄配置**

增加 `Config { allowDelegated?: boolean }`，默认值为 `false`，由服务保存；仅当该值为 false 时，实时调用方检查才拒绝 `origin: 'subagent'`。不得改变实时身份、定时问题、审批意图或回答授权规则。

- [x] **步骤 4：只在 RedAgent patch 中启用**

给现有 `user-questions` 配置项加入 `allowDelegated: true`。RedEDA Host 仍向受管子 agent 隐藏普通 `ask_user_question` 工具，只暴露按模式路由的问题工具。

- [x] **步骤 5：更新包 README 双语文件并确认 GREEN**

说明该功能需要显式启用以及安全影响，重录双语配对，再运行聚焦 Vitest 文件。

- [x] **步骤 6：提交**

提交信息：`feat(user-questions): allow configured delegated callers`

### 任务 2：持久化并重新打开 RedEDA domain 状态

**文件：**
- 新建：`integrations/redpcb-host/project-state.js`
- 新建：`integrations/redpcb-host/tests/project-state.test.mjs`
- 修改：`integrations/redpcb-host/index.js`
- 修改：`integrations/redpcb-host/package.json`
- 修改：`integrations/redpcb-host/cordis.patch.yml`
- 修改：`integrations/redpcb-host/README.md`
- 修改：`REDEDA-CUSTOMIZATION.md`

- [x] **步骤 1：先写失败的 domain 持久化与 reopen 测试**

使用真实配置的存储后端，跨两个 Host 生命周期覆盖：

- 配置的默认模式和后来持久化的模式在 reopen 后保留；
- 一个工程任务保留已验证设计路径、所属子 agent 身份和主控身份；
- 实例阶段、失败代码和待处理的受限问题无需 Session 事件或对话日志记录即可在 reopen 后恢复；
- schema 无效的存储数据和不兼容的 domain 版本会在状态可用前拒绝打开；
- 已恢复记录在工程、子 agent 和主控身份全部交叉验证通过前保持不可操作；
- 状态 operational view 不包含任务正文、问题正文及选项、工具参数或 transcript 内容。

- [x] **步骤 2：运行聚焦测试并确认 RED**

运行：`node --test integrations/redpcb-host/tests/project-state.test.mjs`

预期：找不到 `project-state.js` 模块。

- [x] **步骤 3：实现正式的 Host-only domain 存储**

定义具名、版本化且经过 schema 校验的 RedEDA domain，并通过 `ctx.storageDomain` 打开。使这些状态独立于 Session 对话日志，对外提供 domain 服务方法和仅含状态的 operational view，并在 reopen 后交叉验证工程、子 agent 和主控身份。该 domain 是唯一的持久化 owner；任何副本都不进入 Session 对话日志。

- [x] **步骤 4：确认 GREEN 并提交**

运行聚焦测试，然后提交：`feat(rededa): persist project ownership state`

### 任务 3：先创建工程子 agent，再由它拥有并启动 RedEDA

**文件：**
- 修改：`integrations/redpcb-host/project-agent.js`
- 修改：`integrations/redpcb-host/project-tool.js`
- 新建：`integrations/redpcb-host/project-instance-tool.js`
- 修改：`integrations/redpcb-host/business-policy.js`
- 修改：`integrations/redpcb-host/index.js`
- 修改：`integrations/redpcb-host/tests/project-agent.test.mjs`
- 修改：`integrations/redpcb-host/project-tool.test.mjs`
- 新建：`integrations/redpcb-host/tests/project-instance-tool.test.mjs`

- [x] **步骤 1：先写失败的所有权测试**

断言 `rededa_project` 验证请求、创建或恢复持久子 agent、记录任务，并且不调用启动器或窗口预留。断言新任务提示要求子 agent 调用仅子 agent 可用的启动工具，而不是空闲等待。

- [x] **步骤 2：先写失败的子 agent 启动测试**

断言仅子 agent 可用的工具会在原生操作前拒绝主控、无关子 agent、错误设计 hash、错误目录、不支持的平台和不足的沙箱模式。断言有效受管子 agent 会预留、启动、核验精确文档、等待绑定，并记录 `launching`、`ready` 或结构化失败；结果未知时不能自动重试。

- [x] **步骤 3：运行三个聚焦文件并确认 RED**

运行：`node --test integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/project-tool.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs`

- [x] **步骤 4：实现子 agent 所有的启动路径**

把 `launch`、窗口预留、精确文件检查和绑定就绪等待从主控工具移动到 `rededa_project_instance`。工具接收任务中的 action 和 path，但只有在 `rededaDesignIdentity(path).id === exec.agent.id` 且派生目录与子 agent 工作区一致时才信任它们。旧普通 Session 不再被静默接管。

- [x] **步骤 5：确认 GREEN 并提交**

提交信息：`feat(rededa): move project launch to owning child`

### 任务 4：向每个工程子 agent 提供完整领域 skill 和编辑器能力

**文件：**
- 新建：`integrations/redpcb-host/skill-catalog.js`
- 新建：`integrations/redpcb-host/tests/skill-catalog.test.mjs`
- 修改：`integrations/redpcb-host/binding.js`
- 修改：`integrations/redpcb-host/business-policy.js`
- 修改：`integrations/redpcb-host/index.js`
- 修改：`integrations/redpcb-host/tests/binding.test.mjs`
- 修改：`integrations/redpcb-host/tests/business-policy.test.mjs`
- 修改：`integrations/redpcb-host/tests/action-handoff.test.mjs`

- [x] **步骤 1：先写失败的目录与能力测试**

断言两种交互模式下，每个受管子 agent 都获得相同的 `rededa_list_skills`、`rededa_read_skill`、RedEDA 查询、启动和绑定编辑器定义。已启用目录包含全部产品动作，仅在配置允许时包含开发动作。读取一个正文不能缩窄后续工具。

- [x] **步骤 2：先写失败的“无主控审批”测试**

断言包声明的写操作可由受管子 agent 直接执行，不需要 `rededa_approve_write`、委派写提案或动作派发。保留绑定变化、设计身份、取消和未知结果保护。

- [x] **步骤 3：运行聚焦 Host 测试并确认 RED**

运行：`node --test integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/action-handoff.test.mjs`

- [x] **步骤 4：实现完整的工程范围能力**

用目录列举和按需正文读取替换动作范围交接。删除 `actionScope` 过滤和受管工程子 agent 的逐次主控写审批。主控仍不能调用启动或编辑器工具，无关 Host 工具仍被拒绝。

- [x] **步骤 5：确认 GREEN 并提交**

提交信息：`feat(rededa): give project agents full domain capabilities`

### 任务 5：通过一个子 agent 工具路由自主和受限问题

**文件：**
- 新建：`integrations/redpcb-host/interaction-router.js`
- 新建：`integrations/redpcb-host/tests/interaction-router.test.mjs`
- 修改：`integrations/redpcb-host/business-policy.js`
- 修改：`integrations/redpcb-host/index.js`
- 修改：`rededa_bussiness_package/主控Agent/skill.md`

- [x] **步骤 1：先写失败的交互测试**

覆盖：

- 自主模式使用子 agent 身份调用 `ctx.userQuestions.ask()`，且不向主控发消息；
- 受限模式记录唯一待处理 id，把原问题和选项发送给所属主控，向子 agent 返回 pending，并且不在子 agent UI 中提问；
- 只有所属主控能回答，回答 id 必须匹配，回答必须发给同一个子 agent；
- 模式改变只影响后续问题；
- 两种模式暴露相同的工程工具定义。

- [x] **步骤 2：运行聚焦测试并确认 RED**

运行：`node --test integrations/redpcb-host/tests/interaction-router.test.mjs`

- [x] **步骤 3：实现模式和转发工具**

暴露仅主控可用的 `rededa_set_interaction_mode`、`rededa_answer_question`，以及仅子 agent 可用的 `rededa_ask_user`。始终禁止受管 RedEDA 子 agent 使用通用 `ask_user_question`。受限模式下，主控提示要求它通过自己的 `ask_user_question` 原样转问，并用 `rededa_answer_question` 返回选定答案。

- [x] **步骤 4：确认 GREEN 并提交**

提交信息：`feat(rededa): route project questions by global mode`

### 任务 6：增加结构化监控并退役旧主控工作流

**文件：**
- 新建：`integrations/redpcb-host/project-status-tool.js`
- 新建：`integrations/redpcb-host/tests/project-status-tool.test.mjs`
- 修改：`integrations/redpcb-host/index.js`
- 修改：`integrations/redpcb-host/business-policy.js`
- 删除或停止导出：`integrations/redpcb-host/action-handoff.js`
- 删除或停止导出：`integrations/redpcb-host/controller-approval.js`
- 删除或停止导出：`integrations/redpcb-host/write-proposals.js`
- 修改：`integrations/redpcb-host/tests/` 下的过时测试

- [x] **步骤 1：先写失败的监控测试**

断言主控可列出每个所属子 agent 的生命周期、任务状态、实例／绑定状态、等待状态和失败代码，但看不到任务正文、问题正文、工具参数或 transcript。断言陈旧或冲突的所有权只会被报告，不能通过启动第二个实例自动修复。

- [x] **步骤 2：运行聚焦测试并确认 RED**

运行：`node --test integrations/redpcb-host/tests/project-status-tool.test.mjs`

- [x] **步骤 3：实现只含状态的监控**

读取 domain 服务的 operational view 和绑定描述。通用相邻 agent 消息与中断能力仅允许作用于目录中所属的子 agent。删除旧 `rededa_assign_action`、`rededa_approve_write` 注册及其运行时存储。

- [x] **步骤 4：确认 GREEN 并提交**

提交信息：`feat(rededa): add project supervision status`

### 任务 7：更新用户可见文档、升级指南和快照

**文件：**
- 修改：`integrations/redpcb-host/README.md`
- 修改：`rededa_bussiness_package/AGENTS.md`
- 修改：`rededa_bussiness_package/主控Agent/skill.md`
- 修改：`rededa_bussiness_package/主控Agent/development.md`
- 修改：`REDEDA-CUSTOMIZATION.md`
- 修改：`docs/rededa/cordis.patch.yml`
- 新建：`docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.md`
- 新建：`docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.zh.md`
- 新建：`docs/upgrade-guide/v0.2.3-alpha.3/rededa-project-agent-ownership/guide.i18n.yaml`
- 更新：相关无密钥录制 Session 快照的所有者

- [x] **步骤 1：重写当前状态说明**

说明子 agent 启动、持久工程所有权、完整 skill 访问、自主和受限问题路由、主控监控、失败处理和显式关闭限制。删除逐动作派发和逐写入主控审批说明。

- [x] **步骤 2：记录破坏性迁移**

说明现有由主控启动的工程 Session 或旧独立 Session 不会被静默接管。迁移需要通过新的主控所属工程子 agent 重新打开，选择交互模式，并核验子 agent 启动、精确设计身份、状态和问题路由。

- [x] **步骤 3：更新无密钥快照**

增加场景，记录一次工程任务、子 agent 启动结果、自主问题、受限转发、匹配回答和状态输出，同时不镜像日常子 agent transcript。

- [x] **步骤 4：运行聚焦验证**

运行：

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

- [x] **步骤 5：自审并提交最终文档**

按照 `docs/core-guidelines/README.md` 自审，确认没有 `vendor/` 修改，然后提交：`docs(rededa): document project-agent ownership migration`
