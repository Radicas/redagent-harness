# 脚本

业务包的**辅助工具**，不是执行前提。没有这些脚本，环境照样能起来——只是要靠人一条条敲命令。
脚本只做两件事：**观测现状**、**按已验证的判据拉起进程**。

## 依赖

- Python 3.9+（本机验证版本 3.13.16），**只用标准库**，不需要 `pip install` 任何东西。
- Windows + PowerShell 7 或 5.1（读进程信息时用；端口表优先走 `netstat`，读不到才退回 PowerShell）。
- 已安装 RedEDA 3.0，默认 `C:\RedEDA\3.0`；也认环境变量 `REDEDA_STARTUP`（与 Host 一致）。

输出一律 UTF-8 JSON，可直接被 agent 解析。文件名是中文，命令行里必须加引号。

## 目录

```
脚本/
├── rededa_common.py            公共实现（端口发现、窗口枚举、HOME 判据、编辑器判据）
├── 环境检查/
│   └── 就绪预检.py              只读：现在能不能连、连哪个端口、缺哪一层
└── 项目管理/
    ├── 启动rededa_home.py      拉起 HOME 并等到 HomeIpcResponder 可用
    ├── 启动redpcb.py           拉起编辑器并等到"窗口标题=板路径 + IPv4 回环监听 + 文件非空"
    └── 启动redpkg.py           同上，作用于 *.rpkg（RedPKG）
```

## 用法

```powershell
# 只看现状，不改任何东西
python "C:\Repos\redAgent\rededa_bussiness_package\脚本\环境检查\就绪预检.py"

# 连同目标设计一起核对
python "脚本\环境检查\就绪预检.py" --design "C:\run\board.rpcb"

# 起环境（两条命令，各自等就绪后才返回）
python "脚本\项目管理\启动rededa_home.py"
python "脚本\项目管理\启动redpcb.py" --board "C:\run\board.rpcb"

# 也可以一步到位（HOME 未起时由编辑器脚本连带拉起）
python "脚本\项目管理\启动redpcb.py" --board "C:\run\board.rpcb" --start-home

# RedPKG：换成 --package 与 .rpkg
python "脚本\项目管理\启动redpkg.py" --package "C:\run\design.rpkg" --start-home
```

## 退出码

| 码 | 含义 | 下一步 |
|---|---|---|
| 0 | 就绪 | 可以连 `mcp_endpoint` |
| 1 | 未找到 RedEDA 3.0 安装 | 查 `C:\RedEDA\3.0\HOME\RedEDA.exe` 或 `REDEDA_STARTUP` |
| 2 | HOME 未就绪 | 先跑 `启动rededa_home.py`；不要先起编辑器 |
| 3 | 无可用编辑器 | 跑 `启动redpcb.py` |
| 4 | 编辑器在但无 MCP 监听 | 等 10–20 秒复查；持续如此则关掉重来 |
| 5 | HOME 启动失败或超时 | 看 `HOME\ipcnet\RedIpcnetRegistry.log` |
| 6 | 编辑器启动未确认 | 看返回里的 `last_seen`（窗口标题、端口、文件大小） |
| 7 | 编辑器进程异常退出 | 看进程崩溃原因，不要盲目重试 |
| 8 | 文件扩展名与产品不符 | RedPCB 要 `.rpcb`，RedPKG 要 `.rpkg` |
| 9 | 脚本拒绝执行 | 参数或前置条件不足 |

## 状态

| 脚本 | 状态 | 验证环境 |
|---|---|---|
| 就绪预检.py | 已验证 | RedEDA 3.0 R3，2026-12-11 |
| 启动rededa_home.py | 已验证 | 同上，就绪 2–4 秒 |
| 启动redpcb.py | 已验证 | 同上，冷启动 91 秒（并发僵尸进程时） |
| 启动redpkg.py | 已验证 | 同上，冷启动 26–40 秒 |

## 产品差异（实测）

`red_pcb.exe` / `red_pkg.exe` / `red_pad.exe` 是**同一个 21 MB 启动器二进制**，行为差异全部来自命令行与配置，定义在 `HOME\boots\0*.toml`。

| | RedPCB | RedPKG |
|---|---|---|
| 配置 | `02_redpcb.toml` | `03_redpkg.toml` |
| 扩展名 | `.rpcb` | `.rpkg` |
| `--product` | `RED_PCB` | `RED_PKG` |
| 工作目录 / 环境变量 | 完全相同 | 完全相同 |
| 就绪耗时 | 91 s（并发僵尸进程时） | 26–40 s |
| MCP | `127.0.0.1:<端口>/mcp` | 同左，服务端同为 `rmcp 3.1.4`、协议 `2025-03-26`、271 个工具 |

RedPKG 的两个额外坑：

- 启动时会拉起标题为 `RedEDA` 的子进程窗口，还会短暂弹「正在等待打印机连接...」的系统对话框。**不能用"有窗口"当判据**，必须匹配完整路径。
- 包文件约 20 秒就落盘，MCP 监听到 40 秒才出现。文件存在同样不等于就绪。

## 这里的脚本不许做什么

- **不写盘、不改设计。** 不包含任何编辑类 MCP 调用；写入永远走主控编排与审批链。
- **不猜端口。** 端口只从"属于目标进程的 `127.0.0.1` 监听"取；有多个就报 `port_note`，不替调用方选。
- **不杀进程。** 启动失败时进程保留，便于人工看窗口；清理交给用户。
- **不吞错误。** 判据不满足就返回非零 + `reason`，不把"进程存在"说成"就绪"。

## 与 `start-environment` 的冲突（待处理）

`redpcb/skills/start-environment/SKILL.md:35` 现在写的是"工程师不能自行启动 HOME；应向主控报告缺少 HOME 宿主"。
有了 `启动rededa_home.py`，这句话与实际能力不一致。建议改成：

> 默认由主控启动 HOME；没有主控宿主时，可运行 `脚本/项目管理/启动rededa_home.py` 显式直连，并在汇报中声明未经编排与审批。

未改之前，`启动redpcb.py` 在 HOME 未就绪时默认**拒绝启动**（退出码 2），必须显式加 `--start-home` 才会连带拉起——把"越界"变成一个需要主动输入的开关，而不是默认行为。