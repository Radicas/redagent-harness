---
name: draw-rectangle-outline
description: 当用户要求在当前 PCB 上新增矩形板框或矩形 outline 轮廓时使用。区分设计板框与普通矩形，并给出实测可用的画框调用路径（含 BOARD GEOMETRY 层名、fill 限制、自动放置所需的 OUTLINE 层）。不用于普通铺铜、替换或修改已有板框。
---

# 画矩形板框或轮廓

## 先确认用户要画什么

"板框"可能指两种对象。先看用户原话和主控已确认的交接信息；尺寸、中心点或当前板为空都不能说明类型。类型不明确时，在提交任何写入提案前问：**"你要画的是定义整块板外形的设计板框（整块板只能有一个），还是其他轮廓层上的普通矩形（可以有多个）？"** 保留已给的尺寸，不要求用户重述。已明确类型就不重复问。

| 用户选择 | 目标层与对象 | 已有轮廓时怎么办 |
|---|---|---|
| 定义整块板外形的设计板框 | `BOARD GEOMETRY/DESIGN_OUTLINE`，只能用铜皮画 | 一个设计只允许一个设计板框。已有则停止新增；不删除、不替换，不改用普通矩形。 |
| 板子外形 / 需要被自动放置和布线识别 | `BOARD GEOMETRY/OUTLINE` | 可有多个。自动放置（quickplace）只读这一层。 |
| 其他 outline 层的普通矩形 | 在所选的其他 outline 层，创建普通矩形对象 | 可以有多个。保留已有轮廓，只新增本次矩形；不占用设计板框层。 |

`DESIGN_OUTLINE` 与 `OUTLINE` 是两个不同的 subclass，不要互换，也不要因为名字相近就只画一个。用户只说"画个板框"而后续可能要放置器件时，两层都画（见下文"给自动放置准备板框"）。选了普通矩形但没说哪一层时，询问用途或目标层；若能读到适用层，列出实际选项让用户选择。若类型、层或对象要求相互冲突，说明冲突，等用户决定，不写入。

## 已验证的调用路径

板框是矩形对象工具（Rect CC）的一个**用例**，不是它的定义：同一套三连，把 class 换成 `BOARD GEOMETRY`、subclass 换成对应轮廓层、fill 换成 `unfilled`，就落在非导体层上。工具本身不绑定用途（能力与参数契约见 `create-copper-rectangle`），本节只记板框这条路径：

1. `design_copper_rect_cc_initialize_v1` —— 初始化矩形命令（会话级，与用途无关）。
2. `design_copper_rect_cc_configure_v1` —— 一次设全，示例（`OUTLINE` 层同理）：
   ```json
   {"options":{"class":"BOARD GEOMETRY","subclass":"DESIGN_OUTLINE","fill":"unfilled","grid_mode":"none"}}
   ```
3. `design_copper_rect_cc_create_v1` —— 传两个对角点，坐标为**当前板单位**（本板为 mil，不接受 mm 后缀）：
   ```json
   {"first":[-1181.1,-787.4],"second":[1181.1,787.4]}
   ```

单位换算：1 mm = 39.3700787 mil。宽 60 mm × 高 40 mm 且中心在原点时，半宽/半高为 `±1181.1 / ±787.4` mil（取到 0.1 mil）。`grid_mode:none` 避免吸附产生取整偏差；不要把 mm 数值直接当 mil 传。

## 层的真相与三条死路

- class 真名是 `BOARD GEOMETRY`，**带空格**。写成 `BOARD` 报 `UNSUPPORTED_CLASS`；写成 `CONDUCTOR` 报 `LAYER_NOT_FOUND`（该 class 下没有 `DESIGN_OUTLINE`/`OUTLINE` subclass）。这两个错误不必再试第三次。
- 非导体层的 `fill` 必须是 `unfilled`。填 `dynamic_solid`/`dynamic_crosshatch` 会被拒绝（`DYNAMIC_REQUIRES_CONDUCTOR`）。
- `design_draw_rectangle_create_v1` **画不了板框**：layer 填 `BOARD/DESIGN_OUTLINE` 或 `BOARD/OUTLINE` 都报 `Requested layer could not be confirmed`。不要用它绕，也不要用普通线对象代替铜皮板框。
- 不确定当前板真实的 class/subclass 名时，先用 `design_draw_line_layers_inspect_v1` 列出层表再取值，不要靠猜。（本节三条死路观测于 2026-12 / RedEDA 3.0；哪天某条通了，删掉该条，而不是放宽判据。）

## 给自动放置准备板框

这是最容易踩空的依赖：`confirm_plc_ntl_comps` 做自动放置（quickplace）时**只读 `BOARD GEOMETRY/OUTLINE`**。只画了 `DESIGN_OUTLINE` 时，放置会"成功"返回 `num_placed:0`、`unplaced_footprint_count:0`，同时 `%TEMP%\rededa_log\quickplace.log` 是 0 字节——表面无错，实际一个器件没放。

所以只要后续可能放置器件，就在画完 `DESIGN_OUTLINE` 后再画一个**同尺寸**的 `OUTLINE` 矩形（reconfigure 的 subclass 后重新 create，两笔共约 0.4 秒）。放置返回后若 `num_placed` 为 0，直接补 `OUTLINE` 层再重跑放置，不要先去查器件库或网表。（观测：2026-12 / RedEDA 3.0，`num_placed:0` 伴随 `quickplace.log` 为 0 字节。）

## 按所选类型验收

- 每笔 create 返回 `state:completed`，且 `created_count` 比上一笔递增。
- 层名有两种等价写法：`ETCH/TOP` 与 `CONDUCTOR/TOP` 指同一层；configure 的回显可能与 create 的 `last_result.layer` 写法不同，不要因写法差异判定失败。核验以 create 的 `last_result` 和对象列表读回为准。
- 读回新增对象，核对层、对象类型、闭合状态、位置和宽高。若为铜皮设计板框，还须确认设计板框总数恰好为一。
- 按用户单位报告实际尺寸和网格取整偏差；没有读回证据的项标为"未核验"。注明本次未保存。

## 没做成或说不准时

- 审批被拒时停止。
- 层或参数被工具拒绝时报告工具返回的原始原因；对照上文"三条死路"判断该改 class、改 fill 还是换工具，不逐个枚举试错，不自行换到别的层。
- 写入超时或结果未知时先做只读核验（对象列表 / 板框数量），不能确认则报告未知，**禁止自动重试**（同一位置会叠出重复矩形）。
