---
name: project-snapshot
description: 只读采集当前 PCB 的器件、引脚、网络、放置外接框和形状摘要，按编号复用同一份采集结果，查询局部空间和同网关系。
---

# 工程快照

只问数量和面别时用 `layout-overview`。需要反复查同一版器件、网络或区域时，自主工程师用 `rededa_execute_capability`，skill 为 `project-snapshot`，以下为 input。

1. `{"operation":"capture"}` 新建或刷新，立即取代旧编号。若返回 `capturing`，用 `{"operation":"continue","snapshotId":"返回的编号"}` 接续，不能重新发 capture 顶替。只在 `verified` 后使用。采集可能需要多轮，用户取消则停止。
2. 后续查询均传同一 `snapshotId`。`summary` 看总览；`components`、`nets` 列清单；`component` 加 `refdes` 看器件和引脚；`net` 加 `name` 查网络成员；`neighbors` 加 `refdes` 查同网器件；`region` 加 `box:[[左,下],[右,上]]`，使用快照的板单位按包围盒相交粗筛。列表每页 20 项，有 `nextOffset` 时按需传入 `offset`，不得将单页当作全量。
3. 只报告采集时的事实，注明时间和单位。跨页采集非原子；手工修改后或需最新结果时重新采集。`snapshot_unavailable` 表示编号或上下文失效，不能继续沿用旧结果。缺页、来源矛盾或超时不发布部分结果。

引脚记录不是物理脚号，网络相同不表示功能归属；包围盒不是实体轮廓、成品板边或布线通道。锁标志不代表写权限。不得据此自动摆件、保存或宣称通过 DRC。
