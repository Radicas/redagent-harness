# RedPCB 工程核验（可选 Host 插件）

开发 Host 同时启用 `includeDevelopmentActions` 和 `runnerSimulation` 后，归属已核验、实例 ready 且任务未关闭的自主工程师可调用 `rededa_simulate_component_plan`，无需等待真实 MCP 重连。每次从全新内存板开始，仅有虚拟 U1，初始位置 (4945.6, 4447.5) mils、角度 0°。返回 `simulated: true`，不连接编辑器、不读取当前板、不持久化虚拟写入。主控、受限工程师及默认关闭开关的 Host 不提供此工具。

在开发测试工程侧窗输入「仅用 rededa_simulate_component_plan 在虚拟板上将 U1 沿 +X 移动 5 mm，顺时针旋转 90°并复核。不得调用其他工具，不可用就停止。」预期末查 (5142.5, 4447.5) mils、270°。核对当轮只有一次模拟调用，没有真实操作。隔离仅适用于该工具，不撤销会话原有权限。只查计划仍使用预览工具。

执行 `node --test --test-name-pattern="engineer simulation" integrations/redpcb-host/tests/capability.test.mjs` 验证内存隔离和模拟调度。带持久检查点的完整调度另由测试夹具验证，不在开发工具中启用恢复。

模拟器支持显式续行：仅在原任务中断、唯一写入为已核验的第二步移动、原编辑器与独立读回均匹配时恢复旋转和末查。读回不符则终止；普通重投不续行。运行 `node --test --test-name-pattern="Runner crash recovery" integrations/redpcb-host/tests/capability.test.mjs` 验证。

Runner 模拟任务按设计在同一 Runtime 内独占整段。调用方须为同一次授权保持相同 runId；已登记的请求不自动重试，换编号不是恢复。不同 Host 进程及编辑器手动操作不受此锁约束。

开发验证：从仓库根目录运行 `node --test --test-name-pattern="Runner simulation" integrations/redpcb-host/tests/capability.test.mjs` 查看[顺序执行原型](runner/pilot.js)的四步结果与模拟写入次数。只有测试夹具提供调度入口，不注册模型工具或连接真实编辑器。`node --test integrations/redpcb-host/tests/runner-plan.test.mjs` 单独检查[计划校验](runner/sequence.js)与[器件配方](runner/component-plan.js)。

`pcb_current_design()` 仅在 PCB 工程侧窗的 Agent 会话里声明。它返回 MCP 核验后的 `designName` 和 `designPath`，或带原因的 `unavailable`；不修改设计。工程身份来自执行中的 Agent 和宿主会话，不接受会话 ID、路径、PID 或地址参数。普通主对话、未绑定的通用子 Agent 和无 Agent 的调用不能借用此工具。主控创建的正式工程子 Agent 需同时匹配真实主控及其持久子会话目录。专用宿主另有业务执行白名单：主控可澄清和发起工程任务；工程子 Agent 可启动自己的实例、读取完整的已启用领域 skill 目录、调用本设计能力并向主控回报。已核验工程师的文件、终端和编辑器权限取决于所属主控的权限预设；任意委派仍被拒绝。此配置不用于日常开发 DSH。工程子 Agent 用 `rededa_list_skills` 发现目录，再用 `rededa_read_skill` 按需读取正文；读取某一个 skill 不会缩减后续目录或编辑器能力。不要单独复制插件目录部署：主控正文、动作目录、技能正文和能力声明均相对仓库定位，读取失败、依赖无效或正文为空会使插件加载失败。编辑规则后重启独立 RedAgent；不需要启动 PCB 或调用全局 skill 工具。

业务动作由[动作目录](../../rededa_bussiness_package/redpcb/catalog.json)登记入口、类型、生命周期和依赖；[能力声明](../../rededa_bussiness_package/redpcb/capabilities.json)只把编辑器工具归给原子技能。宿主根据动作依赖自动形成工具并集，不在能力声明中重复组合动作名。正式动作默认加载；开发场景只有 `includeDevelopmentActions: true` 时可见。仓库本地 bundle 显式打开该开关，因此 `pcb-min-loop` 可用于[一次性测试工程的编辑链路冒烟](../../rededa_bussiness_package/redpcb/bussiness/最小闭环实验/SKILL.md)；未打开该开关的产品配置不暴露该动作，也不注入主控的开发场景说明。该场景不判断制造就绪或可交付。

## 开发性能报告

在独立开发 Host 同时启用 `includeDevelopmentActions`、`performanceReports` 并设置 `DSH_HOME` 时，每次主控实际派发 `pcb-min-loop` 自动写入 `DSH_HOME/performance/pcb-min-loop/<Run ID>.json` 与同名 `.md`。仓库[启动脚本](../../scripts/rededa-companion/start-redagent.ps1)使用用户目录的 `.dsh-redagent`，附带启动时 Git HEAD（不代表工作区干净）。业务版本是已加载动作、技能正文和能力声明的 SHA-256。关闭 `performanceReports` 后重启即停止新采集，既有报告保留在本机。会话标识可关联本机数据，分享前须脱敏。

`running` 是派发、步骤结束或子任务结束时的快照，强制退出可能只留下上一个检查点。只有工程师正常结束且主控收到对应终结通知、输出文本并正常结束轮次才记 `reported`。这不是业务成功判定。主控中断、派发失败或任务混入分别记 `interrupted`、`dispatch_failed` 或 `overlapping`，不计算完整耗时。重启不拼接不同进程的时钟。普通工程不生成报告。

[统计模块](performance/stats.js)使用同一时钟上的调用区间。模型和外层工具的累计值可以超过墙钟；内层 MCP 单独分组。缺失端点不补零。[输出模块](performance/output.js)只接收脱敏快照，以运行编号写 JSON 和中文 Markdown，各文件独立替换。写入失败时检查目录权限与可用空间，不能据此重试工程操作。

[步骤分类](performance/steps.js)按明确的操作和参数关联最小闭环第 0–17 步。并行区间只计一次，步骤总耗时是已归属片段的并集，不包含未知间隙。`observed` 可能只是读取技能，不代表执行或验收通过。工具共用、就绪复用和复杂 shell 脚本缺乏唯一依据时保持未归属。保存后单独调用的两种标准导出命令仍归步骤 14、15。

离线使用 [baseline](performance/baseline.js) 汇总经过人工验收的报告，按[试点规则](../../rededa_bussiness_package/专题/业务执行效率优化/06-性能回归与验收.md)分组。不足三份有效样本不出中位数。

## 单点能力

