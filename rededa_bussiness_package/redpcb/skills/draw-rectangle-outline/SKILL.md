---
name: draw-rectangle-outline
description: 当用户要求在当前 PCB 上新增矩形板框或矩形 outline 轮廓时使用。区分设计板框与普通矩形，并给出实测可用的画框调用路径（含 BOARD GEOMETRY 层名、fill 限制、自动放置所需的 OUTLINE 层）。不用于普通铺铜、替换或修改已有板框。
---

# 画矩形板框或轮廓

## 先确认用户要画什么

“板框”可能指两种对象。先查看用户原话和主控已确认的交接信息。尺寸、中心点或当前板为空，都不能用来判断对象类型。类型不明确时，在写入前先问：**“你要画的是定义整块板外形的设计板框（整块板只能有一个），还是其他轮廓层上的普通矩形（可以有多个）？”** 保留用户已提供的尺寸，不要求用户重述。类型已明确时不要重复询问。

| 用户选择 | 目标层与对象 | 已有轮廓时怎么办 |
|---|---|---|
| 定义整块板外形的设计板框 | `BOARD GEOMETRY/DESIGN_OUTLINE`，只能用铜皮画 | 一个设计只允许一个设计板框。已有则停止新增；不删除、不替换，不改用普通矩形。 |
| 板子外形 / 需要被自动放置和布线识别 | `BOARD GEOMETRY/OUTLINE` | 可有多个。自动放置（quickplace）只读这一层。 |
| 其他 outline 层的普通矩形 | 在所选的其他 outline 层，创建普通矩形对象 | 可以有多个。保留已有轮廓，只新增本次矩形；不占用设计板框层。 |

`DESIGN_OUTLINE` 和 `OUTLINE` 是不同的 subclass，不要互换。若用户只要求“画个板框”，且后续可能要放置器件，应同时绘制两层（见“给自动放置准备板框”）。

用户选择普通矩形但未指定层时，询问用途或目标层。若能读取适用层，列出实际选项供用户选择。类型、图层和对象要求冲突时，说明冲突并等待用户决定，不要写入。

## 最小闭环的自主调用

仅在宿主分配的最小闭环新测试板上，将本操作作为首次写入。用 `rededa_execute_capability` 一次提交两层，示例：

```json
{"skill":"draw-rectangle-outline","input":{"x":0,"y":0,"width":150,"height":100,"unit":"mm","layers":"both"}}
```

`x`、`y` 为左下角，宽高为正。单位可用 `mm`、`mil`、`inch`、`um` 或 `cm`。`layers` 可选 `DESIGN_OUTLINE`、`OUTLINE` 或 `both`。宿主按当前板精度换算后逐层配置、创建并核对回执；含放置层时还核对放置外接框。

返回 `mocked` 时，报告实际尺寸、图层、未保存和 [REDEDA-001](../../bussiness/最小闭环实验/接口缺口.md) 的模拟项。只在本实验中继续，不再手动画框。`blocked` 时不换工具重试。`unknown` 或 `unverified` 时停止编辑，原参数只用于复核，禁止重画。普通工程不使用此模拟路径。

## 已验证的调用路径

使用矩形对象工具（Rect CC）绘制板框时，设置 class 为 `BOARD GEOMETRY`、subclass 为目标轮廓层、fill 为 `unfilled`。工具本身不判断对象用途；能力与参数说明见 `create-copper-rectangle`。板框调用顺序如下：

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

## 层名与工具限制

- class 名为 `BOARD GEOMETRY`，中间有空格。写成 `BOARD` 会报 `UNSUPPORTED_CLASS`；写成 `CONDUCTOR` 会报 `LAYER_NOT_FOUND`，因为该 class 下没有 `DESIGN_OUTLINE` 或 `OUTLINE` subclass。不要继续尝试其他拼法。
- 非导体层的 `fill` 必须是 `unfilled`。填 `dynamic_solid`/`dynamic_crosshatch` 会被拒绝（`DYNAMIC_REQUIRES_CONDUCTOR`）。
- `design_draw_rectangle_create_v1` 不能绘制板框。`layer` 使用 `BOARD/DESIGN_OUTLINE` 或 `BOARD/OUTLINE` 都会报 `Requested layer could not be confirmed`。不要改用该工具或普通线对象绘制板框。
- 不确定当前板的 class 或 subclass 名时，先调用 `design_draw_line_layers_inspect_v1` 读取层表。（以上限制观测环境：RedEDA 3.0，2026-12。）

## 给自动放置准备板框

自动放置（quickplace）由 `confirm_plc_ntl_comps` 执行，且只读取 `BOARD GEOMETRY/OUTLINE`。如果只绘制了 `DESIGN_OUTLINE`，工具可能返回“成功”，同时 `num_placed:0`、`unplaced_footprint_count:0`；实际没有放置器件，`%TEMP%\rededa_log\quickplace.log` 也会是 0 字节。

若后续可能放置器件，在 `DESIGN_OUTLINE` 绘制完成后，再绘制一个**同尺寸**的 `OUTLINE` 矩形。重新配置 subclass 后再次调用 create 即可。实测两次绘制共约 0.4 秒。

最小闭环固定使用 `BOARD GEOMETRY`，先 `DESIGN_OUTLINE` 后 `OUTLINE`，同一外接框；`fill=unfilled`、`net=""`、`grid_mode=none`、`corner=orthogonal`、`rect_mode=draw`。使用板单位和精度换算，不把某块板的 mils 坐标硬编码到其他设计。放置数为 0 时停写，只读核对层、边界与放置回执，禁止自动补画或再次放置。

`CREATE_FAILED / shape_create` 表示原生创建未返回有效对象，不是明确的参数非法。保留原请求、配置回显和错误阶段，只读核对矩形状态及放置边界；`created_count=0` 或放置边界为空都不能证明设计层未写入。不得换参数重画。

## 按所选类型验收

- 每笔 create 返回 `state:completed`，且 `created_count` 比上一笔递增。
- 层名有两种等价写法：`ETCH/TOP` 与 `CONDUCTOR/TOP` 指同一层；configure 的回显可能与 create 的 `last_result.layer` 写法不同，不要因写法差异判定失败。核验以 create 的 `last_result` 和对象列表读回为准。
- 读回新增对象，核对层、对象类型、闭合状态、位置和宽高。若为铜皮设计板框，还须确认设计板框总数恰好为一。
- 按用户单位报告实际尺寸和网格取整偏差；没有读回证据的项标为"未核验"。注明本次未保存。

## 没做成或说不准时

- 宿主策略拒绝时停止。
- 层或参数被工具拒绝时，报告工具返回的原始原因，并根据上文的工具和图层限制判断是否需要调整 class、fill 或工具。不要逐个枚举试错，也不要擅自改用其他图层。
- 写入超时或结果未知时先做只读核验（对象列表 / 板框数量），不能确认则报告未知，**禁止自动重试**（同一位置会叠出重复矩形）。
