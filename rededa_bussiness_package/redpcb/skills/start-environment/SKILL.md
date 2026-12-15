---
name: start-environment
description: 让 RedEDA 环境处于可用状态并让本会话绑定到一个确定的设计文件。当会话连不上编辑器、新建后窗口与设计文件未出现、或需要先确认"这台机器的能力到底可不可用"时使用。负责判据与处置，不替代宿主拉起进程，也不用于在已绑定的设计上执行具体编辑动作。
---

# 启动环境并绑定设计

## 用户要办什么事

用户可能会说"打开环境""新建一块板"或"怎么连不上"。本动作负责确认环境可用，并核对当前会话绑定的设计；画板框、导入网表等由后续业务 Skill 负责。

## 动手前要弄清什么

- **目标设计路径**：新建还是既有，绝对路径。用户未给且无法从绑定信息推断时，报主控问一次。
- **当前是否已绑定**：受管工程师按下方宿主流程核验。独立会话先用 `ecad_design_inspect_v1` 读 `design.name`。已绑定就不要重启环境，也不要再新建一块。

## 怎么做

受管工程师先按派发要求调用 `rededa_project_instance`。它负责启动、文件核验和绑定。收到 `ready` 后，自主工程师优先调用一次 `rededa_execute_capability({"skill":"start-environment","input":{}})`，只读检查响应、当前设计、板单位和精度。只有 `verified` 才能采用返回的 `designPath`、`designName`、`units` 和 `accuracy`。失败或被拒时停止，不换入口、不重新建板。该结果不代表导出或丝印能力可用。

未提供此能力时，按以下步骤核验。受管工程师不执行第 3 步的直接新建。

1. `bridge_ping_v1`：返回 `pong:true` 才算运行时活着。失败即停止，不再调用任何编辑类工具。
2. `ecad_design_inspect_v1`：比对 `design.open`、`design.name` 与本会话应绑定的设计。
   `design_setting_design_inspect_v1`：读取板单位 `unit` 和小数位数 `accuracy`，缺失时不猜测。
3. 需要新建时调用 `ecad_file_new_pcb_v1`，`path` 使用盘符加正斜杠的绝对路径（如 `D:/run/board.rpcb`）。该调用会启动独立进程，但返回只表示 `cmd /c start` 的退出码为 0，**不能证明环境已就绪**。依次确认目标 `.rpcb` 文件已生成、进程已监听回环端口、`bridge_ping_v1` 返回 `pong:true`。启动时间不固定，持续轮询直到超时；实测约为十秒，仅供预期，不作为就绪判据。
4. 新建后仍无窗口、无设计文件、无 loopback 监听：判定 HOME 宿主未运行，停止并报主控"环境未就绪，缺 HOME 宿主"，**不重试、不换路径再试**。

## 怎么知道做成了

三条都给，缺哪条就写"未核验"：

- `bridge_ping_v1` 返回 `pong:true`；
- `ecad_design_inspect_v1` 返回的设计名等于目标设计；
- 目标 `.rpcb` 文件存在且非空。

## 没做成或说不准时

- `ecad_file_new_pcb_v1` **会先删除已存在的目标文件再重建**，失败时原文件就没了。绝不对既有设计调用它，绝不自动重试。
- 环境无法启动时，不要猜 MCP 端口、切换设计或改用其他通道写盘。工程师不能自行启动 HOME；应向主控报告"缺少 HOME 宿主"，由 Host 的 `rededa_project` 负责复用、等待或补启动 HOME。Host 只在经过进程路径核验的 `HomeIpcResponder` 可用后启动 RedPCB，不会关闭用户已经打开的其他软件。（已知现象：绕过 Host 直接从命令行冷启动 PCB 时，若 HOME 未启动，进程会停在 `Service discovery failed for HomeIpcResponder`，且不会出现窗口、文件或端口。观测环境：RedEDA 3.0，2026-12。）
- 探测到能力缺失（如坐标导出、丝印检查不可用）不是环境起不来，按"能力不可用"单独报告，不要和环境未就绪混成一件事。
