---
name: pcb-min-loop
description: 在已由主控打开或新建的 PCB 设计上执行“制造交付准备”的 17 步最小闭环（就绪核验→两层板框→导网表→放置→查找/移动/旋转器件→两块铜皮→合并→挖洞→丝印检查→全板缩放→Gerber/PDF/器件坐标导出→保存→退出）。执行前先做第 0 步环境预检，本机缺能力时先报主控再决定是否继续。由主控通过 rededa_assign_action 派发，不用于单点动作。
---

# PCB 最小闭环（组合业务 Skill）

## 执行前提

- 设计已由主控通过 `rededa_project` 新建或打开，本会话已绑定该设计的工具；**不要新建、换板、另存或覆盖**，也不要向用户询问设计路径、MCP 端口或工具选择。
- 网表路径与格式、制造文件输出目录、板框尺寸/单位、预期器件与网络数由主控在任务里给出；缺失时只向主控回报缺口，不要自行猜测或使用别的文件。
- 每次写操作都由宿主转发主控审批。返回 `not_approved`、`action_changed` 或结果未知时立即停止：不重试、不换工具、不改参数。
- 本文里的工具名、层名、错误码是**小抄，不是事实来源**：调用前以本机工具列表与层表为准。名字对不上时按“能力缺失或已改名”上报，不改名硬试；文件里的示例数字（器件数、尺寸）只当格式样例。

## 执行顺序

