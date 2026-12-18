# RedEDA 原生插件：生命周期探针

第一阶段只验证 Home 和 RedPCB 能否加载独立 Python 插件。不接入模型、网络、面板、设计读写或 Copilot。插件是可选项；安装不代表宿主已加载。

1. 从仓库根目录运行 `python -B integrations/rededa-native/test_probe.py -v`。测试用临时目录和模拟的 `r_core`、产品枚举，不是实机证据。
2. 将完整的 `r_red_agent_plugin` 子目录分别放入 `C:\RedEDA\3.0\HOME\product\plugins` 和 `C:\RedEDA\3.0\RedECAD\product\plugins`。已有同名目录时先核对来源，切勿覆盖。正常退出后再启动目标产品，不对运行中的实例热加载。
3. 在 `%LOCALAPPDATA%\RedAgent\probe` 按文件检查新记录。每个插件实例独立写入一份 JSONL。按 UTC 时间、PID 和进程名区分宿主；新实例应先出现 `initialize`，再按同一个非空 context 编号检查 `assembled`、`post_assembled`，正常关闭后检查 `destroy`。上下文只记录类型和局部序号，不代表已绑定设计。没有记录时核对产品日志和插件启用状态，不把宿主正常启动当作加载成功。
4. 回退时关闭相关产品，将本次新增的两个 `r_red_agent_plugin` 目录移到插件搜索路径之外，再启动并确认不再产生新实例日志。原 Copilot 无需恢复。

## 02｜只读窗口观测

仅在目标进程启动时传入 `REDAGENT_PROBE_UI=1`，不要全局设置。普通启动仍只记生命周期。仓库启动器过滤环境变量，测试 RedPCB 时需在 `createNativeAction` 注入的 `start` 中将该变量加入 `spec.env`，不放宽生产启动器。`post_assembled` 的 `ui` 字段记录主窗口类型、成员名、部分方法的参数名、每类控件数量和首次出现的祖先类型（最多六层）。不记录路径值、标题、URL 或聊天内容。观测上限 5000 个对象，`truncated` 为真或存在 `error` 时不能推断控件缺失。

2026-12-16，RedEDA 3.0 R3，两轮 Home 和临时空板 RedPCB 实测均完成装配和销毁。第二轮 Home 遍历 43 个对象，PCB 遍历 3980 个，均未截断。以下仅描述装配时刻，不代表窗口打开后的最终布局。

- 两端的 `RContext.main_window` 均为 `UIREDEDAEditor → RDockMainWindow → QMainWindow`。上下文暴露 `product_type`、`board_id`、`board_path`、`cmd_manager`、`message_bus` 等名称。两端 `board_path` 都是非空字符串，不能凭此确认工程身份。
- 两端均有 `create_dock_widget(embedded_widget, title, area, horizontal_size, vertical_size, state, modify)`、`add_dock_widget(area, dock_widget, state)`、`add_dock_widget_tab(area, dock_widget, state)`、`get_dock_list()`、`show_dock_widget(widget_title)` 和 `close_dock_widget(widget_title)`。只核对参数名，未调用，枚举、默认值、所有权和布局持久化行为待验证。
- 两端各有四个 `RDockWidgetTabBar`。PCB 有六个 `RDockWidget`，可见 `set_widget(widget)`；Home 此时未观察到 `RDockWidget`。两端各有一个 `r_cef_plugin.views.r_cef_view.RCefView` 直接挂在主窗口下，观察到 `set_dispatcher`、`set_service`、`set_model`，未确认页面加载接口或 Copilot 归属。

## 03｜RedPCB 右侧静态面板

仅在测试用 `red_pcb.exe` 的进程环境传入 `REDAGENT_PANEL=1`。装配完成后插件使用 PySide2 的 `QMainWindow.addDockWidget` 挂载独立的 `QDockWidget`，不替换原 Copilot，不调用模型。关闭后用 `Ctrl+Alt+Shift+R` 切换显示。退出时解除窗口动作、移除面板并请求延迟销毁。正常启动不传开关即不挂载；不保证恢复其他面板尺寸。

自动交互测试仅在临时空板额外传入 `REDAGENT_PANEL_SMOKE=1`。2026-12-16 RedPCB 实测 `panel_shown → panel_closed → panel_reopened → panel_hidden → panel_restored` 的 `visible`、`exposed`、`checked` 均依次为真、假、真、假、真，`right` 始终为真。退出记录 `panel_removed → destroy`。测试触发的是 Qt 动作，不代表实体键盘快捷键、原 Copilot 标签切换或持久布局恢复已经验收。Home 不挂载该面板。

## 04a｜原侧栏工程入口试点

仅对独立测试板进程同时设置 `REDAGENT_PANEL=1`、`REDAGENT_REPLACE_COPILOT=1` 和 `REDAGENT_DESIGN_URL`。最后一项使用独立 RedAgent 配置目录下的路由，由仓库 [session-url.ps1](../../scripts/rededa-companion/session-url.ps1) 按当前文件生成，不能传入凭据。普通启动不切换。装配后最多检查 90 次，每次间隔 500 ms，要求唯一的 `Red Copilot` 停靠面板、预期的嵌入控件和一致的现有设计路径。

工程入口使用默认浏览器访问独立 RedAgent（本机 3081），仍需正常登录和 Host 工程核验。未接管登录或嵌入聊天，不关闭原后台服务。切换期间保留原控件，使用“恢复 Red Copilot”或退出测试实例回退。工程另存或主控切换后应重新生成路由并重开测试进程。

