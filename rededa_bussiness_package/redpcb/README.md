# RedPCB 业务包

## 这是什么

RedPCB 业务包让 Agent 在一个已经核验绑定的 PCB 设计中执行声明动作。它不负责安装 RedPCB，也不把任意编辑器工具开放给模型；Host 根据持久工程身份、动作目录、当前编辑器能力和参数兼容性决定本次会话能看到什么。

## 先判断你在哪一层

| 当前可见能力 | 当前角色 | 该怎么做 |
|---|---|---|
| `rededa_project` | RedAgent 主控 | 准备工程并把完整任务交给唯一的工程子 Agent |
| `rededa_project_instance`、`rededa_list_skills`、`rededa_read_skill`、`pcb_current_design`、`mcp__pcb__*` | 受管工程子 Agent | 启动并核验自己的工程，按需读取完整领域 skill 集，执行并回报证据 |
| 只有编辑器 MCP 工具 | 单点直连工程师 | 按原子 Skill 执行，在汇报中说明未经过持久工程编排 |
| 上述工具均没有 | 纯目录阅读 | 返回业务说明或缺失项；不能声称已启动、已绑定或已执行 |

## 动作和能力从哪里来

询问当前板有多少器件、分布在哪一面或哪些原点在放置外接框之外时，先用[布局概况](skills/layout-overview/SKILL.md)获得统计。局部电路归属、成品板外形和间距需另行核对。

连续追问器件引脚、网络成员、同网邻居或矩形区域时，使用[工程快照](skills/project-snapshot/SKILL.md)。同一编号查的是历史数据，不替代实时写前核验。

- [catalog.json](catalog.json)登记动作 ID、用途类型、生命周期、入口正文和原子 Skill 依赖。原子 Skill 可用 `methodVersion` 指定[宿主执行方法](../../integrations/redpcb-host/README.md#单点能力)的版本。自主工程师按[环境就绪核验](skills/start-environment/SKILL.md)、[坐标导出预检](skills/export-fpt-coordinates/SKILL.md#只读预检)、[丝印检查预检](skills/silkscreen-check/SKILL.md#只读预检)、[矩形板框](skills/draw-rectangle-outline/SKILL.md)、[查找器件](skills/find-component/SKILL.md)、[移动器件](skills/move-component/SKILL.md)或[合并铜皮](skills/merge-copper/SKILL.md)的参数和判据调用对应能力。
- [capabilities.json](capabilities.json)把编辑器工具归给原子 Skill，并记录业务参数约束与报告要求。
- [skills/](skills/)保存单点动作的操作说明。
- [bussiness/](bussiness/)保存组合动作和开发场景。组合动作不复制原子工具细节。

用户的话不一定等于动作 ID。主控应先理解目标，再从目录选择动作；没有匹配动作时说明能力缺口，不拼凑未经定义的写入流程。

[相对移动](skills/move-component/SKILL.md)和[原地旋转](skills/rotate-component/SKILL.md)各有独立的自主执行方法。每次按位号重新取得可编辑的 `component`，不沿用上次写入前的对象标识。旋转以最新器件位置为原点，读回核验位置不变且角度符合请求。

最小闭环自主工程师优先按[器件坐标](skills/export-fpt-coordinates/SKILL.md)和 [PDF](skills/export-pdf/SKILL.md) 的 CLI 流程，在任务授权的保存成功后从同一设计快照导出。没有可用方法时由用户决定是否跳过独立步骤。跳过的项目不计入验收通过项。

## 自动布局实验

[五步场景](bussiness/自动布局实验/SKILL.md)复用就绪核验、画板框、导入网表和初放，随后按[布局规划](skills/plan-component-layout/SKILL.md)与[布局验收](skills/review-component-layout/SKILL.md)记录结果。使用[验收记录模板](bussiness/自动布局实验/验收记录模板.md)比较不同版本。开发目录可读取这些说明，但 HOME 尚未提供 `pcb-auto-layout` 派发入口和受管批量应用能力。不要改用最小闭环代跑。

## 执行最小闭环

用户说“帮我执行一下最小闭环”时，按下面顺序处理：

1. 确认这是开发期编辑链路冒烟，目标是可丢弃测试工程。若用户指的是制造交付闭环，当前场景不适用。
2. 检查 Host 的动作列表是否真的包含 `pcb-min-loop`。目录中存在正文不等于当前产品 Host 已启用开发动作。
3. 在开发版自主模式下，主控收到“最小闭环”和网表绝对路径后，按[开发场景说明](../主控Agent/development.md)直接调用 `rededa_project`，传入 `action: "pcb-min-loop"` 和 `netlist`。宿主读取文件头、分配新的测试目录并交付[场景正文及实验默认值](bussiness/最小闭环实验/SKILL.md)。
4. 工程师用 `rededa_project_instance` 创建并核验测试板，在编辑器就绪后按需读取场景依赖的原子 skill。自定义输入与默认参数不同时，主控先澄清差异。
5. 指定位号或网络不存在时，工程师询问用户本次使用哪个实际目标、跳过关联步骤还是停止。用户选定的替代项只对本次测试有效。
6. 受管工程师直接执行 Host 已声明并核验的写入；最终报告第 0 至 17 步证据、跨步骤判据、真实导出路径、保存回执和[退出核验](skills/exit-pcb/SKILL.md)结果。能核实原编辑器进程已结束时，无需用户再确认窗口状态。

如果动作未暴露、Host 不存在、编辑器未绑定或 MCP 未就绪，应直接报告缺失层和安全的下一步。不要先研究整个 RedAgent 仓库，也不要从前台窗口、日志中的旧端口或类似工具名猜一个替代连接。

## 环境与启动

本目录没有启动脚本。完整源码仓中的统一启动入口见 [业务包 README](../README.md#在源码仓中启动)，Host 的安装和运行细节见 [RedPCB Host 插件说明](../../integrations/redpcb-host/README.md)。

环境就绪至少包括：RedAgent Host 可用、目标 RedPCB 设计已打开或已创建、工程会话与该设计的 MCP 已核验绑定。主控通过 `rededa_project` 准备工程时，Host 会复用已打开的目标设计；目标未打开时，Host 复用已就绪的 HOME、等待正在启动的 HOME，或在 HOME 缺失时启动一次 HOME，再启动 RedPCB。它不按前台窗口猜工程，也不关闭用户已经打开的 HOME、RedPCB 或其他软件。具体编辑器就绪判据见 [start-environment](skills/start-environment/SKILL.md)。缺少 HOME 宿主、RedPCB 进程、MCP 能力或动作暴露是不同故障，报告时分别说明。

## 当前边界

- 新建工程的本机已核验路径要求和版本限制由 Host 文档维护。
- `pcb-min-loop` 不检查完整布线、DRC、开短路、叠层、钻孔或制造文件集合。
- 导出、保存和退出是有副作用的动作；没有明确任务时不执行，结果未知时不自动重试。
- 业务包描述当前已接入能力，不代表 RedPCB 的全部产品功能。
