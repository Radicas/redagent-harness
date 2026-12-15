# RedEDA 业务包

## 这是什么

RedEDA 是运行在 RedAgent 上的工程 Agent 环境。RedPCB 是其中面向 PCB 编辑器的产品集成。本目录把工程任务翻译成 Agent 可以执行的动作：主控负责理解用户目标、选择工程、派发完整任务和监控状态，绑定到具体设计的工程 Agent 负责调用编辑器能力并在需要时按模式提问，Skill 负责说明每个动作的前提、步骤、证据和停止条件。

业务包本身不包含编辑器、MCP 服务或 RedAgent 进程。把本目录交给一个陌生 Agent 后，它应先用本页建立背景，再判断宿主是否已经提供所需工具；不能因为看到了 Skill 就假定软件已启动。

## 角色关系

```text
用户
  ↓ 设计目标
RedAgent 主控
  ↓ 选择工程、派发完整任务、监控状态
绑定具体设计的工程 Agent
  ↓ 读取动作和原子 Skill、直接调用声明工具
RedPCB 编辑器及其 MCP
```

- [主控 Agent](主控Agent/skill.md)面向用户，处理工程选择、完整任务交接、问题中转、状态监控和结果汇总。
- [RedPCB 业务包](redpcb/README.md)提供动作目录、工具能力声明、原子 Skill 和开发场景。
- `catalog.json` 是可执行动作及依赖的机器可读目录；`capabilities.json` 把编辑器工具归给原子 Skill。

## 陌生 Agent 的最短上手路径

1. 读 [AGENTS.md](AGENTS.md)，判断当前会话是受管主控、已绑定工程师还是纯目录阅读环境。
2. 用户提出 PCB 任务时，读 [redpcb/README.md](redpcb/README.md)并从 [动作目录](redpcb/catalog.json)选择最接近的动作。
3. 受管主控使用 `rededa_project` 创建或打开工程并一次交付完整目标；工程子 Agent 自行列出和读取 skill，并直接调用本工程已声明的编辑器能力。
4. 工程师先核验设计绑定，再读动作正文和所需原子 Skill。不要把目录中所有 Skill 一次性塞入上下文。
5. 当前环境缺少宿主或编辑器工具时，列出缺失项并停止执行；不要花时间从仓库源码反推未知启动方式。

## 在源码仓中启动

只有当本目录位于完整 RedAgent 源码仓中，并且依赖已经安装、构建已经完成时，才使用仓库提供的启动入口。Windows 与 PowerShell 7 环境可在仓库根目录启动独立 RedAgent Web 主控和侧窗跟随器：

```powershell
pwsh -NoProfile -File scripts/rededa-companion/start-redagent.ps1
```

该脚本使用独立的 RedAgent 数据目录和默认 3081 端口。端口上已有服务时不要重复启动。Host 插件的安装、启用、权限预设和故障处理由 [RedPCB Host 插件说明](../integrations/redpcb-host/README.md)维护；侧窗启动与授权由 [外置聊天框说明](../scripts/rededa-companion/README.md)维护。

如果收到的只有 `rededa_bussiness_package` 目录，上述脚本和 Host 插件并不存在。此时业务包只能提供知识，执行方还需要完整源码仓或已经运行的 RedAgent Host、RedPCB 编辑器和编辑器 MCP。

## “执行最小闭环”从哪里开始

“最小闭环”当前指 RedPCB 的开发期编辑链路冒烟。先读 [RedPCB 入口](redpcb/README.md#执行最小闭环)，再读 [场景正文](redpcb/bussiness/最小闭环实验/SKILL.md)。该场景只能在可丢弃测试工程上运行，并需要开发 Host 暴露 `pcb-min-loop` 动作。

## 开发专题

[业务执行效率优化](专题/业务执行效率优化/README.zh.md)供开发人员度量和复现实验，不属于工程任务的必读材料或动作依赖。

## 目录

```text
rededa_bussiness_package/
├─ AGENTS.md              Agent 的常驻使用规则
├─ README.md              产品背景、角色关系和启动入口
├─ 主控Agent/             主控编排规则及开发场景说明
└─ redpcb/
   ├─ AGENTS.md           RedPCB 子树的执行规则
   ├─ README.md           RedPCB 快速入口和运行模式
   ├─ catalog.json        动作、生命周期、入口和依赖
   ├─ capabilities.json   原子 Skill 与编辑器工具映射
   ├─ skills/             单点业务 Skill
   └─ bussiness/          组合动作和开发场景
```

目录名 `bussiness` 是当前运行路径的一部分；在宿主消费者同步修改前不要单独重命名。
