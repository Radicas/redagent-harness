# RedPCB 工程核验（可选 Host 插件）

`pcb_current_design()` 仅在 PCB 工程侧窗的 Agent 会话里声明。它返回 MCP 核验后的 `designName` 和 `designPath`，或带原因的 `unavailable`；不修改设计。工程身份来自执行中的 Agent 和宿主会话，不接受会话 ID、路径、PID 或地址参数。普通主对话、子 Agent 和无 Agent 的调用不能借用此工具。此限制只适用于本工具，不会封锁其他终端或 HTTP 工具。

## 在独立 RedAgent 中启用

1. 确认打开的是 **RedAgent 的 3081 实例**，不是日常 DSH 的 3080。在该实例的插件管理器中把绝对目录 `C:\Repos\redAgent\integrations\redpcb-host` 作为本地 bundle 安装并启用；如果通过管理工具操作，使用 `plugin_manager` 的 `install_bundle`。该包无安装脚本、无额外运行时包依赖。`application: applied` 表示生效，其他状态按 `nextStep` 操作。
2. 如果界面隐藏了插件管理入口，可停止 RedAgent Web（不停止 PCB 编辑器），从本仓库根目录在独立 PowerShell 中使用受支持的 profile 安装命令，然后用原参数启动 RedAgent：

   ```powershell
   $env:DSH_HOME = Join-Path $env:USERPROFILE '.dsh-redagent'
   pnpm run dsh plugin --profile web add ./integrations/redpcb-host
   # 安装成功后，以相同 DSH_HOME 启动；不要在另一个窗口重复启动服务。
   pnpm run start:web --port 3081
   ```

3. 在两个已打开的不同设计侧窗分别问「请调用 `pcb_current_design` 核验我绑定的设计」。以会话中的实际工具调用和返回路径为准，不能只看回答或窗口标题。工具不会根据前台窗口或日志最后出现的端口回退。若返回 `unavailable`，先检查对应设计是否仍打开、是否只有一个匹配实例、MCP 是否运行。
4. 禁用时在同一个 profile 的插件管理器中停用 `redagent-redpcb-host` bundle；也可停服后在上述 `DSH_HOME` 中执行 `pnpm run dsh plugin --profile web remove redagent-redpcb-host` 再启动。不删除 PCB 文件及历史会话。

## 开发验证

本仓库已安装依赖并完成构建后，在根目录执行：

```powershell
node --test integrations/redpcb-host/registration.test.mjs integrations/redpcb-host/identity.test.mjs integrations/redpcb-host/tests/adapter.test.mjs
```

注册测试使用真实 Cordis、Native 工具注册及执行管线，在内存中提供 Agent 注册表与检查器；适配器测试单独验证本机服务的查找与核验。均不代替运行中的 PCB 侧窗验收。Host 的查询需要 Windows、PowerShell 7 及可用的本地 RedPCB MCP；更换软件实例或端口后会重新核验，本版不授权后续写操作。