Power V5.6 使用下述 V5.5 报告和仅重配对照。在 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v56-review.mjs Power-V56-final` 和 `node ../integrations/redpcb-host/experiments/placement-v56-views.mjs Power-V56-final`，复跑换同一新目录名。`V56-report.json` 分别从 V5.4 两套测试点位置集合出发，试移植 V5.5 核心及冲突依赖，再试至多四对互不重复的测试点交换。`fixed` 仅表示起点，不表示禁止交换。先检查两个相关网络，再对每轮最多 48 对候选做全板复核。每步保持原有网络、热点及几何保护，`robust` 额外检查 1.25 和 5 mm 网格；`keep` 包含非支配方案和多尺度对照。

`V56-compare.svg`、`V56-preview.svg` 和 `V56-heat.svg` 展示联合起点的多尺度候选及对照。模块移植效果包含报告中的 `extra` 依赖，不可归因于单颗芯片。测试点原点集合不变不代表治具接线不变，结果只供离线评审，不导入 PCB。

Power V5.5 使用下述 V5.4 冻结报告。从 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v55-review.mjs Power-V55` 和 `node ../integrations/redpcb-host/experiments/placement-v55-views.mjs Power-V55`，复跑换同一新目录名。前者只做一次顶面重排：固定接口、机械件、通孔件、保护件和未决件，按模块与网络估计目标区域，重放置 5 个核心器件和 88 个普通阻容，保持 U3/U4 相对位移。两组共享起始投放，分别固定测试点或在原位置集合内对 66 个测试点做一对一分配，各执行一轮 V5.4 外围精修。分配代价为到最近同网非测试焊盘的距离，并非实际布线或治具约束。

`V55-report.json` 的 `refinement.placements` 是试验坐标；`accepted` 为 false 时 `retained` 保留对应的 V5.4 起点。查看 `V55-compare.svg`、`V55-heat.svg` 及 `V55-fixed.svg`、`V55-matched.svg`。绘图命令另生成 `V55-probe-control.json`，在 V5.4 固定测试点方案上仅重配测试点，不执行全局重排或精修。拒绝的方案不得导入 PCB。

Power V5.4 从下述 V5.3 保留的 V4.5 T 坐标独立比较外围阻容、测试点、联合三组方案。在 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v54-review.mjs Power-V54-final` 和 `node ../integrations/redpcb-host/experiments/placement-v54-views.mjs Power-V54-final`，复跑换同一新目录名。`V54-report.json` 按脚号保留 11 个相关网络和每步候选；`V54-compare.svg`、`V54-N424628.svg` 对照收益和测试点位移，`V54-elastic.svg` 与 `V54-joint.svg` 分别显示固定测试点和联合方案。

仅在顶面试算 8 个外围阻容和 9 个指定测试点。阻容距起点不超过 160 mil；测试点保持原有行集合、方向及至少 80 mil 的中心距，可沿行远移或换行。联合方案另试同网阻容和测试点同时调整。逐步保护全板及热点指标、80 个入选网络各自树长、两路桥接距离、C31/C32 到对应 IC 的同网最近焊盘距离和大地网投影半周长。测试点条件来自样板，未核验治具、探针接触或制造规则，不作为写板授权。

Power V5.2–5.3 使用下述 V5 冻结报告和 V4.5 T 坐标。从 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v53-review.mjs Power-V53` 和 `node ../integrations/redpcb-host/experiments/placement-v53-views.mjs Power-V53`，复跑换同一新目录名。`V52-regions.svg` 标出 U3 目标原点，U4 同步平移；`V53-tradeoffs.svg` 展示被拒试探点。按 80 mil 位移网格比较 U3/C31、U4/C32 四件整体平移和另带 R7/R8 的六件平移，只考察两核心同时靠近 J1 的位置。接口、测试点和其他器件固定。

`V53-report.json` 的 `accepted` 为 null 时保留起点，`local` 和 `shortest` 仅用于诊断。两路 J1 桥接距离须合计缩短且各自不增加，输出侧分别检查 PULSE_OUT 与 N16414639、CHECK_OUT 与 N16415007 的树长和，并保护原全局指标及 GND_POWER 投影半周长。拒绝原因允许重叠。此实验不代表连续空间可行性，不写板。

Power V5.0–5.1 只读重建模块。使用下述 V4.5 的 `Power-V45-checked/V45-report.json` 及前序输入，在 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v5-review.mjs Power-V5` 和 `node ../integrations/redpcb-host/experiments/placement-v5-views.mjs Power-V5`，复跑换同一新目录名。`V5-report.json` 比较人工板、V2、A（V4.4 起点）和 T（V4.5 顶面对照）；查看 `V5-modules.svg`、`V5-topology.svg`、`V5-matrix.svg` 和 `V5-matrix.csv`。拓扑示意不代表板上坐标或移动许可。

核心仅含锚点和强关联件；弱关联只进入扩展矩阵，共享、独立和未决件不独占归属。2–24 脚网络按现有名称规则单列电源和地，其余跨模块网络每网 1 分，均分给不同模块对。两脚共享阻容若分别连到两个核心，单列桥接证据，不短接网名、不加矩阵权重。最近焊盘距离、桥接两段合计、器件原点间距和全网 MST 是不同指标，不能相加。高扇出网络及单脚网络保留在清单，不计入矩阵。

Power V4.5 从下述 V4.4 顶面对照出发。在 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v45-review.mjs Power-V45-final` 和 `node ../integrations/redpcb-host/experiments/placement-v45-views.mjs Power-V45-final`；复跑须换用同一新目录名。A 保留起点，B 只将 68 个测试点原位放到底面，C 试单件翻面，D 最多两件翻面，E 在 B 上做 D，T 保持顶面作对照。C/D/E/T 只研究 R2、R40、R41、C56，位移半径 160 mil；双件只组合每件前六个合法姿态。只对人工样板中核实的六组 SMT 位号成对假设允许异面重叠，不能据此授权装配。

`V45-report.json` 按交叉、跨面树边、混合面网络、树长、九格峰值和位移依次比较通过保护检查的候选；`projectedBest` 单列确有投影重叠且树长最短的合格候选。`GND_POWER` 的 78 个焊盘另报安装面和投影半周长，不改变原 80 网代理。`V45-compare.svg` 对照各组，`V45-projection.svg` 放大 D 组投影样例。测试点不重排，未估算过孔、机械高度或测试接触条件，不写板。