0. **环境预检（门槛，不改设计）**：`bridge_ping_v1` 要得到 `pong:true`；再探两项只读能力——`plctxt_usage`（器件坐标）与 `inspect_silkscreen_check`（丝印检查）。返回 `CAPABILITY_NOT_FOUND`、`PLCTXT_NATIVE_BINDING_MISMATCH` 即视为该能力在本机不可用，先向主控报“缺哪项能力”，由用户决定继续还是中止；用户选择继续时，对应步骤跳过后必须标“未核验”，不得写成已完成。任一项探测不通就停下，不进入任何写操作。
1. **就绪核验**：`ecad_design_inspect_v1` 确认设计与绑定一致；`design_setting_design_inspect_v1` 读当前板单位与精度；`ecad_objects_list_v1` 记录板面现状。后续坐标一律用**当前板单位**（常见为 mil；1 mm = 39.3700787 mil）。
2. **画板框（两层各一笔）**：`design_copper_rect_cc_initialize_v1` → `design_copper_rect_cc_configure_v1`（层用 `BOARD GEOMETRY/DESIGN_OUTLINE` 与 `BOARD GEOMETRY/OUTLINE`，class 真名带空格，非导体层 `fill` 必须 `unfilled`）→ `design_copper_rect_cc_create_v1` 传两个对角点。先画 `DESIGN_OUTLINE`，再画 `OUTLINE`；只画 `DESIGN_OUTLINE` 时第 4 步会“成功”但 `num_placed:0`。层名不确定时先用 `design_draw_line_layers_inspect_v1` 查层表，不要猜。
3. **导入网表**：`import_netlist`。`source` 二选一：`kNetlist`（第三方/Pads 纯文本 `.net/.tel/.txt`）或 `kNetlistV3`（文件头含 `REDEDA_MAGIC`，用 `{"source":"kNetlistV3","netlist_v3_type":"kNetlistV3Logic"}`）；拿不准先用 `get_netlist_import_options`。选错不报错但器件/网络数为 0。导入后用 `ecad_objects_list_v1` 分别统计器件数与网络数，与网表实际数核对。若回执报 `NETLIST_IMPORT_BINDING_EXCEPTION` 而计数正确，按成功继续走，**不要重导**（重导会把同一批器件再合并一次，没有回滚）。
4. **放置器件**：`get_plc_ntl_comps_options` → `configure_plc_ntl_comps`（四个字段必须包在 `config` 里：`{"config":{"mode":"place_all","position_mode":"kAroundKeepin","edges":["kTop"],"layer":0}}`；平铺到顶层会被 `INVALID_CONFIG` 拒，也不要再套一层 `position`）→ 把返回的 `effective_config` 如实报告 → `confirm_plc_ntl_comps` 带 `confirmation_id` 与 `user_confirmed:true`。成功判据是 `place_result.num_placed` 等于第 3 步实际导入的器件数（数字来自网表，不来自本文）；`unplaced_footprint_count` 成功与失败都为 0，不能当判据。
5. **查找器件**：`design_findbyname_query_v1`（`object_type` 为器件，如 `component`，给目标位号）证明器件已可定位（`locatable:true`）。
6. **移动器件**：`ecad_objects_list_v1`（`view` 取可编辑）按位号取 `symbol` token；`component` token 可能不可编辑。`ecad_move_by_token_v1` 传 token 与增量坐标，回读 `xy` 核对。
7. **旋转器件**：同样取 `symbol` token；`ecad_rotate_by_token_v1` 显式传枢轴点（建议取该器件当前位置）与角度（正角度逆时针），核对 `rotation` 增量与 `xy`。
8. **两块铜皮**：`design_copper_rect_cc_create_v1` 在同一导体层画两块**相互重叠**的矩形（只贴边不算重叠），用 `ecad_objects_list_v1` 记录两块铜皮的 token。
9. **合并铜皮**：`design_copper_merge_check_v1` → `design_copper_merge_apply_v1`（主铜皮 + 待合并列表）→ `design_copper_merge_status_v1` 确认完成并取得合并后的新 token。
10. **挖空洞**：用第 9 步的新 token，`design_void_rectangle_create_sized_v2` 在铜皮内部挖一个矩形空洞（示例 10×10 mm，显式单位）。`anchor` 是矩形**左下角**而不是中心，按中心给会整体偏半个宽高；锚点按当前板精度取整（精度见第 1 步读到的设置），先由铜皮边界推出可用内切范围再定。
11. **丝印检查**：`inspect_silkscreen_check` 读当前配置 → `run_silkscreen_check_drc` 执行并记录真实违规数。
12. **全板缩放**：`ecad_display_zoom_fit_v1`。
13. **导出 Gerber**：`export_gerber`（可先 `get_gerber_export_defaults`）。**落盘位置由原生决定，传入目录不保证被采纳**，回执里也没有文件清单：去设计文件同级 `gerber\` 子目录列目录，数文件、看是否 0 字节，作为唯一核验；传入目录为空不一定是失败。
14. **导出 PDF**：`pdf_open` → `pdf_set` 写入输出路径（键名先用 `pdf_usage` 或 `pdf_get_command` 核对）→ `pdf_export` → `pdf_close`，核验目标文件落盘非空。
15. **导出器件坐标**：`plctxt_open` → `plctxt_set` 写入输出/放置文本文件参数（键名先用 `plctxt_usage` 核对）→ `plctxt_export` → `plctxt_close`，核验目标文件落盘非空。
16. **保存**：`ecad_file_save_v1` 空对象调用一次，原地保存、不另存、不关闭、不自动重试；以编辑器回执判定成功、失败或结果不明。
17. **退出**：仅在第 16 步收到成功回执后调用 `ecad_file_exit_v1`。

## 成功证据

汇报必须同时给出客观证据，不以“已完成”代替：

- 第 0 步预检三项的真实返回，以及由此判定的缺失能力清单；
- 17 步状态清单，区分“已核验”与“已执行但证据缺失”；
- 导入后的器件/网络计数核对结果；
- `place_result.num_placed` 与未放置数（应为 0）；
- 铜皮数量 2→1、合并状态、空洞创建结果；
- Gerber / PDF / 器件坐标的**实际**路径、文件数、非空状态（Gerber 看设计目录下 `gerber\`，不是看传入目录）；
- 保存回执（编辑器回执，非独立落盘核验）与退出结果。

## 停止规则

- 第 0 步预检发现能力缺失且用户未明确要求继续：不进入任何写操作，直接报告缺失项与影响范围。
- 任一写操作失败或结果未知：立即停止后续写操作，报告卡在哪一步、原因与已完成步骤，禁止盲目重试。
- 第 16 步保存失败或结果未知：严禁执行第 17 步退出。
- 第 4 步放置未完成：第 5 步起的器件相关步骤停止并报告。
- 导出文件为空或缺失：判定闭环未通过，定位对应导出步骤，不宣称制造交付完成。
