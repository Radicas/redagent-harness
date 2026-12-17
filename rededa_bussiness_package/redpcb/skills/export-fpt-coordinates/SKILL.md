---
name: export-fpt-coordinates
description: 将当前 PCB 设计的器件坐标/封装坐标（FptCoordinates）导出到指定目录。当用户要求导出坐标文件、Export FptCoordinates 或输出贴片/器件坐标表时使用。仅处理导出方向。
---

# 导出器件坐标

## 用户要办什么事

将当前 PCB 设计中的器件/封装坐标信息导出为坐标文件，供贴片或制造交付使用。本动作不修改当前设计，不自动保存 PCB 工程。

## 只读预检

自主工程师在工程实例 `ready` 后优先调用一次 `rededa_execute_capability({"skill":"export-fpt-coordinates","input":{"operation":"preflight"}})`。无需输出路径。只检查导出条件，不打开通道，不保存，不运行导出程序。`exported: false` 不能计入导出验收。

- `verified`、`route: editor`：已读到用法并确认所需工具可见。实际导出时按下方步骤操作。
- `verified`、`route: cli_after_save`：最小闭环默认优先 CLI，不要求编辑器先报错。保留 `executable` 和可选的 `pdfExecutable`。等本次绑定设计获授权并保存成功，再从同一快照按下方副本流程导出，不调用 `plctxt_usage` 或编辑器导出通道。
- `unavailable`：已确认缺工具或备用程序，告诉用户缺项和影响，询问是否跳过坐标导出。其他失败或拒绝只报告原因，停止依赖操作，不切换方法。

未提供此能力时，最小闭环自主模式先检查安装目录下的 `RedECAD\ecad\bin\plctxt.exe`，可用则直接选保存后导出；确认缺失且未提交导出才检查编辑器通道。普通任务仍先检查编辑器。

## 编辑器通道的前提

- **输出路径/目录**：目标机器上合法、父目录已存在的路径；缺失时询问用户。
- **先读取真实参数键名**：导出通过会话命令链完成：打开通道、写入参数、执行导出、关闭通道。先调用 `plctxt_usage` 或 `plctxt_get_command` 读取键名，再调用 `plctxt_set`。
- **坐标单位与格式**：以当前设计单位或工具实际要求为准；涉及单位换算或覆盖已有文件时先向用户确认。
- **前置事实**：只有已放置的器件才有坐标。第 0 步就报能力不可用时，别在本步查路径或格式，那不是原因。

## 怎么做

1. `plctxt_usage` 或 `plctxt_get_command`：确认输出命令与键名。
2. `plctxt_open`：打开坐标输出通道。
3. `plctxt_set`：写入输出路径与选项，用 `plctxt_get` 回读核对。
4. `plctxt_export`：执行导出。
5. `plctxt_close`：收尾关闭通道。

## 自主模式下从已保存的设计导出

若预检未提供 `executable`，且 `plctxt_usage` 或 `plctxt_open` 在导出前返回 `PLCTXT_NATIVE_BINDING_MISMATCH`，用 `pwsh` 检查 RedEDA 安装目录下的 `RedECAD\ecad\bin\plctxt.exe`。只在任务已授权保存且编辑器已确认本次修改保存成功后使用；若流程稍后保存，先记为待导出。不要为了导出自行保存，不在导出已提交或结果未知时切换方法。

在新的临时目录中复制本次绑定的已保存 `.rpcb` 为 `input.rpcb`，以该目录为工作目录运行 `& $exe input.rpcb scratch.rpcb placements.txt`。必须提供三个文件名，禁止 `-r`（导入）。退出码为 0 后校验 `placements.txt`：排除空行、`UUNITS` 和 `#` 表头，数据行数须等于本次已放置器件数；只有表头不算成功。把核验后的文件复制到指定路径，禁止覆盖。报告使用的是 RedEDA 命令行及实际行数。

## 怎么知道做成了

文件落盘且非空，数据行数须等于本次已放置器件数且大于零；副本导出核对发布前后哈希。向用户报告路径、行数；只有回执没有文件时，如实注明需环境侧确认。

## 没做成或说不准时

- **报 `PLCTXT_NATIVE_BINDING_MISMATCH`**：编辑器插件和本机原生接口版本不匹配，不再调用该通道的 set/export。若不满足上述备用条件，报告无法导出和原因。
- **文件为空但工具没报错**：先确认能力可用，再查器件是否真的已放置（未放置器件没有坐标）。
- **板上无器件**：如实报告，不宣称坐标文件可用。
- **目录不可写、报错或超时**：停止并告知原因；超时不自动重发。
