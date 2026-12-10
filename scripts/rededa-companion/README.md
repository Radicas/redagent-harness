# RedEDA 外置聊天框（Windows 原型）

侧窗复用本机已启动的 RedAgent Web 服务。它识别 `red_pcb` 窗口标题中的绝对 `.rpcb` 文件路径，不需要 RedEDA 源码，也不向编辑器注入代码。它不会自动发送消息、修改 PCB 或读取当前选中的元件。

## 启动

需要 Windows、PowerShell 7、Microsoft Edge，以及已安装依赖并构建的本仓库。如果 3081 上还没有运行 RedAgent，可在项目根目录一次启动独立 Web 主控和带授权的侧窗跟随器：

```powershell
pwsh -NoProfile -File scripts/rededa-companion/start-redagent.ps1
```

如果已经单独启动本机 RedAgent（默认 `http://127.0.0.1:3081/`），不要再开第二台服务。可仅启动跟随器：

```powershell
pwsh -NoProfile -File scripts/rededa-companion/window-follow.ps1 -ListDesigns
pwsh -NoProfile -File scripts/rededa-companion/start.ps1 -Authorize
```

第二条命令会隐藏输入。填入本机 RedAgent 启动链接里 `token=` 后面的值，不要在聊天、命令行参数或项目文件里粘贴该值。首次升级请使用带授权的跟随器。每个设计使用独立的本机授权目录，可见侧窗则使用临时 Edge 来宾窗口，不加载个人浏览器账号、同步偏好或旧侧窗的恢复标签。只重开已授权的设计时可以省略 `-Authorize`；新设计或授权失效时需重新授权。关闭前台跟随器请按 Ctrl+C。本原型不安装服务或开机启动项。

默认宽度为 400 像素。侧窗优先放在设计窗口右侧，其次左侧；两侧都放不下（例如编辑器最大化）时覆盖右缘，不强行缩放编辑器。点击侧窗本身可以继续打字；切到无关应用时侧窗会收起。若用 `-StopFile <路径>` 启动，创建该标记文件即可停止跟随器，下次启动用新的未占用路径。

## 验证

打开两个不同的 PCB 设计，分别激活其窗口。确认聊天框显示对应设计，然后在两边输入不同草稿或发出测试消息。切回第一个设计，确认未进入第二个设计的对话。移动、最小化并还原编辑器，再用同一路径重开文件，检查窗口位置和会话历史。普通 RedAgent 主页面不需要使用侧窗链接。

设计身份按本机完整路径识别，不按进程号或单独文件名识别；同目录下的两个不同文件也是两个会话。改名、移动、另存为或从另一条挂载路径打开会视为另一设计；不同设计并不代表文件系统权限隔离。聊天记录仍由当前 RedAgent 服务保存，更换或删除其数据目录不会自动迁移历史。主控工程工具的安装、权限和交接结果见 [RedPCB Host 插件说明](../../integrations/redpcb-host/README.md)。侧窗不支持未保存设计或无法从窗口标题识别文件路径的编辑器版本。