Power V4.3 / V4.4 使用下述 V4.2 及前序冻结结果。在 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v44-review.mjs Power-V44-checked` 和 `node ../integrations/redpcb-host/experiments/placement-v44-views.mjs Power-V44-checked`，复跑用同一新目录名。`V43-space.json` 分列 100 mil 网格原点采样、18 件阻容和 68 个测试点独立原位翻面的假设结果。采样不是连续面积；未覆盖的网络和单件试验不能用于推断批量收益。

`V44-report.json` 比较 R2、R40、R41 在 V4.1 原点 160 mil 内的顶面与单件底面方案。仅试验两脚均在代理覆盖范围的已解锁普通电阻，未开放异面占位重叠。受保护指标不退步且交叉或树长改善才保留候选；先比较交叉，再比较跨面树边、混合面网络、树长、最大九格及位移。顶面不劣时优先顶面，其他翻面方案待复核。不改写 PCB，不推断装配许可或过孔数量。

Power V4.2 从 `.tmp` 运行 `node ../integrations/redpcb-host/experiments/placement-v42-review.mjs Power-V42-final`，复跑换新目录名。使用下述 V4.1 冻结结果，查看 `Manual-sides.svg`（两面同为顶视）和 `V42-report.json`。按本板 IPC 的 A01/A04 和 A00 区分表面与通孔，保留 2–24 脚网络投影树，分列跨面 SMT 边、含通孔边和测试点贡献。占位面积是包围框面积之和，不等于可用面积；跨面边数不是过孔数。

几何评估 `evaluate` 默认仍只接受顶面。显式传入 `{mode,start,rules}` 时，`start` 是完整起点，`rules` 按位号索引；`top_only`、`bottom_only`、`fixed_side`、`dual_side` 分别约束目标面或保留原面。翻面要求明确解锁、SMT、非固定面、`flipAllowed: true` 且 `allowedSides` 包含目标面。只有双方均为 SMT 且各自设置 `allowProjection: true`，才允许异面投影重叠。未标面的障碍默认两面生效。该接口只校验候选，不自动选择放置面；既有搜索仍为顶面。

Power V4.1 从 `.tmp` 运行 `node ../integrations/redpcb-host/experiments/placement-v41-review.mjs Power-V41-final`，复跑须换新输出目录。输入为下述 V4 冻结报告 `Power-V4-preview/V4-report.json` 及其依赖。只比较原允许名单内的单件与附近双件候选，包括同面同网焊盘相对位置引导的试探。距 V3、V4 起点分别不得超过 160 mil。两类最优动作位号不重复时再联合复核一次，不放宽前一步保护指标。查看 `V41-report.json` 的 `counts`（去重后首个拒绝原因或改善，不含联合复核）、`second`（第二热点证据）、`removed` 和 `added`（交叉焊盘对差集）。`V41-compare.svg` 两图分别排名，固定原热点请看报告的 `centers` 和 `windows`。结果不代表电气验收或布线能力。

Power V4 需要下述 V3 和 P3 冻结结果。在 `.tmp` 依次运行 `node ../integrations/redpcb-host/experiments/placement-v4-review.mjs Power-V4-preview` 和 `node ../integrations/redpcb-host/experiments/placement-v4-views.mjs Power-V4-preview`，复跑时两条命令使用同一新目录名。检查 `V4-report.json` 和五张 SVG。仅从 V3 前三个热点及相邻一圈的交叉端点选取至多 20 个可编辑、未锁定、分组明确且无冲突的双脚贴片电阻，搜索两轮，距起点不超过 160 mil。逐步核对原中心格及九格、全局最大单格及九格、交叉总数、树长、需求峰值、P95 和 V2 口径对齐数。其他网格可能局部增加；人工板仅作对照。沿用 V3 的铜区排除假设，不核验电气或制造规则，不写板。

Power P3 在 `.tmp` 使用下述 V3 命令对应的输入和 `Power-V3-preview/v3-fixed.json`，运行 `node ../integrations/redpcb-host/experiments/placement-p3.mjs Power-P3`，复跑须换用新目录名。检查 `congestion-compare.svg` 和 `p3.json`：三版共用 125 × 90 mm 观察窗和色阶，人工板双面合并投影，观察窗不代表人工板框。仅纳入 2–24 脚网络。色块按网络焊盘包围框与网格的重叠比例分摊半周长，再除以格面积；水平或垂直网络按长度分摊。主图每格 2.5 mm，另报 1.25 和 5 mm 的敏感性。红色编号按严格交叉次数挑选，间隔至少三格；关联位号属于交叉线段的端点，未必位于格内。结果不计层叠、线宽、过孔和禁布区，不能推断布通率。

Power V3 只在 `.tmp` 离线副本中微调 V2 的 47 个指定位号。先完成下述 P0–P2 核验，再从 `.tmp` 运行 `node ../integrations/redpcb-host/experiments/placement-v3-review.mjs Power-V2-final groups-frozen.json p0-pads-80125da4/manual.ipc356 placed-check-8d41440e/placements.txt Power-V2-final/V2-concept.json Power-V3-preview/v3-fixed.json Power-V3-preview/v3-fixed.svg`。输出目录须已存在，复跑时换用两个新文件名。脚本沿用 V2 的矩形、顶层及排除指定铜区的预览假设，人工板和 V2 交叉数须为 63 和 270。两轮搜索按同一 IPC 代理和 240 mil 阻容中心对齐容差评分，另报 60 mil 对齐数。检查目标值不升、间距与板框无违规，再比较严格交叉和全部入选网络的欧氏 MST 总长；结果不代表实际布线或 DRC，不导入 PCB。

P0–P2 的[人工与算法对照](experiments/layout-diff.mjs)需要同源人工 `placements.txt`、V2 候选坐标、冻结分组、同版网表引脚记录及 IPC-356 文件。用[诊断器](experiments/routing-diagnostics.mjs)将 IPC 焊盘中心按 footprint origin、旋转和镜像变换到两套坐标，建立每网欧氏距离最小生成树，并统计严格线段相交和树长。该数只比较候选拓扑，不是布线器、DRC 或可布通结论。核对[报告生成器](experiments/p0-p2-report.mjs)中的 457 脚、15 个 NC、4 个无钻孔机械脚警告后，生成摘要；用[对照图工具](experiments/layout-compare.mjs)标示热点。脚位缺失、版本不一、重复、脚号不能映射或输入文件改变时停止评估。

V2 是离线方案比较，不写板。使用下述 V1 输入及同源 `plan.json`，在新实验目录增加 `concept.json`，例如 `{"sizesMm":[[110,80],[115,85],[120,85],[120,90],[125,90],[130,95]]}`。运行 `node integrations/redpcb-host/experiments/placement-trial.mjs <目录> <分组文件> preview-v2`，读取 `V2-preview.svg`、`V2-concept.json` 和 `V2-concept.txt`。只缩小原矩形，保留原点和顶层。默认保留障碍；仅当评审明确假定移除唯一的顶层铜区时，在配置中加入 `excludeObstacleForPreview`，值必须与该障碍的 `layer`、`box` 完全一致。预览既不修改铜皮也不改变实际板框，禁止直接向原板导入坐标。

电源板试验按角色设置暂定功能区域，使用相同的封装原点旋转几何做搜索和复核。局部重复族只匹配唯一封装与角色；电容只在两个网络各有唯一目标焊盘时计算焊盘距离。评分越低越好，综合加权连线和关联距离、占位率与试验目标 38% 的偏差、4×3 分区密度差、局部峰值、阻容排列、重复偏差及测试点行数。阻容对齐指 260 mil 曼哈顿距离内有同轴向、占位中心横或纵偏差不超过 1 mil 的另一阻容。HPWL 不等于布线长度。几何失败的方案不参与排名；孔位与接口朝向未获机械确认，图纸关联不证明电气归属。

独立副本上的[自动布局实验](experiments/placement-trial.mjs)不注册工程师写板工具。先准备同源 `input.rpcb`、原点模式导出的 `original.txt`、含 `observed` 双遍采集及 `components` 锁定记录的 `source.json`，以及带 `boardHash` 的冻结分组。执行 `node integrations/redpcb-host/experiments/placement-trial.mjs <目录> <分组文件> solve`。仅支持单矩形、顶层、未锁定且可唯一识别占位框的板外器件。试验间隔 15 mil、板边 40 mil；将已有板内图形外框保守避让，孔位和接口位置暂定，按焊盘半周长和分组距离优化。没有机械确认、布线或完整 DRC。

仅在明确授权的隔离副本上，使用新输出名和封装原点模式。已放在板外的器件用 `plctxt -r -m trial.rpcb candidate.rpcb candidate.txt`，仅 `-r` 会跳过已有位置。核对导入日志后用 `plctxt candidate.rpcb check.rpcb readback.txt` 导出，再将上述命令的 `solve` 换为 `verify`。每个位号、封装、角度、坐标和面别必须一致，失败不重发。不得覆盖输入或将该流程用于原工程。

`project-snapshot` 的 `layoutGroups` 返回只读布局候选，每页 20 个位号，可按 `refdes` 单查。核心与接口单列；只与单个非接口核心有局部关联、且同页同网近邻支持的阻容优先紧凑复核，其余单一局部候选为弱关联。跨核心、跨接口或仅供电对的器件不独占分配，`hint` 仅表示最多八个同页近邻中唯一的非接口候选。冲突、测试点、机械孔和证据不足者待确认。重复族沿用局部拓扑比较，不表示所有外围都可以复制。分组不使用 PCB 位置，置信等级只表示规则证据强弱，不预测物理距离。

先合并同一快照各页的 `items`，保留 `snapshotId`、`capturedAt`、`distribution` 和 `families`。再运行 `node integrations/redpcb-host/experiments/layout-review.mjs groups.json placements.txt review.html`，使用独立导出的 RedPCB MILS 坐标，输出到新文件。距离为器件原点投影距离，不校验焊盘、回路、可移动性或真实归属。

[原理图对齐](capabilities/schematic-alignment.js)的 `alignSchematic(files, board)` 接受 Capture 单分段导出的无引号坐标 CSV、PST 器件表、库、网表及可选导出日志（依次为 `placements`、`parts`、`chips`、`nets`、`log` 文本），与 `captureSnapshot` 返回的历史数据按位号和每网引脚数量对账。本格式的 NC 表示未连接。`profile(ref)` 保留原始封装、页坐标和逻辑引脚，不证明物理焊盘映射。`bom` 按库定义分组，`designValue` 为设计值，`libraryPart` 仅为库名，不是采购确认。封装名忽略大小写，但不据此确认几何等价。

`conflicts` 中的 `pending` 表示缺少器件表或 PCB 记录，不代表未装配。日志中 ORCAP-36038 警告与位号、引脚和导出网络一致时，标记为“电气设计冲突”，保留网络与日志行号，不修改设计。无法对应的该类警告列入 `unmatchedWarnings`；`logChecked` 为 false 时未检查日志。对齐结果不授权布局或接线。

Host 配置 `schematicSources` 是可选列表。每项用 `designPath`、`placements`、`netlistDir` 三个 Windows 绝对路径绑定 PCB、UTF-8 坐标表和包含 `pstxprt.dat`、`pstchip.dat`、`pstxnet.dat` 与可选 `netlist.log` 的目录。应只配置受信任的同版导出。未匹配的工程保持 PCB 单源查询。`capture` 读取一次，`summary` 返回摘要、源文件摘要值和前十项差异；`component` 按位号查询。器件清单、封装或网络不匹配时只返回差异，不提供合并参数。`validate` 也检查资料摘要，资料变更后须重新采集。

[工程快照](../../rededa_bussiness_package/redpcb/skills/project-snapshot/SKILL.md)的 `brief` 轮流抽取各关系的局部对象，`checkEvidence` 用同一快照的实际网络成员表复核显式提交的直接同网或经另一网络到另一锚点的两段关系。功能解释、导通和未提交的陈述不在验证范围。参见[按需取证回放](../../rededa_bussiness_package/redpcb/bussiness/自动布局/11-局部摘要与按需取证.md)。

`reportEvidence` 对最多 32 条来自不同锚点的连接逐项调用同一核验逻辑，保留通过、拒绝和无法核验三种结果。候选范围之外的关系保持无法核验。独立的 [Flash 复测程序](experiments/flash-evidence.mjs)只将程序生成的结果保存为最终报告，模型自由文本保存在原始记录中。普通工程师的自由文本目前没有此输出约束。

[锚点与模块候选](capabilities/module-candidates.js)按快照复用连接图和角色索引。`anchors` 返回分析优先级，`module` 返回局部、共享、边界和待核成员及网络证据。只查询内存，不改变当前设计。详见[电源板分析](../../rededa_bussiness_package/redpcb/bussiness/自动布局/10-锚点评价与局部模块.md)。

[角色候选](capabilities/circuit-roles.js)在快照首次 `componentRoles` 或 `netRoles` 查询时计算，复用当前连接图。规则使用位号、封装、引脚记录及网络标注，既不读外部资料也不将分类回写设计。`verified` 不表示角色已签核。详见[回放记录](../../rededa_bussiness_package/redpcb/bussiness/自动布局/09-器件与网络角色识别.md)。

[重复支路查询](capabilities/repeated-branches.js)由快照索引按需计算。至少三脚的器件可作锚点，按封装和一跳引脚连接模式比较；最多检查每个锚点 32 个具名网络、8 条展开支路和 32 条对端关系。名称不参与特征，歧义时跳过，不建立移动组。参见[实测和限制](../../rededa_bussiness_package/redpcb/bussiness/自动布局/08-重复支路自动发现.md)。

[电路连接图](capabilities/circuit-graph.js)和[快照索引](capabilities/snapshot-index.js)共用器件、引脚及网络成员表。`branches` 分页提供每条同网关系的两端引脚数；`trace` 在调用者限定的网络中按广度优先查一条短路径，不经多脚器件内部推断导通。两者沿用[工程快照](../../rededa_bussiness_package/redpcb/skills/project-snapshot/SKILL.md)的隔离和失效规则，不新增编辑器调用。

[布局概况](../../rededa_bussiness_package/redpcb/skills/layout-overview/SKILL.md)按 100 项分页，只返回统计和放置外接框。[工程快照](../../rededa_bussiness_package/redpcb/skills/project-snapshot/SKILL.md)按需采集器件、网络、引脚和物理形状，核对首尾清单及子引脚归属。Runtime 仅允许预定读操作调整分页位置或子对象查询的令牌，逐次检查参数、绑定和权限。查询页最多 20 条，不返回编辑句柄。

快照按编辑器连接保存在 Host 内存，不落盘。`capture` 取代旧编号，每段最多 40 次读取，达到单次预算的 65% 后在下一次读回处暂停。`continue` 只接受同一连接、任务和编号；采集失败丢弃中间结果。上限为 1000 个器件、10000 个网络、各 20000 个引脚和形状，超出时不发布。经 Host 发出的写入使同设计快照失效。`validate` 重读并比较已覆盖字段，不是全板修订号。外部编辑后不能直接用缓存决定写入。

工程师模型可见的编辑器工具按默认只读清单、能力声明和显式配置暴露，自主模式同样不携带编辑器全部工具 schema；`design_board_loops_inspect_v1` 属于默认只读工具。绑定的编辑器结果会把 `-0` 归一为 `0`，避免无损 JSON 输出校验拒绝含负零的板框或坐标结果。快照的可选轮廓读取被拒绝或工具不可用时保留其余清单并将 `boardLoops` 置为 null，取消、绑定变化或不合规轮廓数据仍使采集失败；能力失败结果显示 `tool_denied_or_failed` 时附带 `detail` 以便定位拒绝原因。

快照每页最多 200 条。全板引脚都有 `pinRefdes` 时批量归属，全部不带此字段时逐件查询；混合缺失不发布。`design_board_loops_inspect_v1` 可用时首尾复核外环和切口，不可用时 `boardLoops` 为 null，不能将外接框冒充实体。离线预览见[实测说明](../../rededa_bussiness_package/redpcb/bussiness/自动布局/05-批量读取与轮廓实测.md)。

受管工程子 Agent 同时拥有自主权限和自主交互模式时，使用 `rededa_execute_capability({ skill, input })` 调用[已注册的方法](capabilities/index.js)。当前支持[环境就绪核验](../../rededa_bussiness_package/redpcb/skills/start-environment/SKILL.md)、[坐标导出预检](../../rededa_bussiness_package/redpcb/skills/export-fpt-coordinates/SKILL.md#只读预检)、[丝印检查预检](../../rededa_bussiness_package/redpcb/skills/silkscreen-check/SKILL.md#只读预检)、[按位号查找器件](../../rededa_bussiness_package/redpcb/skills/find-component/SKILL.md)、[按位号相对移动器件](../../rededa_bussiness_package/redpcb/skills/move-component/SKILL.md)和[合并铜皮](../../rededa_bussiness_package/redpcb/skills/merge-copper/SKILL.md)。执行前需要核验本工程的实例。每次编辑器操作都通过原生工具调度，检查当步可见的工具定义、权限、取消信号和设计绑定。工程子会话记录一次调用及其内部工具顺序和结果，主控的 `rededa_project_status` 只多出 `capability.phase` 和可选的 `failureCode`。

[器件原地旋转](../../rededa_bussiness_package/redpcb/skills/rotate-component/SKILL.md)与移动共用[可编辑对象核验](capabilities/editable-component.js)。[旋转方法](capabilities/rotate-component.js)以最新位置为原点，要求 `rotated: 1` 并按整圈等价核对角度，位置、单位、面和封装不变；不保存。缺失回执或读回不符时锁定后续写入，复核不重新旋转。

最小闭环新板的坐标预检先按[启动器](launcher.js)核验安装目录，优先返回 `cli_after_save` 和 `executable`，另附可用的 `pdfExecutable`。不要求编辑器接口先失败。没有坐标程序时才检查编辑器用法，安装检查异常则停止。普通任务仍先查 `plctxt_usage`，仅明确的接口不兼容允许走备用路径。预检不执行程序、不保存、不确认导出产物。

丝印预检只调用 `inspect_silkscreen_check`。`hasTool(name, args)` 用当前工程在本步可见的工具定义校验参数，不下发调用。预检验证全量 DRC 的配置兼容性，保留缺层警告，不生成检查标记或违规数。

[矩形板框](../../rededa_bussiness_package/redpcb/skills/draw-rectangle-outline/SKILL.md)在开发版最小闭环的首笔写入中按层绘制。仅宿主分配的测试任务可用模拟分层查询。`mocked` 表示实际写入的回执已核对，`gaps` 标出模拟项，可继续开发实验，不能算独立核验通过。

接入新方法时，在原子 skill 的目录项指定正整数 `methodVersion`，在宿主注册同 ID、同版本的实现。只读方法通过 `query` 依次调用已声明的只读工具。宿主在调用前核验所有工具的绑定和参数，查询不改写最近的写入记录。写入方法只使用归属该 skill 的一种设计写入工具。分阶段调用时，`setup` 只允许该 skill 声明的免审批配置工具，每次创建前持久记录当前进度，回执异常就停止。需要实时对象标识时，由 `prepare` 返回 `writeArgs`，宿主按绑定工具的参数定义校验后才允许提交。注册不匹配时拒绝加载。没有执行方法的 skill 仍由工程师按正文操作。`capabilityExecution.timeoutMs` 是一次调用的总时限（默认 60000 毫秒），`pollMs` 是轮询间隔（默认 500 毫秒），两者均为正整数，后者必须小于前者。

`rededa_capability_runs` 保存各工程最近一次写入的任务摘要、调用标识、输入、编辑器身份、回执和核验记录。写入前无法持久记录时不提交。`unknown` 或 `unverified` 会暂停该工程的编辑器写入、文件修改和终端调用。恢复后先核实所有权和原编辑器，再用原参数调用，只查原任务的状态并读回对象。缺少任务回执、编辑器已更换或无法唯一核验时保持暂停，请用户人工核对。本版没有人工解除暂停的工具，不要删除记录或重发写入。

## 工程 Agent 持久状态

专用宿主不向模型注入通用 `skill` 工具的自动目录，避免本机编程技能要求工程师调用被策略禁用的工具。工程师仍用 `rededa_read_skill` 读取业务包。主控和受管工程师都可以用 `todo_write` 记录本会话的进度；进度记录失败不阻断独立工程操作。

工程师按任务和原子技能选择等效执行方法。独立步骤无法执行时，工程师先说明原因和缺少的结果，再按当前交互模式询问是否跳过。只有用户明确同意才在原工程继续。未接入交互客户端时，工程师在会话中留下问题和选项并暂停。必须满足的前提、策略拒绝和结果未知的写入不能跳过。

主控可在当前目录之外委派新工程。`workspaceFromCwd: true` 让工程子会话从创建起就归属设计所在目录，供工作区登记、侧窗和实例启动共同核验。旧会话的目录不改写；已登记在错误目录的同名设计仍返回 `directory_conflict`。

开发版自主模式支持[最小闭环](../../rededa_bussiness_package/redpcb/README.md#执行最小闭环)快捷派发。每次调用在用户的 `Downloads` 下独立创建 `rededa-minloop-<随机后缀>/minloop.rpcb` 的父目录和 `export` 子目录。只有工程师启动编辑器。`assigned` 表示任务已投递；工程师结束时自动把最终报告交回主控。网表不可读、格式无法识别或未选自主模式时，派发前返回原因。

V3 Logic 最小闭环将指定文件独占复制为测试板同级的 `input/netlist.txt`，把 SHA-256 保存在本轮委派中。导入只接受该 `input` 目录、匹配的格式和同一内容，发送前重新核实。已有工程的单独导入和普通文本输入不改路径。测试目录包含用户网表副本，不提交或公开分享。

完整工程编排能力依赖 base profile 提供的 `ctx.storageDomain`。插件激活时打开具名、版本化的 `rededa_project_agents` domain；其中的 controller 与 project 记录均由 zod schema 在 reopen 时校验，不写入 Session 对话日志。该服务保存全局交互模式、工程与所属子 Agent/主控身份、任务和实例阶段以及受限问题；进程重启后，已有工程记录先标为 `unverified`，此时子 Agent 只能看到用于重新核验的 `rededa_project_instance`，工程、子 Agent、主控、设计路径和工作区路径全部匹配后才恢复 skill、提问和编辑器能力。状态视图只包含身份、阶段、等待标记和失败代码，不包含任务正文、问题正文、选项、工具参数或 transcript。

`defaultInteractionMode` 只决定尚无持久 controller 记录时的默认值，可设为 `autonomous` 或 `restricted`；仓库本地 patch 明确使用 `restricted`。非法配置在插件加载时失败。domain 无法打开、版本不兼容或记录不符合 schema 时，工程编排工具不会注册；精简 profile 中已有的只读 `pcb_current_design` 仍可独立加载。

工程子 Agent 通过 `rededa_ask_user` 提问。单独修改提问路由不会授予文件、终端或编辑器权限。`autonomous` 直接用该子 Agent 的 `ctx.userQuestions` scope 等待用户回答，不通知主控。`restricted` 先持久化唯一问题 ID，再把原问题、说明、选项和多选设置作为 `rededa_restricted_question` 发给所属主控，并立即向子 Agent 返回 `pending`；主控在自己的 `ask_user_question` 中原样询问，然后用 `rededa_answer_question` 把匹配 ID 的答案送回同一工程子 Agent。问题和答案都按持久 ID 幂等处理：消息发送失败时，同一问题或同一答案可重试且不更换 ID；若答案已落盘但回送失败，子 Agent 再次提出同一问题可直接取得该答案。投递采用至少一次语义，接收方必须按问题 ID 去重。只有所属主控可回答。`rededa_set_interaction_mode` 只影响后来提出的问题；已等待的问题仍按原路由完成。受管子 Agent 不能调用通用 `ask_user_question`，避免绕过模式。

主控用 `rededa_project_status` 查看自己所有持久工程。每项只包含工程/子 Agent 身份、设计路径、Agent `running`/`inactive`、所有权 `verified`/`unverified`/`stale`/`conflict`、任务阶段、实例阶段、绑定阶段、等待标记和失败码；不包含任务正文、问题正文、答案、工具参数或 transcript。每次子 Agent 运行开始时任务阶段变为 `working`，正常结束、主控中断或异常结束分别落为 `completed`、`interrupted` 或 `failed`；等待受限答案时保持 `waiting`。目录缺失、同名冲突和恢复后未核验状态只会被报告，状态工具不启动软件、不创建替代子 Agent，也不修复所有权。通用 `send_message` 和 `interrupt_agent` 只允许主控指向其持久目录中唯一匹配的直属工程子 Agent；工程子 Agent 仍只能向 `lead` 回报。

当前没有显式的“关闭工程并释放持久所有权”工具。关闭编辑器只会让实例或绑定变为不可用，不会删除工程记录、改变所属主控或允许另一子 Agent 接管；需要彻底关闭或迁移时必须由后续专用恢复/关闭能力处理，不能手工复制记录或创建替代工程 Agent。

升级后确认 [project-state.js](project-state.js)、[interaction-router.js](interaction-router.js)和 [project-status-tool.js](project-status-tool.js)仍在 bundle 的 `files` 清单中，`package.json` 仍携带固定版本的 `zod`，且 [cordis.patch.yml](cordis.patch.yml) 保留 `defaultInteractionMode`。旧 `action-handoff.js`、`controller-approval.js` 和 `write-proposals.js` 不应继续打包或注册。运行 `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/interaction-router.test.mjs integrations/redpcb-host/tests/project-status-tool.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/project-tool.test.mjs`，核对跨 Host 生命周期恢复、首轮身份识别、失败投递重试、任务终态、状态脱敏、所有权冲突、受限相邻 Agent 控制及 domain 生命周期释放。

## 工程会话的设计 MCP 绑定

Windows 每次调用前重新读取本机连接表，核对设计、进程代际、监听端口和已连接套接字的归属。系统 `netstat` 不可用、未返回可用记录或监听行格式无法识别时，改用 `Get-NetTCPConnection`。不缓存上一次核验结果。

工程子会话（以及手动打开的旧独立工程会话）由宿主按会话 ID 找到唯一编辑器实例，核验设计后建立常驻 MCP 连接。连接只属于该会话：`mcp__pcb__<工具名>` 只出现在该会话的工具列表里，主控和其他子 Agent 看不到。每次调用前宿主重新核对进程、端口与进程代际；端口被复用或编辑器被替换时调用失败并报告原因，不会落到其他设计上。

会话开场即获得一段绑定说明：当前设计路径、连接状态（连接中 / 已核验 / 不可用及原因）、可用工具名，并要求不要向用户询问路径、MCP 服务、端口或工具选择。编辑器关闭后连接与工具随之撤下；会话销毁时释放连接；编辑器重启换端口后下一次需要工具时重新发现并重新核验。

主控选择「自主模式」（`rededa-autonomous`）后，归属已核验的工程子 Agent 可直接搜索、读写本机文件并使用宿主提供的 shell。它可使用当前绑定编辑器提供的兼容工具，包括业务包未列出的操作、外部网表导入、PDF 与器件坐标导出，无需逐项授权。新建、换板、另存不走绑定工具；原地保存仍只接受空参数，Gerber 仍写入当前设计的空 `gerber` 目录。切回受限预设后，后续调用按受限权限执行，无需重连编辑器。

Gerber 导出的 `films[].subclasses[].subname` 可使用编辑器返回的 `ETCH/TOP`、`VIA CLASS/BOTTOM` 等图层全名。斜杠只分隔图层类别和子层；Film 名、文件名前后缀仍按单个文件名片段校验。

受限模式和旧独立会话的默认候选是精选的查询/检查工具，以及[业务包能力声明](../../rededa_bussiness_package/redpcb/capabilities.json)中的全部业务工具。能力声明用 `skills` 记录每个工具所属的原子技能；工具是否可见不再取决于当前动作或最近读取的 skill。工程会话只获得当前编辑器实际提供且符合业务参数约束的声明能力。受管工程子 Agent 直接执行这些能力，不创建写入提案，也不回到主控逐次审批；每次调用仍重新核对工程绑定、取消状态和返回结果，绑定变化或结果未知时不会假定成功。保存声明限定空对象参数；返回编辑器回执与绑定路径，不提供独立文件内容验证。手动打开的旧独立工程会话不是受管子 Agent，仍使用自身会话的审批策略。需要额外的、业务包未声明的工具时可以在专用 profile 显式指定：

```yaml
- id: redagent-redpcb-host
  config:
    exposeTools: ['ecad_objects_children_v1', 'get_ipc2581_properties']  # 在声明能力之外追加工具名（不带 mcp__pcb__ 前缀）
    # 不设置 exposeWrites: true；全量暴露不是本试点的前提。