## 04b｜原侧栏 WebView2 试点

Windows x64 需 .NET 10 Desktop Runtime 和 WebView2 Runtime。在仓库根目录用 .NET SDK 执行 `dotnet publish integrations/rededa-native/webview/RedAgentView.csproj -c Release --no-self-contained`，将 `webview/bin/Release/net10.0-windows/win-x64/publish` 的内容部署到 RedECAD 插件的 `r_red_agent_plugin/webview` 子目录，更新 `replacement.py`。不要复制浏览器凭据或提交构建产物。

在 04a 测试进程环境额外设置 `REDAGENT_WEBVIEW=1`，展开原 Red Copilot 标签。网页使用独立的 `%LOCALAPPDATA%\RedAgent\WebView2` 浏览器配置，主页面导航仅允许 `http://127.0.0.1:3081`，拦截新窗口。`webview_login` 表示 HTTP 401，`webview_loaded` 只代表 HTTP 200，不证明已选中正确的工程师。登录后需单独核对目标会话、工程绑定与消息收发。未通过核对前不操作设计。

恢复按钮、网页加载失败、子进程退出或检测到工程路径变化会请求恢复原控件。验证 `replacement_restored` 后还需确认 Copilot 页面本身可以交互。取消内嵌开关并重新启动恢复 04a；不传面板开关正常启动则保留原 Copilot。此阶段不会停用后台 Copilot 服务，也不改变 Home。

## 05｜从 HOME 启动主控

2026-12-17 用户实机验收通过。验收范围为方案 A 的 HOME 主控、内部 Host、主控委派及 RedPCB 工程师侧栏。以下联调记录和升级复验步骤与用户验收结论分开记录。

方案 A：在 HOME 的产品插件目录部署 `r_red_agent_plugin` 和 04b 的 `webview` 发布目录。将本机已构建且可信的仓库绝对路径写入该插件目录的 `repository.txt`，创建 `home.enabled` 标记，正常启动 RedEDA。仅本机管理员或受信任的部署者应能修改这些文件。`REDAGENT_HOME=0` 可临时停用，`REDAGENT_HOME=1` 可临时启用。移除标记且不设开关后重启恢复原入口。

HOME 用 Qt 子进程直接启动 `%ProgramFiles%\nodejs\node.exe` 运行仓库 Web Host（`.dsh-redagent`、`REDAGENT_NATIVE_PCB=1`、3081、`--no-open`），不启动外置跟随器或接管已有服务。仅在唯一的 `RHomePageView` 中替换唯一的 `REmbedWidget`。HOME 经标准输入把本次启动授权和子进程编号交给自己的 WebView2；核验父子关系、监听和连接归属后通过正常 HTTP 交换建立登录态，不把启动令牌写入参数、日志或浏览器地址。PCB 复用相同用户目录，不接收启动令牌。恢复按钮只恢复页面；关闭 HOME 会结束自有 Host，请先完成工程任务。异常退出和任务中关闭未验收。

2026-12-17 实机：两次普通启动均验证直接父子关系和 `home_webview_loaded`，未使用外部浏览器配对。第一次空闲退出后两个子进程均退出。状态栏仅反映主页面连接；主控通过 `rededa_project_status` 查询自己管理的工程师、任务、绑定和等待确认状态，不跨主控访问。

同日启动器联调：使用测试控制者和模拟的当前归属回调，调用生产启动器在唯一临时目录创建空板。HOME 与 PCB 同时存在各自的 WebView2 进程，PCB 自动记录 `replacement_attached` 和 `webview_login`。正常关闭空板后记录 `replacement_restored` 和 `destroy`，PCB 网页进程退出，HOME 网页和 3081 监听进程保持不变。本次没有真实模型委派或登录，不能证明工程师会话一致。

端到端验收：在 HOME 完成授权后，用新主控会话委派创建唯一临时空板，不执行后续编辑。对照主控的工程回执、工程师会话的父级和执行 ID、侧栏实际选中的会话及编辑器读回的设计身份。再从侧栏发起只读问答，确认同一工程师收到用户输入，主控没有额外收尾轮次。仅有 `webview_loaded` 或 URL 匹配不算验收。

受管侧栏必须分辨两种会话地址：`rededaParent` 保留设计 ID 并核对原主控，`rededaController` 用主控和设计 ID 推导隔离的执行会话。两者互斥。受管目标缺失或父级不符时拒绝打开，不创建独立会话。无主控参数的旧链接只用于兼容独立入口。

## 独占部署

在 HOME 和 RedECAD 的 `r_red_agent_plugin` 目录放置 `exclusive.enabled`，保留原 AI 插件和容器依赖。接管后禁用并销毁原页面，不提供恢复 Copilot 按钮；导航失败保留 RedAgent 状态提示。该设置不卸载或停止 Copilot 后台服务。PCB 手动打开已保存文件也会挂载侧栏，优先读取该文件的既有受管路由；无路由时使用独立设计入口，不自动建立受管任务。工程 MCP 仍须独立核验。

两端使用同一份 `webview` 发布目录。部署前备份两端完整插件，关闭原生程序后复制，禁止热替换运行中的二进制。移除独占标记并重启可恢复可回退模式，或关闭程序后恢复备份。离线验证使用 `python -B -m unittest test_probe test_owned_host test_exclusive -v`，工作目录为本目录；不代表实机页面或 MCP 验收。
