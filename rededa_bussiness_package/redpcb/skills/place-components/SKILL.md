---
name: place-components
description: 将导入网表后处于未放置状态的器件批量放置到板面上。当用户要求放置器件、Place Components、把器件摆到板上或放置全部器件时使用。仅处理放置方向，不用于移动/旋转单个器件。
---

# 放置器件

## 用户要办什么事

网表导入只是建立了器件、封装与网络的逻辑连接，器件此时**没有物理位置**。本动作把未放置器件一次性放到板面上，使其具备可定位、可移动、可导坐标的实体。

## 动手前要弄清什么

- **放置范围**：全部器件，还是按房间/按页号/仅选中器件（`place_all` / `place_by_room` / `place_by_page_num`）。
- **放置参考**：以哪个方向/哪条边的 Route Keeping 为基准（无 Keepin 时器件会被铺到板框之外的空处，属正常行为，需向用户说明）。
- **前置业务提醒**：通常应在板框与网表都已就绪后再放置。**自动放置只认 `BOARD GEOMETRY/OUTLINE` 层**；板上只有 `DESIGN_OUTLINE` 时，本步会返回 `num_placed:0`、`unplaced_footprint_count:0`，`%TEMP%\rededa_log\quickplace.log` 为 0 字节——表面无错，实际一个器件都没放。前置自检：先确认 `OUTLINE` 层存在，再确认网表里真有器件。（观测：2026-12 / RedEDA 3.0）

## 怎么做

1. `get_plc_ntl_comps_options`：确认当前可用的模式与位置选项。
2. `get_plc_ntl_comps_display_info`：读取已放置数与 `unplaced_footprint_count`，作为放置前基线。
3. `configure_plc_ntl_comps`：写入配置，例如 `{config:{mode:"place_all", position_mode:"kAroundKeepin", edges:["kTop"], layer:0}}`。**注意**：`position_mode`/`edges`/`layer` 与 `mode` 同层平铺，不要写成嵌套的 `position` 对象。
4. 把工具返回的 `effective_config`（含每个 layer 选项）如实告知用户，再执行下一步。
5. `confirm_plc_ntl_comps`：带 `confirmation_id` 与 `user_confirmed:true` 执行放置。

## 怎么知道做成了

- `confirm` 返回 `place_result.num_placed` 与 `ok`，两者应等于上一步网表导入的器件数（**数字来自本次网表，不来自本文件**；本次实跑为 202）；**这是唯一的成功判据**；
- `get_plc_ntl_comps_display_info` 只能反映"当前是否还有未放置项"，**不能当成功判据**：放置完成后 `footprints_placed`/`total_applicable`/`unplaced_footprint_count` 实测会全为 0，成功与失败都是 0；
- 抽查一个器件（如 `U1`），应从 `locatable:false`、`position:null` 变为 `locatable:true` 并给出坐标、rotation、side、footprint。

## 没做成或说不准时

- **配置被 schema 拒（`INVALID_CONFIG` / 必填字段缺失）**：先看是不是漏了最外层 `config` 包裹——实测把 `mode`/`position_mode`/`edges`/`layer` 直接放在顶层会被拒，正确形态是 `{"config":{...}}`，里面的四个字段仍同层平铺。改完再读一次，不要反复换参数试错。
- **`num_placed` 为 0**：按此顺序查，命中即止——① `BOARD GEOMETRY/OUTLINE` 层是否真有板框（只有 `DESIGN_OUTLINE` 是最常见原因）；② `%TEMP%\rededa_log\quickplace.log` 是否 0 字节；③ 网表导入是否只带进网络没有器件（V3 网表把 `source` 选成 `kNetlist` 会"成功但 0 器件"）。不要先去查器件库，也不要反复改配置重试。
- **`ok` 数小于器件总数**：如实报告差额，停止后续器件相关步骤。
- **放置后器件落在板框外**：这是缺少 Keepin 的必然结果，需向用户说明，不要宣称“已正确布局”。
- **执行结果未知（超时/中断）**：先只读复查 `unplaced_footprint_count` 与器件位置判断是否已写入，**禁止直接重发**（该动作是单次执行、无回滚）。