```

显式 `exposeTools` 替换适配器的默认查询集合，但不能隐藏业务包声明的能力，也不把额外工具变成业务能力。主控打开或新建不调用这些编辑器工具。旧独立会话的拒绝不自动重试；任何写请求已经发出但响应未知时都先核验设计，不假定没有写入。

### 双设计隔离验收

同时打开两块不同的设计，按下列顺序核对；每项都以工具的真实返回为准，不看模型措辞。

1. 主控会话：可用工具里不应出现任何 `mcp__pcb__*`（`rededa_project` 与 `pcb_current_design` 不受影响）。
2. 侧窗 A 调 `mcp__pcb__ecad_design_inspect_v1`，返回的设计名必须是 A 的文件名；侧窗 B 同样只能是 B。
3. 侧窗 A 调 `mcp__pcb__ecad_objects_list_v1`（或 `report_tool_status`），结果不得包含 B 的内容；往返一次后再核验一次，确认连接没有漂移。
4. 关闭 B 的编辑器：B 的可用工具消失并说明原因；A 的工具与调用不受影响。
5. 重新打开 B：B 下一次需要工具时重新绑定，核验结果仍是 B。

判定失败的情形：A 的调用落到 B、两窗返回同一设计、关闭编辑器后仍能调用、或主控会话出现 `mcp__pcb__*`。失败时保留两侧窗原话与对应会话日志，不要仅凭模型自述判定通过。

验收：在侧窗问「你绑定的 MCP 是什么、有哪些工具」，回答中的设计路径与工具名应只属于该设计；关掉编辑器再问，应报告不可用原因而不是要求用户提供路径；主控会话不应出现 `mcp__pcb__` 工具。升级后用两个真实设计复查隔离：在任一设计中调用工具，结果只能指向其自身设计。

## 主控规则

使用仓库本地链接安装时，插件加载[主控业务规则](../../rededa_bussiness_package/主控Agent/skill.md)，并通过系统提示自动提供给普通根会话。子会话和独立 PCB 设计会话不注入该段。开启开发动作时，主控额外获得[开发场景规则](../../rededa_bussiness_package/主控Agent/development.md)。受管工程师在完整任务交付后可调用 `rededa_list_skills` 查看全部已启用产品 skill，并用 `rededa_read_skill` 按需读取任意列出的正文；仓库开发配置还会列出 `pcb-min-loop`，产品配置不会。skill 读取只提供指令，不改变其工具权限。

主控不再用 `rededa_assign_action` 选择每一步动作，也不使用 `rededa_approve_write` 放行工程写入。它通过 `rededa_project` 一次交付完整目标，由同一工程子 Agent 自行选择、组合和切换 skill。用户后来确认保存时，主控把“原地保存、不另存、不关闭、报告回执”作为后续任务发给原工程师，无需重建工程。验收时检查完整任务只派发一次、主控没有 `mcp__pcb__*` 工具、子 Agent 能读取完整目录并直接执行声明能力，同时仍能在绑定变化、取消或未知结果时停止。

## 在普通主控对话中创建或打开工程

恢复受管工程侧窗时，持久实例与当前编辑器连接都就绪后才提供单项能力。仅连接成功不能清除上次的 `BINDING_NOT_READY`。实例仍在绑定、上次仅绑定失败，或就绪实例正在重连时，工程师先按原分配参数调用一次 `rededa_project_instance`。这些状态只复核绑定，不重新启动编辑器。返回 `ready` 后在下一步使用新声明的工具；仍失败则停止并报告，不重放历史编辑。

Windows 主控工具 `rededa_project` 接受 `create` 或 `open`。例如「在当前工作目录新建名为 demo 的 PCB」或「打开 `D:\Boards\demo.rpcb`」。可提交完整路径，也可给文件名和可选目录；省略目录时使用主控会话的实际工作目录。主控只解析路径、保存完整任务背景并创建或恢复唯一的持久工程子 Agent，不执行文件存在性检查、窗口预留或原生启动。返回 `status: "assigned"` 表示任务已交给子 Agent，不表示编辑器或 MCP 已就绪。

工程师先调用 `rededa_project_instance`，再执行完整任务。宿主按路径重新计算设计标识，核对当前执行地址、主控、持久任务、工作区、Windows 平台和 `danger-full-access` sandbox，再检查文件、预留窗口、启动或复用 RedPCB 并核验绑定。恢复同一任务沿用原 `action` 和路径；`ready` 只重新核验绑定。显式 `open` 是新任务，会重新检查原生实例。启动结果未知时不允许再次启动。

打开要求目标是已有普通文件；新建要求目标尚不存在，并由 RedPCB 在目标路径直接生成空白板。创建遇到已有目标会拒绝，不能改用空文件占位、直接覆盖或未经用户选择切换到打开模式。宿主等文件写盘非空后才进入绑定阶段，并用实际返回路径排除启动到错误文档。

启动器先按完整设计路径复用已经打开的目标，不根据前台窗口选择工程。目标未打开时，它核验 `RedEDA.exe` 的 `HomeIpcResponder` 是否仍由该 HOME 进程监听：服务已就绪就直接复用，HOME 正在启动就等待，HOME 未运行才启动一次并等待服务就绪，然后再启动 RedPCB。残留的 `RedIpcnetRegistry.exe`、旧日志端口或其他 RedEDA 软件窗口都不单独算 HOME 就绪；启动器不会关闭、重启或接管用户已经打开的其他软件。HOME 未能在时限内形成经过进程路径核验的 IPC 监听时，返回 `home_start_failed`、`home_not_ready` 或 `home_observation_failed`，并且不启动 RedPCB。

开发版在启动独立 Host 前设置 `REDAGENT_NATIVE_PCB=1` 后，受管工程师启动的新 RedPCB 进程会收到 `REDAGENT_PANEL=1`、`REDAGENT_REPLACE_COPILOT=1`、`REDAGENT_WEBVIEW=1` 和 `REDAGENT_DESIGN_URL`。链接指向本机 3081，在 `rededaDesign` 后为原工程子会话追加 `rededaParent`，为派生执行会话追加 `rededaController`。两种链接均核对主控，找不到对应子会话时不创建空白会话。工程师可先于桌面路由文件发布开始工作，因此启动器使用已核验的当前委派，在启动 PCB 前再次核对归属，不靠路由文件猜测或新建会话。开关及链接不传给 HOME；既有编辑器只复用，不重启、不热改侧栏。侧栏仍需[原生插件及 WebView2](../rededa-native/README.md)，启动成功不代表页面已登录或绑定。

同目录的两块板可以在一条主控消息中指定两个不同名称，例如「在当前目录创建 `board_a` 和 `board_b`」。工具用 `names: ["board_a", "board_b"]` 接收这一批请求，分别创建两个持久工程子 Agent；部分派发成功时返回 `partial` 和逐项结果。不要重新派发已经成功的工程。

`rededa_project` 派发本身不启动原生程序。两个 RedEDA 预设均提供启动原生 GUI 所需的 `danger-full-access` sandbox；单靠该 sandbox 不会授予自主权限。默认预设为 `rededa-restricted`，在所属主控会话选择 `/permission rededa-autonomous` 可启用自主权限。独立设计侧窗不是受管工程子 Agent，仍在自己的会话申请审批。主控和无关子 Agent 看不到 `rededa_project_instance` 或绑定编辑器工具，即使缓存了定义也会在任何原生操作前被拒绝。

新建需要现有本地目录、支持硬链接的卷和纯可打印 ASCII 路径；打开已有设计不受 ASCII 限制。独立设计会话仍返回 `legacy_session_requires_migration`，不自动转成受管子会话。

### 跨主控调度

同一独立 Host 中，主控可按完整路径对不同工程分别发起 `open`，无需先打开旧主控。稳定 `designId` 对应物理设计、窗口预留和能力检查点；`sessionId`、状态中的 `projectId` 和 `childSessionId` 对应当前执行会话。原创建者沿用原地址，其他主控按设计和主控确定各自的子会话。切回时恢复该主控自己的历史，既不复制其他主控对话，也不修改 Session 的创建关系。问题与结果由当前主控及其子会话处理。

只有上轮已完成或失败、工程师不在运行、没有待处理问题、没有未决能力写入且实例状态可确认的工程才可重新分派。占用或结果未知时停止；原主控不能凭过期目录向移交后的工程发消息或中断它。任务已投递但侧窗登记失败时返回 `assigned` 和 `companion_route_unavailable`，先查任务状态，不重复派发。侧窗切换将重建临时来宾窗口，切换前保留未发草稿。

## 在独立 RedAgent 中启用

1. 确认打开的是 **RedAgent 的 3081 实例**，不是日常 DSH 的 3080。在该实例的插件管理器中把绝对目录 `C:\Repos\redAgent\integrations\redpcb-host` 作为本地 bundle 安装并启用；如果通过管理工具操作，使用 `plugin_manager` 的 `install_bundle`。该包无安装脚本，并声明固定版本的 `zod` 运行时依赖。`application: applied` 表示生效，其他状态按 `nextStep` 操作。
2. 如果界面隐藏了插件管理入口，可停止 RedAgent Web（不停止 PCB 编辑器），从本仓库根目录在独立 PowerShell 中使用受支持的 profile 安装命令，然后用原参数启动 RedAgent：

   ```powershell
   $env:DSH_HOME = Join-Path $env:USERPROFILE '.dsh-redagent'
   pnpm run dsh plugin --profile web add ./integrations/redpcb-host
   # 安装成功后，以相同 DSH_HOME 启动；不要在另一个窗口重复启动服务。
   pnpm run start:web --port 3081
   ```

3. 在两个已打开的不同设计侧窗分别问「请调用 `pcb_current_design` 核验我绑定的设计」。以会话中的实际工具调用和返回路径为准，不能只看回答或窗口标题。工具不会根据前台窗口或日志最后出现的端口回退。若返回 `unavailable`，先检查对应设计是否仍打开、是否只有一个匹配实例、MCP 是否运行。
4. 禁用时在同一个 profile 的插件管理器中停用 `redagent-redpcb-host` bundle；也可停服后在上述 `DSH_HOME` 中执行 `pnpm run dsh plugin --profile web remove redagent-redpcb-host` 再启动。不删除 PCB 文件及历史会话。

## 开发验证

本仓库已安装依赖并完成构建后，在根目录执行：

```powershell
node --test integrations/redpcb-host/registration.test.mjs integrations/redpcb-host/identity.test.mjs integrations/redpcb-host/project-tool.test.mjs integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/tests/business-actions.test.mjs integrations/redpcb-host/tests/action-handoff.test.mjs integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/min-loop.test.mjs integrations/redpcb-host/tests/adapter.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/bound-registration.test.mjs integrations/redpcb-host/tests/handoff.test.mjs integrations/redpcb-host/tests/delegated-approval.test.mjs
```

注册测试使用真实 Cordis、Native 工具注册及执行管线，在内存中提供 Agent 注册表与检查器；适配器测试单独验证本机服务的查找与核验。均不代替运行中的 PCB 侧窗验收。Host 的查询需要 Windows、PowerShell 7 及可用的本地 RedPCB MCP；更换软件实例或端口后会重新核验。受管工程子 Agent 的直接写入只适用于业务包声明且与当前 MCP schema 兼容的能力，不扩大到未声明工具或其他会话。

Runner 的 `inspectWrites(childId, runId)` 仅返回指定设计与任务的写入步骤、步内序号、调用、能力版本与状态。未关联的历史记录不会被推断为已完成。该内部查询不访问编辑器，也不解除设计锁。

`previewComponent(request, exec)` 是受管工程师的内部只读预检。输入为器件配方参数，执行上下文由 Host 提供。成功返回 `previewed`、四步清单和 `executable: false`。它不核实器件实际状态，不登记执行意图，不注册模型工具。

绑定就绪的自主工程师可用 `rededa_preview_component_plan` 预览器件移动与旋转。仅在用户要求预览时调用，收到 `previewed` 后停止。该结果不证明器件存在、可编辑或操作已执行。

用户直问只在工程窗口答复。同次激活含委派时，工程师写一次最终答复，Host 从首行提取“摘要：”及结论（含前缀不超过 240 个 UTF-16 代码单元），通过完成通知发给主控，完整证据保留在工程会话。缺少合规摘要时提示核对原报告。委派中的 send_message 仅用于带【进度】【求助】【异常】【确认】前缀的中途消息；用户确认走 rededa_ask_user。

### 电路理解报告

HOME 重启后，所有者从工程侧栏直接提问时，Host 按持久化工程归属恢复原主控，核对其工程目录后再投递。已归档的会话不自动恢复。新一轮手动提问可以在侧栏直接答复，不复用旧报告，仍禁止写入；主控委派的分析保持报告核验要求。

主控用 `rededa_project` 的 `circuit-evidence` 动作打开指定已有工程。该任务禁止编辑器写入和本地写入工具，恢复后尚未核验工程归属时仍保留只读和正文过滤限制。工程师仍通过真实工程绑定、skill 目录和快照能力取证，最后调用 `rededa_submit_circuit_report`。Host 在同一能力运行时核对连接，保留格式错误和拒绝项，并把模型解释逐项标为未核验。空连接报告和缺少解释的主题保持可见，`answerComplete` 固定为 false。

Host 只在报告工具的最终成功结果被确认后生成本轮最终文本，该步骤不请求模型改写。查询步骤中的模型正文不展示也不写入模型历史，包含省略文本块起始标记的流；推理、工具调用、错误和真实用量继续保留。私有 replayState 随正文过滤移除。未提交有效报告时只显示未验收提示。报告标明采集时间、历史快照和非原子采集限制。新输入、新轮次、任务变更、编辑器重连和失败结果不能复用旧报告；自动运行上下文更新不视为新输入。普通工程任务保持既有行为。

升级后保留 profile 中 redpcb-host 插件配置及 bundle 的 `circuit-evidence.js` 文件，重新构建并重启 HOME 使用的 Host。用 `node --test integrations/redpcb-host/tests/circuit-evidence.test.mjs` 验证打包清单、拒绝连接、失败结果、文本流过滤、上下文更新、旧报告隔离和普通任务，再通过 HOME 验证一次只读分析。报告须显示 Host 生成，错误连接只能出现在拒绝项中。持久化项目 assignment.scenario 增加 circuit-evidence，既有记录仍有效；旧版本不支持读取含该新值的记录，不支持降级恢复该任务。
