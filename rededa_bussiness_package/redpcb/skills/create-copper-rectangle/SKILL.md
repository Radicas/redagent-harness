---
name: create-copper-rectangle
description: 在当前 PCB 上按指定 class/subclass 创建矩形对象（Rect CC）：两个对角点或固定宽高、角部样式、填充、网络。导体层上即铜箔区域，非导体层上即轮廓/禁布/制造层矩形。
---

# 创建矩形对象（Rect CC）

## 用户要办什么事

在指定层创建矩形对象。此技能只根据 class、subclass 和几何创建对象，不判断其业务用途。相同工具在 `CONDUCTOR` 上创建铜箔区域，在 `BOARD GEOMETRY` 上创建板框轮廓，在 `KEEPOUT` 上创建禁布区，在 `MANUFACTURING` 上创建制造层标记，在 `PACKAGE GEOMETRY` 上创建封装外框。对象用途由参数决定。本动作会修改设计，但不会自动合并或保存。

## 动手前要弄清什么

- **class/subclass 要显式给**：`CONDUCTOR`（铜）/ `BOARD GEOMETRY` / `PACKAGE GEOMETRY` / `MANUFACTURING` / `KEEPOUT`。class 真名带空格，写法以本机层表为准（拿不准先用 `design_draw_line_layers_inspect_v1` 列层表，不要按字面拼）。
- **fill 与层要匹配**：`unfilled` 只允许非导体层；导体层用 `dynamic_solid` / `dynamic_crosshatch` / `static_solid` / `static_crosshatch`。用于合并的铜皮必须选静态填充（`static_solid` / `static_crosshatch`），动态铺铜不可合并，见 `merge-copper`。
- **几何与单位**：`draw` 模式给两个对角点，`place` 模式给宽高；坐标为当前板单位（常见 mil，1 mm = 39.3700787 mil）。
- **可选参数**：角部样式（直角/斜切/圆角，圆角退让不超过短边一半）、栅格（`none` 或 custom）、网络（只有导体层有意义）。指定网络时先用 `design_findbyname_query_v1` 按 `object_type: "net"`、`match_mode: "exact"` 核对全名；没有精确匹配时，近似名称只用于向用户列出候选，不能自行选取。
- **用途由对应技能判断**：板框层选择见 `draw-rectangle-outline`；合并条件见 `merge-copper`。

## 怎么做

1. `design_copper_rect_cc_initialize_v1` 开一次命令会话。
2. `design_copper_rect_cc_configure_v1` 一次设全 `{"options":{"class":...,"subclass":...,"fill":...,"grid_mode":"none"}}`，读回显核对生效值。
3. `design_copper_rect_cc_create_v1` 传两个对角点，回读 `last_result`。
4. 需要对象标识时用 `ecad_objects_list_v1` 按层查，不沿用上一笔的临时标识。

## 怎么知道做成了

`create` 返回 `state:completed`，且 `created_count` 比上一笔递增；读回对象列表核对层、对象类型、闭合状态、位置与宽高。向用户报告层、尺寸与"未自动保存"。`ETCH/TOP` 与 `CONDUCTOR/TOP` 等价，回显写法不同不算失败。

## 没做成或说不准时

- **`UNSUPPORTED_CLASS` / `LAYER_NOT_FOUND`**：class 拼错，或该 class 下没有这个 subclass。回层表核对，不要连试第三个拼法。
- **`DYNAMIC_REQUIRES_CONDUCTOR`**：非导体层填了动态填充，换 `unfilled`。
- **尺寸差几十倍**：单位搞错，别靠改数值圆回来。
- **超时或结果未知**：可能已创建，**禁止自动重试**（同一位置会叠出重复矩形）。
- **落错层**：按回执核对，不擅自换层补画——换层等于改了用途。
