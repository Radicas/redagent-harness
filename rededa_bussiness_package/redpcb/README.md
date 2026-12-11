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

- [catalog.json](catalog.json)登记动作 ID、用途类型、生命周期、入口正文和原子 Skill 依赖。
- [capabilities.json](capabilities.json)把编辑器工具归给原子 Skill，并记录业务参数约束与报告要求。
- [skills/](skills/)保存单点动作的操作说明。
- [bussiness/](bussiness/)保存组合动作和开发场景。组合动作不复制原子工具细节。

用户的话不一定等于动作 ID。主控应先理解目标，再从目录选择动作；没有匹配动作时说明能力缺口，不拼凑未经定义的写入流程。

## 执行最小闭环

用户说“帮我执行一下最小闭环”时，按下面顺序处理：

1. 确认这是开发期编辑链路冒烟，目标是可丢弃测试工程。若用户指的是制造交付闭环，当前场景不适用。
2. 检查 Host 的动作列表是否真的包含 `pcb-min-loop`。目录中存在正文不等于当前产品 Host 已启用开发动作。
3. 主控按 [开发场景说明](../主控Agent/development.md)一次收齐测试板、网表、导出目录、板框、计数、目标器件、移动与旋转参数、铜皮和空洞参数。
4. 主控通过 `rededa_project` 新建测试板并一次交付 `pcb-min-loop` 的完整输入。工程师用 `rededa_list_skills` 找到开发场景，读取[场景正文](bussiness/最小闭环实验/SKILL.md)，再按需读取其原子 skill。
5. 受管工程师直接执行 Host 已声明并核验的写入；最终报告第 0 至 17 步证据、跨步骤判据、真实导出路径、保存回执和退出结果。

如果动作未暴露、Host 不存在、编辑器未绑定或 MCP 未就绪，应直接报告缺失层和安全的下一步。不要先研究整个 RedAgent 仓库，也不要从前台窗口、日志中的旧端口或类似工具名猜一个替代连接。

## 环境与启动

本目录没有启动脚本。完整源码仓中的统一启动入口见 [业务包 README](../README.md#在源码仓中启动)，Host 的安装和运行细节见 [RedPCB Host 插件说明](../../integrations/redpcb-host/README.md)。

环境就绪至少包括：RedAgent Host 可用、目标 RedPCB 设计已打开或已创建、工程会话与该设计的 MCP 已核验绑定。主控通过 `rededa_project` 准备工程时，Host 会复用已打开的目标设计；目标未打开时，Host 复用已就绪的 HOME、等待正在启动的 HOME，或在 HOME 缺失时启动一次 HOME，再启动 RedPCB。它不按前台窗口猜工程，也不关闭用户已经打开的 HOME、RedPCB 或其他软件。具体编辑器就绪判据见 [start-environment](skills/start-environment/SKILL.md)。缺少 HOME 宿主、RedPCB 进程、MCP 能力或动作暴露是不同故障，报告时分别说明。

## 当前边界

- 新建工程的本机已核验路径要求和版本限制由 Host 文档维护。
- `pcb-min-loop` 不检查完整布线、DRC、开短路、叠层、钻孔或制造文件集合。
- 导出、保存和退出是有副作用的动作；没有明确任务时不执行，结果未知时不自动重试。
- 业务包描述当前已接入能力，不代表 RedPCB 的全部产品功能。
