# RedEDA 原生插件：生命周期探针

第一阶段只验证 Home 和 RedPCB 能否加载独立 Python 插件。不接入模型、网络、面板、设计读写或 Copilot。插件是可选项；安装不代表宿主已加载。

1. 从仓库根目录运行 `python -B integrations/rededa-native/test_probe.py -v`。测试用临时目录和模拟的 `r_core`、产品枚举，不是实机证据。
2. 将完整的 `r_red_agent_plugin` 子目录分别放入 `C:\RedEDA\3.0\HOME\product\plugins` 和 `C:\RedEDA\3.0\RedECAD\product\plugins`。已有同名目录时先核对来源，切勿覆盖。正常退出后再启动目标产品，不对运行中的实例热加载。
3. 在 `%LOCALAPPDATA%\RedAgent\probe` 按文件检查新记录。每个插件实例独立写入一份 JSONL。按 UTC 时间、PID 和进程名区分宿主；新实例应先出现 `initialize`，再按同一个非空 context 编号检查 `assembled`、`post_assembled`，正常关闭后检查 `destroy`。上下文只记录类型和局部序号，不代表已绑定设计。没有记录时核对产品日志和插件启用状态，不把宿主正常启动当作加载成功。
4. 回退时关闭相关产品，将本次新增的两个 `r_red_agent_plugin` 目录移到插件搜索路径之外，再启动并确认不再产生新实例日志。原 Copilot 无需恢复。
