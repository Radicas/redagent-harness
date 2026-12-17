# 专用测试板实机回归

独立的[只读网络分析](layout-connectivity.mjs)不属于 18 步入口。仅在获准隔离副本的同一绑定会话调用 `readConnectivity(call, refdes)`；调用方提供有超时和身份检查的只读 `call`，返回结构化内容。按位号逐件读引脚，核对物理清单和首尾器件，不确认脚号或功能。用 `node --test integrations/redpcb-host/tests/layout-connectivity.test.mjs` 离线验证。

这是开发人员手动授权的 Windows 测试入口，不是模型工具、生产 Runner 或正式模型性能基线。仅接受已核对的 flow-redpcb-power 二进制 V3 Logic 样本（固定 SHA-256，202 器件、82 网络），不接受已有板路径。需要 RedEDA 3.0、有效许可、MCP 插件及 PDF、坐标 CLI。运行时不要操作测试窗口。

仅在用户明确同意以下全部动作后运行一次：新建可丢弃空板，双层 150 × 100 mm 板框，V3 Logic 重置封装位置、不更新锁定封装、移除变更走线、不定义自定义属性，全部器件沿 Keepin 顶边 TOP 放置，U1 向右 5 mm 并逆时针旋转 90°。GND 不存在时仅允许精确核实的 GND_EARTH1；两块顶层铜皮合并并挖洞，执行丝印检查、缩放、仅 TOP Gerber、保存后副本 PDF 和坐标导出，核验后仅退出本轮新板。任何选择不符则不要执行。

```powershell
node integrations/redpcb-host/smoke/run.mjs --confirmed-fixture $NetlistAbsolutePath
```

`Downloads/rededa-minloop-*` 中的 `trace.jsonl` 记录逐次意图和回执，`summary.json` 汇总各步最终状态，`ms` 是相对启动的累计毫秒。仅当 18 步均有最终记录、关键数量链和保存退出证据齐全时才返回 `smoke_with_mock`，板框分层仍使用 REDEDA-001。脚本不是制造验收；未保存的失败板保持现场。异常或进程中断不得在原板续写；缺报告、尾记录不完整或写入结果未知均需先人工核对。样本、原始日志和输出留在本机。

固定样本入口在第 0 步要求两个 CLI 文件可用；缺失即停止，不试编辑器通道。第 14、15 步只记待保存，第 16 步确认保存后从同一快照分别执行 PDF、坐标 CLI。离线验证：`node --test integrations/redpcb-host/smoke/report.test.mjs`。不要将实机命令加入普通单测或 CI。

汇总时要求两笔板框回执的层名、顺序、计数及外接框匹配，并有放置边界核验。只有 Gerber 参数文件、缺失 TOP 图层数据、缺少导出字节数或摘要、备用 CLI 非零退出均不通过。离线汇总检查回执，不替代实机驱动对文件内容的核对。

矩形创建明确返回错误时，驱动仅用原绑定查询矩形状态和放置边界，结果在 `summary.json` 的 `stop.diagnostic`。计数为零和边界为空都不足以证明没有写入；诊断失败标记 `unavailable`，不重新连接或重发创建。
