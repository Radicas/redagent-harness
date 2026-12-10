# PCB 最小闭环实验

组合流程的正文已并入业务包正式入口 [skills/pcb-min-loop/SKILL.md](../skills/pcb-min-loop/SKILL.md)（能力声明见 [capabilities.json](../capabilities.json)）。

- 主控用 `rededa_project` 新建或打开板，再用 `rededa_assign_action` 派发 `pcb-min-loop`。
- 受管工程师按该 SKILL 从板框开始执行；写操作逐次经主控 `rededa_approve_write` 审批。
- 本目录只保留实验输出（`out/`），不再维护第二份流程正文。