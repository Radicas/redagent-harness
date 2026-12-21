# RedEDA 定制记录与升级路径

> 仓库：`Radicas/redagent-harness`（`deepseek-ai/deepseek-harness` 的 fork）
> 基线：上游 dsh `0.2.3-alpha.3` + fork 的 RedAgent 改名提交
> 本文用途：**上游大版本更新后，按这份地图逐项重贴，而不是靠记忆**

---

## 0. 一句话

DSH 是「一切皆插件 + 颜色全走 token」的架构，所以我们的定制被刻意分成三层：
**配置层（最稳）→ token/槽位层（中等）→ 组件源码层（最脆）**。
升级时按层恢复，能从最稳的一层吃到最大的效果。

---

## 1. 目标与边界

| # | 目标 | 边界 |
|---|---|---|
| G1 | 外观上和 DeepSeek 原版完全不同 | 不改数据流、不改会话协议、不改 agent 行为 |
| G2 | 品牌是 RedEDA（标题/图标/文案） | 底层运行时仍是上游 DSH（MIT），不假装不是，只在用户可见处替换 |
| G3 | 配色沿用 Red Copilot 的深灰工业面板 + 蓝色强调 | 不照抄 Red Copilot 的布局（用户评价其设计差） |
| G4 | 首页背景用 Red Copilot 的 PCB 图 | 仅空会话首页，进入对话后是纯面板色 |
| G5 | 收敛入口：侧栏只留核心、设置只留 General/Models | 隐藏入口不等于卸载插件，功能仍可恢复 |
| G6 | 升级后能低成本重贴 | 所有改动都留了 grep 锚点，见第 4、5 节 |

---

## 2. 需求清单

| 编号 | 需求原话（摘要） | 状态 | 落点 |
|---|---|---|---|
| R1 | 「标题、图标都换掉。换成我们 RedEDA 的」 | ✅ | L5 资源 + L4 文案 |
| R2 | 「into the unknown 等等也改掉」 | ✅ | L4 文案（hero 标题/徽标/欢迎语/产品名） |
| R3 | 「UI 大改…配色方案用 red copilot 的」 | ✅（配色层） | L1 主题 token |
| R4 | 「背景图片用它的」 | ✅ | L5 资源 + L2 槽位 |
| R5 | 移除像素鲸鱼 / 首页鱼图标 | ✅ | L2 槽位 |
| R6 | 「Plugins、Automation tasks、More 隐藏掉」 | ✅ | L3 组件源码（侧栏） |
| R7 | 「设置里面除了 General 和 Models，其他全隐藏」 | ✅ | L3 组件源码（设置） |
| R8 | 几何层（圆角/间距/1px 硬线） | ⬜ 未做 | 见 §8 |
| R9 | 桌面端命名是否统一为 RedEDA | ⬜ 待定 | fork 的首个改名提交仍是 RedAgent Harness |

---

## 3. 改动分层（升级时先看这张表）

| 层 | 内容 | 放在哪 | 上游升级后 | 恢复成本 |
|---|---|---|---|---|
| **L0 配置** | provider、禁用的插件、主题偏好、权限预设 | 仓库外的 `$DSH_HOME/profiles/web/cordis.patch.yml`（快照见 [`docs/rededa/cordis.patch.yml`](docs/rededa/cordis.patch.yml)） | 不受影响，升级后通常原样可用 | 5 分钟 |
| **L1 token** | 调色板 90 个 alias 覆盖 | `ui-brand-official/src/client/rededa-palette.ts` | 依赖 `ctx.theme.overrideTokens` 仍在；token 名可能新增/改名 | 10 分钟 |
| **L2 槽位** | 首页背景、标题图标、侧栏品牌位 | `ui-brand-official/src/client/{RededaHomeFrame,RededaHeroMark}.tsx` + `index.ts` | 依赖 slot 名与 owner props 不变 | 30 分钟 |
| **L3 组件源码** | 侧栏隐藏入口、设置白名单、品牌位组件 | `ui-sidebar/src/client/SidebarRoot.*`、`ui-settings-general/src/client/index.ts` | **必然产生文本冲突**，需手工重贴 | 1–2 小时 |
| **L4 文案** | 品牌名、hero 文案、欢迎语 | 各包 `locales.ts` | 上游可能改文案 → 冲突 | 1 小时（可脚本化） |
| **L5 资源** | 图标、背景图、`index.html`、manifest | `apps/web/public/*`、`apps/web/index.html` | 一般不冲突，除非上游换资源同名文件 | 10 分钟 |

---

## 4. 逐项改动明细（含 grep 锚点）

> 锚点=升级后在仓库里 `grep -n "<锚点>"` 能找到的位置；找不到说明上游结构变了，需要人工判断。

### L1 主题 token

| 项 | 文件 | 锚点 | 依赖的上游接口 |
|---|---|---|---|
| 调色板定义 | `packages/client/ui-brand-official/src/client/rededa-palette.ts` | `export const REDEDA_TOKENS` | 无（纯数据） |
| 挂载 token 层 | `packages/client/ui-brand-official/src/client/index.ts` | `ctx.theme.overrideTokens(REDEDA_TOKEN_SOURCE, REDEDA_TOKENS)` | `ThemeRuntime.overrideTokens(source, {token:{light,dark}})`，位于 `ui-theme/src/client/index.ts` |
| 暗色偏好 | `$DSH_HOME/profiles/web/cordis.patch.yml` → `id: ui-theme` | `preference: dark` | ui-theme `Config.preference` |

取值来源：Red Copilot 的 `src/styles/variables.css`（`--rp-*`），映射成 DSH 的 `--dsw-alias-*` / `--dsw-specific-*` / `--dsw-radius-*`：

| 语义 | 值 |
|---|---|
| 画布/面板栈 | `#242424 → #2a2a2a → #2f2f2f → #353535`，侧栏 `#2c2c2c` |
| 边框 | `#3a3a3a / #464646 / #535353 / #5f5f5f` |
| 文字 | `#f1f1f1 / #c4c4c4 / #b7b7b7 / #989898` |
| 强调 | `#0d99ff`（hover `#00c3ff`，选中/用户气泡 `#1a6094`） |
| 状态 | 成功 `#67c23a`、警告 `#e6a23c`、错误 `#fe5f5f` |
| 圆角 | 4/4/6/8/10/8（`--dsw-radius-xs..panel`） |

**升级风险**：`overrideTokens` 的签名若变（现在是 `(source: string, tokens: Record<string,{light,dark}>)`），这一层立刻失效；token 名被重命名会导致部分区域回落到原厂色（不会崩，只会「一部分变回蓝色/白色」）。

### L2 槽位装配

| 项 | 文件 | 锚点 | 依赖的上游契约 |
|---|---|---|---|
| 首页背景图 | `ui-brand-official/src/client/RededaHomeFrame.tsx` | `data-rededa-home-backdrop` / `rededa-home-backdrop` | slot `conversation.hero.frame`（HOC），owner props `{ hero: boolean }` |
| 背景图样式 | `ui-brand-official/src/client/RededaHomeFrame.module.css` | `.backdrop` | CSS `url('/rededa-home-bg.png')`，资源在 `apps/web/public/` |
| 标题前图标 | `ui-brand-official/src/client/RededaHeroMark.tsx` | `RededaHeroMark` | slot `conversation.hero.brand.mark`（single），props `{ size: number }` |
| 注册点 | `ui-brand-official/src/client/index.ts` | `conversation.hero.brand.mark` / `rededa-home-backdrop` | 见上 |
| 侧栏品牌图标 | `ui-sidebar/src/client/SidebarRoot.tsx` | `function BrandLogo()` | 无 slot；直接替换 `FishLogo` 回退 |

**鲸鱼组件**：`ui-brand-official/src/client/home-whale/` 仍在仓库里但已不再注册，可安全删除；升级时若上游改了它，忽略即可。

### L3 组件源码（最脆，升级必冲突）

| 项 | 文件 | 锚点 | 改动 |
|---|---|---|---|
| 侧栏隐藏入口 | `ui-sidebar/src/client/SidebarRoot.tsx` | `HIDDEN_PANEL_IDS` | `new Set(['plugins','schedules'])`；面板列表与 More 菜单改用 `visiblePanels`；More 在无可见面板时不渲染 |
| 侧栏品牌位 | 同上 + `SidebarRoot.module.css` | `.brandLogo` | 24×24 圆角图标 `img src="/rededa-mark.png"` |
| 设置白名单 | `ui-settings-general/src/client/index.ts` | `VISIBLE_SECTION_IDS` | `new Set(['general','models'])`，过滤 `ctx.slots.entries('settings.section')` |

**上游契约点**（升级时必须逐个人工确认）：

1. `SidebarRoot` 里面板数据来自 `usePanels`，固定面板常量 `FIXED_PANEL_ID = 'plugins'`（`panel-pins.ts`）。
2. 设置导航数据来自 `ctx.slots.entries('settings.section')`，行结构 `{ id, order, label }`。
3. `renderSlot('sidebar.brand.name', { label: t('brand.localBuild') }, …)` —— fork 的 RedAgent 提交引入了 `label` 参数，重贴时不要丢。

### L4 文案

| 项 | 文件 | 锚点 | 值 |
|---|---|---|---|
| 产品名（侧栏/本地构建） | `packages/client/locale/src/locales/*.ts`（8 语言） | `'brand.localBuild'` | `RedEDA` |
| 首页大标题 | `packages/client/ui-conversation/src/client/locales.ts` | `'hero.headline'` | `From idea to layout` / `从想法到版图` |
| 标题徽标 | 同上 | `'hero.preview'` | `RedEDA` |
| 欢迎语 | `packages/client/ui-settings-models/src/client/locales.ts` | `welcomeBody` | RedEDA 就绪文案（含「基于开源智能体运行时构建」） |
| 引导语 | 同上 | `onboardingDescription` | `配置 RedEDA 模型网关，即可开始使用。` |
| 产品名批量替换 | `packages/client/**`、`apps/web/**`（含测试与快照） | `RedEDA`（原 `RedAgent Harness`） | 118 个文件 |

**注意**：批量替换是用脚本做的（`RedAgent Harness` → `RedEDA`），升级后如果上游又出现产品名，重跑同样的替换即可；但**不要**替换 `DeepSeek` 开头的模型名/账号 provider 名。

### L5 资源与外壳

| 项 | 文件 | 说明 |
|---|---|---|
| 站点标题/图标引用 | `apps/web/index.html` | `<title>RedEDA</title>`、`apple-mobile-web-app-title`；浏览器标签页使用 `redai.ico`（16×16、24×24），不替换 PWA 安装图标 |
| PWA 清单 | `apps/web/public/manifest.webmanifest` | `name` / `short_name` = RedEDA |
| 图标全套 | `apps/web/public/{favicon.png,icon-192.png,icon-512.png,icon-maskable-512.png,apple-touch-icon.png}` | 由 `rededa-icon.png` 用 `sips` 批量生成 |
| 品牌图 | `apps/web/public/rededa-mark.png`（24×24）、`rededa-home-bg.png`（1849×1046）、`rededa-home-bg-mobile.png` | 首页与侧栏共用取自 `redai.ico` 的 24×24 图像；背景来自 Red Copilot |

---

### 当前 Web 版：升级后逐项核对

| 位置 | 应看到的行为 | 恢复位置 |
|---|---|---|
| 首次打开 / 左下角 | 不弹出 DeepSeek 登录引导；左下角保留设置，不显示登录和意见反馈 | Windows 独立配置 `%USERPROFILE%\.dsh-redagent\profiles\web\cordis.patch.yml`：`ui-settings-models.config.credentialOnboarding: false`，`ui-settings-account.disabled: true`。两项不影响本地 Web 服务的访问认证。 |
| 设置 | 导航只显示「通用设置」和「自定义 API」。后者只列出已配置的自定义接口，没有接口时直接显示创建表单；不删除内置模型配置 | `ui-settings-general` 仍允许内部 ID `models`；`ui-settings-models/src/client/index.ts` 将它注册为 `CustomApiSection`，`ModelsSection.tsx` 按 `entry.declared` 筛选。 |
| 新会话 | 工作区和模型选择仍可见，不显示「标准模式」下拉框；默认模式不变 | `ui-conversation/src/client/skeleton/ConversationContent.tsx` 的 `heroWorkspaceRow` 不渲染 `conversation.hero.agentPreset`。 |
| 新会话权限 | 默认「受限模式」。主控选择「自主模式」后，已核验的工程子 Agent 可直接读写文件、运行 PowerShell 和使用绑定编辑器的兼容工具 | 检查[插件预设](integrations/redpcb-host/cordis.patch.yml)的 `defaultPreset: rededa-restricted`，在主控会话选择 `/permission rededa-autonomous` |

### Windows 外置 PCB 聊天框

[侧窗原型](scripts/rededa-companion/README.md)按 `red_pcb` 窗口标题中的完整 `.rpcb` 路径绑定设计会话。设计就绪（交接释放 pending 标记）后跟随器即创建侧窗，不必等用户聚焦编辑器。侧窗始终吸附在编辑器框外（优先右、其次左），两侧都放不下时移到屏幕外、不覆盖画布也不缩放编辑器，编辑器缩小腾出空间后自动回到框外；用户可拖拽改变侧窗大小，跟随器保留该尺寸。显示侧窗时不抢占键盘焦点（不再用 `AttachThreadInput`/`SetForegroundWindow`），点击侧窗即可输入、中文输入法正常切换，任务栏图标不再因抢焦点被拒而持续闪烁；用户主动最小化的侧窗不被反复弹回。设计窗口最小化或切到其他应用时收起。普通 Web 主对话不使用此绑定。可见侧窗使用独立 Edge 来宾环境并禁用同步，不继承旧 profile 的网页；页面在**加载前**经 `addInitScript` 注入 `translate="no"`/`notranslate` 并把文档 `lang` 对齐用户语言，抑制 Edge 翻译提示（加载后再设已太晚，Edge 在加载完成时即判定；实测开启 Translate 功能后此注入仍能消除「翻译英语页面?」气泡）。窗口身份按专属来宾进程（[window-native.cs](scripts/rededa-companion/window-native.cs) `CompanionWindow`）识别，不再依赖零宽标题标记——标题由应用 [DocumentTitle](packages/client/ui-layout/src/client/DocumentTitle.tsx) 管理，旧标记法会在对话中标题变化时误判窗口丢失而闪退；启动核验仍要求本机 URL 与会话 ID 匹配。来宾窗口启动时经 CDP 先停到屏幕外，核验后由跟随器吸附到位，避免桌面闪现黑色空白窗。升级后用从未打开的新设计验收：无需确认浏览器同步、不出现翻译提示或无关网页、不修改个人 Edge 设置；直接打开编辑器（非主控派发）的独立会话对话后不闪退。

升级后，用同一目录下两个不同的 PCB 文件验证：分别打开侧窗、切回原设计、移动窗口，再将两个编辑器都最小化，分别先还原其中一个。确认对应侧窗可见、另一侧窗仍隐藏；活动侧窗吸附在编辑器框外，不依赖键盘焦点。把编辑器放大到两侧放不下侧窗，确认侧窗移到屏幕外而非覆盖画布，缩小后回到框外；在侧窗切换中文输入法输入中文，确认候选窗正常、任务栏不持续闪烁。最后从同一路径重开，核对会话复用。若不能恢复，分别核对 Windows 标题识别、浏览器登录和 `ui-workspace` 的设计会话导航；不要将登录链接、Cookie 或侧窗浏览器配置目录提交到仓库。

### PCB 工程身份查询（可选 Host 插件）

[RedPCB Host 插件](integrations/redpcb-host/README.md)只向 PCB 工程会话提供无参工具 `pcb_current_design()`，普通主对话不提供。宿主按调用会话的 ID 找到唯一窗口，从所属进程的 IPv4 回环监听端口发现 MCP，通过 `ecad_design_inspect_v1` 核对设计名。查询结果只证明查询时刻的身份；不开放修改、保存，也不代表整个 Agent 的其他工具都被隔离。前端在 [rededa-design.ts](packages/client/ui-workspace/src/client/rededa-design.ts)内实现与 Host [identity.mjs](integrations/redpcb-host/identity.mjs)兼容的 v1 身份算法，避免客户端 bundle 跨包导入本地 Host 文件；原有工程会话无需迁移。

换机或升级时只在 RedAgent 的 Web profile 安装、启用此本地 bundle，不要挂到普通 DSH 实例或全局 MCP 列表。升级后运行 `node --test integrations/redpcb-host/identity.test.mjs`、`pnpm exec vitest run packages/client/ui-workspace/tests/rededa-design.client.spec.ts packages/client/ui-workspace/tests/workspaces-service.client.spec.ts -t "RedEDA"` 与 `node --test --test-name-pattern "derives the published|reject credentials" scripts/rededa-companion/auth-browser.test.cjs`，确认 Host、客户端和侧窗启动器对固定路径仍生成原有 Session ID；再运行 `pnpm --filter @deepseek-ai/dsh-client-ui-workspace exec tsc -b tsconfig.client.json` 和 `pnpm --filter @deepseek-ai/dsh-client-ui-workspace exec tsdown --config-loader native --env.DSH_BUILD_FACE client`，确认发布构建不再解析 `integrations/` 路径。最后从两个真实工程侧窗分别询问「我绑定的是哪个设计？」，检查工具结果中的路径，而不是只看模型文字；窗口、进程或端口有歧义时应返回不可验证，不应选择其他设计。

### PCB 工程会话的设计 MCP 绑定

工程子会话由 [RedPCB 插件](integrations/redpcb-host/README.md)在宿主侧绑定：按会话 ID 找到唯一编辑器实例，核验设计后保持 MCP 连接，把 `mcp__pcb__<工具名>` 只暴露给该会话，并在系统提示中写明设计路径、连接三态（连接中 / 已核验 / 不可用）与「不要询问环境」的要求。模型因此无需询问路径、MCP 服务或端口；编辑器关闭后工具随连接撤下。业务包[能力声明](rededa_bussiness_package/redpcb/capabilities.json)中的全部兼容工具始终对受管工程子 Agent 可见，不再由当前动作或最近读取的 skill 缩减；[能力加载器](integrations/redpcb-host/business-capabilities.js)校验声明，[binding.js](integrations/redpcb-host/binding.js)保留设计身份、连接代际、取消和未知结果保护。保存按[业务规则](rededa_bussiness_package/redpcb/skills/save-pcb/SKILL.md)报告回执，不自动关闭或宣称独立落盘验证。主控只派发完整任务；受管工程子 Agent 继承完全访问 sandbox，通过自己的专用工具启动 RedEDA，并直接执行声明能力。旧独立设计会话仍使用自身审批策略。仅在独立 RedAgent 启用原生工具调度与此宿主策略。升级后恢复 [business-policy.js](integrations/redpcb-host/business-policy.js)的受管子 Agent 检查、[skill-catalog.js](integrations/redpcb-host/skill-catalog.js)和 [binding.js](integrations/redpcb-host/binding.js)的直接写入判定。运行 `node --test integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/connection-lifecycle.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/delegated-approval.test.mjs integrations/redpcb-host/project-tool.test.mjs` 核对子 Agent 独占启动、完整 skill 目录、直接写入、旧会话审批和连接保护。

升级后核对：`integrations/redpcb-host/` 下仍有 `binding.js`、`prompt.js`、`mcp-tools.js`、`adapters/{registry,pcb}.js`，且 `index.js` 仍注册 `registerMcpTools` 与 `registerBindingPrompt`。用两个真实设计验收：两侧窗分别询问可用工具与设计路径，结果各自只对应本设计；在主控会话中不应出现 `mcp__pcb__` 工具；关闭其中一个编辑器后该侧窗报告不可用原因，另一个侧窗不受影响。单测覆盖这些路径：`node --test integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/bound-registration.test.mjs integrations/redpcb-host/tests/handoff.test.mjs`。

主控选中「自主模式」时，只有已核验归属的工程子 Agent 可直接使用文件搜索、读写、PowerShell 和当前编辑器提供的兼容工具，包括未列入业务包的操作、外部网表导入、PDF 与器件坐标导出。切回受限权限预设后，已缓存的自主工具不得继续执行。升级后恢复 [business-policy.js](integrations/redpcb-host/business-policy.js) 的 `hasAutonomousAccess`、[index.js](integrations/redpcb-host/index.js) 的主控预设检查、[binding.js](integrations/redpcb-host/binding.js) 的执行前复核及 [engineer-files.js](integrations/redpcb-host/engineer-files.js) 的文件规则。运行 `node --test integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/delegated-approval.test.mjs integrations/redpcb-host/tests/engineer-files.test.mjs`，核对工程外文件读写、导出工具、切换预设撤权和设计隔离。

### 工程子 Agent 提问路由

升级后用没有精确 `GND` 网络、但存在相似网络名的测试网表执行[最小闭环实验](rededa_bussiness_package/redpcb/bussiness/最小闭环实验/SKILL.md)。工程师应先列出真实候选并提问。选择其他网络时，在原板复核后只为本次实验使用；选择跳过时，第 8–10 步均记为未核验。没有明确答复时不得画铜。

专用宿主通过[业务策略](integrations/redpcb-host/business-policy.js)排除通用技能自动目录，保留业务包技能，允许主控和受管工程师使用本会话的 `todo_write`。升级后重启 RedAgent 并新建会话，确认预检时不会要求加载本机通用编程技能，记录进度不触发工具拒绝。用 `node --test integrations/redpcb-host/tests/business-policy.test.mjs` 复查策略。

升级后保留[工程任务交接规则](integrations/redpcb-host/project-agent.js)和 [RedPCB 业务包](rededa_bussiness_package/redpcb/README.md)中的导出技能。用一次性测试板验证：坐标接口不兼容或 PDF 通道打不开时，若有对应的 RedEDA 命令行程序且任务已授权保存，工程师应在保存成功后用本次设计副本导出，核对坐标数据行数与放置数、PDF 文件头及非空文件。两种方法都不可用时，确认工程师说明缺项与影响并询问是否跳过；选择继续应复用原工程并列明未核验项，选择停止或未收到答复不得继续写板。保存结果未知时禁止退出。

RedPCB Host 只向受管工程子 Agent 提供 `rededa_ask_user`。全局交互模式由所属主控的 `rededa_set_interaction_mode` 持久设置；`autonomous` 通过子 Agent 自身 scope 的 `ctx.userQuestions` 直接提问，`restricted` 把带唯一 ID 的原问题和选项写入工程状态并发送给主控，子 Agent 立即得到 `pending`。主控必须用自己的 `ask_user_question` 原样询问，再用 `rededa_answer_question` 返回同一 `projectId`、`questionId` 和实际答案。问题或答案发送失败后，以相同内容重试会复用原问题 ID；已持久化的答案也能由子 Agent 再次调用同一问题取回。该路由是至少一次投递，接收端按问题 ID 去重。只有所属主控可回答，模式切换只影响后续问题。单独切换提问路由不会改变主控的权限预设；受管子 Agent 的通用 `ask_user_question` 被业务策略拒绝。

升级后在 [bundle patch](integrations/redpcb-host/cordis.patch.yml) 恢复 `id: user-questions` 的 `config.allowDelegated: true`，不要插入第二个服务；同时恢复 [interaction-router.js](integrations/redpcb-host/interaction-router.js)、[business-policy.js](integrations/redpcb-host/business-policy.js)对通用工具的拒绝和 [index.js](integrations/redpcb-host/index.js)的 `userQuestions` 注入。运行 `pnpm exec vitest run packages/interaction/user-questions/tests/user-questions.spec.ts` 和 `node --test integrations/redpcb-host/tests/interaction-router.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs`。真实验收时先在自主模式提问，确认问题只出现在工程会话；再切到受限模式，确认主控收到精确问题、错误工程或错误 ID 不能回答、答案只回到原工程子 Agent。

### 工程 Agent 状态域

RedPCB Host 的完整工程编排能力通过 base profile 的 `ctx.storageDomain` 打开 `rededa_project_agents` domain，不再把工程所有权、全局交互模式、实例阶段或受限问题写进 Session 对话日志。domain 使用版本 1 和严格 zod schema；reopen 时非法记录或不兼容版本会阻止工程编排能力激活。恢复出的工程记录默认不可操作，子 Agent 只保留 `rededa_project_instance` 以重新核对工程 ID、所属子 Agent、主控、设计路径和工作区路径；通过后才恢复 skill、问题路由、绑定和直接写入。运行状态视图只返回这些身份、任务/实例阶段、等待标记与失败代码，不返回任务正文、问题正文、选项、工具参数或 transcript。仓库本地 bundle 用 `defaultInteractionMode: autonomous` 指定没有持久 controller 记录时的默认模式，非法模式会在加载时失败。

上游升级后恢复 [project-state.js](integrations/redpcb-host/project-state.js)、[bundle 文件与依赖清单](integrations/redpcb-host/package.json)中的 `project-state.js`/`project-instance-tool.js`/`zod`、[Host 生命周期装配](integrations/redpcb-host/index.js)中的 `storageDomain` 注入和关闭 disposer，以及 [bundle patch](integrations/redpcb-host/cordis.patch.yml)中的 `defaultInteractionMode`。运行 `node --test integrations/redpcb-host/tests/project-state.test.mjs integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/project-tool.test.mjs`；测试必须覆盖真实 `DomainFacility` 的双生命周期 reopen、非法介质拒绝、并发首个所有者竞争、状态脱敏、恢复后身份复核、子 Agent 独占启动和卸载关闭。若 domain 打不开，只读 `pcb_current_design` 可继续存在，但 `rededa_project` 不应出现。

### 工程子 Agent 所有的 RedEDA 实例

升级后恢复[退出技能](rededa_bussiness_package/redpcb/skills/exit-pcb/SKILL.md)。在一次性测试工程中验证：退出工具只返回已调度时，自主工程师用已核实的设计路径、进程 ID 和启动时间确认原进程是否结束。不能唯一匹配时应报告未核验，不能仅按进程名判断或终止进程。

升级后恢复[工程文件规则](integrations/redpcb-host/engineer-files.js)中 Gerber 子层名的独立校验，在 Windows 运行 `node --test integrations/redpcb-host/tests/engineer-files.test.mjs`。在空 `gerber` 目录导出 TOP 和 BOTTOM，核对 `ETCH/TOP`、`VIA CLASS/BOTTOM` 等原生图层名可用，两面文件均非空。带路径分隔符的 Film 名和非空目标目录仍应被拒绝。

升级后用新建的测试工程验证续办：放置器件后保留未保存现场，恢复原会话时按[实例工具](integrations/redpcb-host/project-instance-tool.js)说明沿用原 `create` 和路径，`ready` 实例只重新核验绑定，不重新开板。按[移动](rededa_bussiness_package/redpcb/skills/move-component/SKILL.md)和[旋转](rededa_bussiness_package/redpcb/skills/rotate-component/SKILL.md)技能逐次枚举唯一可编辑的 `component`，即使子对象只有引脚也应能移动并原地旋转。核对位移、角度以及旋转前后位置不变。

主控 `rededa_project` 现在只规范化路径、创建或恢复唯一持久工程子 Agent、写入完整任务，并返回 `assigned`；它不检查目标文件、不预留窗口、不调用启动器。新子 Agent 的首条任务要求先调用 `rededa_project_instance`，再立即开始工程工作。该工具只向精确受管子 Agent 暴露，并在任何原生动作前核对设计 hash、所属主控、持久任务、工作区、Windows 平台和 `danger-full-access` sandbox；随后检查 create/open 文件条件、预留精确设计、启动并核验同一路径、等待绑定，将状态写成 `launching`、`binding`、`ready` 或失败。原生调用后结果不确定时写入 `unknown`，再次调用只返回 `outcome_unknown`，不会自动启动第二个实例。

上游升级后恢复 [project-agent.js](integrations/redpcb-host/project-agent.js)、[project-tool.js](integrations/redpcb-host/project-tool.js)、[project-instance-tool.js](integrations/redpcb-host/project-instance-tool.js)、[index.js](integrations/redpcb-host/index.js)中的装配和 [business-policy.js](integrations/redpcb-host/business-policy.js)中的执行允许项。确认 package `files` 包含 `project-instance-tool.js`。运行 `node --test integrations/redpcb-host/tests/project-agent.test.mjs integrations/redpcb-host/tests/project-instance-tool.test.mjs integrations/redpcb-host/project-tool.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs`，再用一个全新工程验证主控只返回 `assigned`、工程子 Agent 自己启动并到达 `ready`。已有主控启动会话或独立设计会话必须通过主控重新创建受管任务；返回 `legacy_session_requires_migration` 时不要接管、改父会话或复用旧实例。

### 主控结构化监控

工程级调度使用[稳定设计标识与主控执行地址](integrations/redpcb-host/identity.mjs)。新版主控可直接 `open` 其他主控已空闲的受管设计；新主控不继承旧对话、权限或待回答问题。升级时同时恢复[调度](integrations/redpcb-host/project-agent.js)、[工程状态](integrations/redpcb-host/project-state.js)、[能力检查点](integrations/redpcb-host/capabilities/runtime.js)、[侧窗](scripts/rededa-companion/README.md)和[客户端寻址](packages/client/ui-workspace/src/client/rededa-design.ts)。保留工程与能力存储，不手改会话头。重建客户端并重启独立 Host 后，以主控一打开 A、B，任务结束后主控二分别打开两板，再切回 A；检查稳定设计标识不变、侧窗与当前工程师一致，B 不受影响。进行中、未决写入或待答时不得抢占。

主控通过 `rededa_project_status` 查看当前调度的工程，只接收设计和执行身份、路径、活跃状态、归属、任务/实例/绑定阶段、等待标记和失败码。受限问题等待期间保持 `waiting`。状态查询不返回任务正文、问答、工具参数或对话，也不启动、重建或修复工程。`stale`、`conflict`、`unverified` 须复核，不能通过创建第二实例处理。通用 `send_message` 与 `interrupt_agent` 只允许指向当前调度且目录中唯一匹配的直属工程子 Agent。关闭编辑器不会删除记录。

升级时保留 [project-status-tool.js](integrations/redpcb-host/project-status-tool.js)、[business-policy.js](integrations/redpcb-host/business-policy.js)中的状态定义检查和相邻 Agent 目标检查，并确认 [package.json](integrations/redpcb-host/package.json)不再打包 `action-handoff.js`、`controller-approval.js`、`write-proposals.js`。运行 `node --test integrations/redpcb-host/tests/project-status-tool.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs`，再创建两个测试工程，确认主控能区分运行与未运行子 Agent、绑定失败与实例失败，且输出不含任务原文或工程师对话。仓库的 [RedEDA 无密钥 Session 场景](snapshots/session/rededa-project-agent/snapshot.yml)还必须覆盖一次子 Agent 启动、自主提问、受限问题转发、匹配答案回送和脱敏状态；在任一支持平台运行 `pnpm run test:snapshot snapshots/session/headless.snapshot.ts -t rededa-project-agent`。

受管 PCB 工程师从主控收到完整工程任务后，用 `rededa_list_skills` 查看全部已启用领域 skill，再用 `rededa_read_skill` 按需读取任意列出的正文。读取一个 skill 不会缩减后续可读目录或编辑器工具；主控不再调用 `rededa_assign_action`。升级后运行[skill 目录测试](integrations/redpcb-host/tests/skill-catalog.test.mjs)与[旧动作回归](integrations/redpcb-host/tests/action-handoff.test.mjs)，再验证“画完未保存 → 主控建议保存 → 用户答好 → 原工程师原地保存”：运行[委派与保存回归](integrations/redpcb-host/tests/delegated-approval.test.mjs)，并核对[主控规则](rededa_bussiness_package/主控Agent/skill.md)只派发完整任务。用户答好可以形成保存任务，但工具结果仍必须由原工程师回报和核验。

### 矩形板框业务规则

升级时保留[画矩形板框或轮廓的业务 skill](rededa_bussiness_package/redpcb/skills/draw-rectangle-outline/SKILL.md)。用“画一个 60×40 的板框”检查：若完整任务未指明类型，工程师应在写入前询问是唯一的铜皮设计板框，还是其他 outline 层上可有多个的普通矩形；已指明类型则不重复询问。

### 主控启动规则

独立 RedAgent 的普通主控在第一条模型请求前自动获得[主控业务规则](rededa_bussiness_package/主控Agent/skill.md)。升级时保留这份正文、仓库目录结构以及本地 Host 插件的 `rededa:controller` 提示段注册。修改正文后重启独立 RedAgent，不需要把技能装进全局目录。运行 `node --test integrations/redpcb-host/tests/controller-prompt.test.mjs` 核对首轮模型消息及侧窗、子会话隔离；该测试不启动 PCB。

### 业务包技能文案

主控规则、18 个 PCB 原子 skill 和开发场景的说明采用统一的短句与分层表达，便于工程师和维护者查找前提、操作步骤、验证依据和停止条件。工程子 Agent 现在从完整目录按需读取正文；skill 内容仍不改变工具名、参数或验收判据。

升级时保留 `rededa_bussiness_package/主控Agent/skill.md`、`development.md`、`redpcb/skills/` 与 `redpcb/bussiness/` 下的正文。升级后运行 `pnpm run test:docs` 检查文档与 skill 元数据，再运行 `node --test integrations/redpcb-host/tests/controller-prompt.test.mjs integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/action-handoff.test.mjs`，确认主控仍加载业务规则、开发场景只在配置开启时进入完整目录。用一次 `rededa_list_skills` 与多次 `rededa_read_skill` 的开发场景验收，确认所有已启用 skill 可读，且读取正文不改变编辑器能力。

### 业务包自说明入口

把 `rededa_bussiness_package` 交给未接触过 RedEDA 的 Agent 时，根 [README](rededa_bussiness_package/README.md)说明产品背景、角色关系、源码仓启动入口和缺失宿主时的边界，根 [AGENTS.md](rededa_bussiness_package/AGENTS.md)要求先判断主控、绑定工程师或纯目录阅读环境。[RedPCB README](rededa_bussiness_package/redpcb/README.md)提供动作目录、最小闭环入口与故障分层，[RedPCB AGENTS.md](rededa_bussiness_package/redpcb/AGENTS.md)约束动作选择、按依赖读取和开发动作隔离。陌生 Agent 应先从这些入口建立上下文，不需要遍历整个仓库才能解释 RedEDA 或找到最小闭环。

升级时保留上述四个入口文件及其相对链接；业务包单独复制时仍应明确它不含可执行宿主。升级后把该目录交给一段没有 RedEDA 背景的新会话，询问“RedEDA 是什么、当前能否执行、如何启动、怎样跑最小闭环”，确认它能区分源码仓启动、已运行 Host、单点直连和纯目录阅读，并且不会猜端口、绕过 `pcb-min-loop` 的 development 生命周期或把冒烟结果说成制造就绪。

### 主控新建与打开 PCB 工程

Windows 普通主控通过 [RedPCB Host 插件](integrations/redpcb-host/README.md)的 `rededa_project` 发起交接。目录由用户指定或默认采用主控会话当前工作目录；创建不得覆盖同名 `.rpcb`。启动器先按完整设计路径复用已经打开的目标；目标未打开时，按 `RedEDA.exe` 的真实进程路径和最新 `HomeIpcResponder` 回环监听判断 HOME 状态。HOME 已就绪就复用，正在启动就等待，未运行才启动一次；服务核验通过后再启动 RedPCB。残留注册进程、旧日志端口和其他软件窗口不算 HOME 就绪，也不会被关闭或重启。新建只需启动一次 RedPCB：目标路径不存在时，编辑器会直接在该路径生成空白板，宿主等文件写盘非空后才报告就绪，并用文件创建时间排除“启动期间同名文件被占用”的误报。跟随器按设计身份暂缓侧窗的首次打开，交接完成后恢复。若宿主异常退出遗留 `.lock`，先退出对应宿主并确认没有正在交接的任务，再清理 `%LOCALAPPDATA%\RedEDA\Companion\pending` 下对应设计的单个标记。

同一目录的双板请求可一次传入两个不同 `names`；原生新建保持串行（本机实测并发时其中一个编辑器未能确认正常状态），单次新建实测约 20 秒报告就绪（此前双次启动约 57 秒）、约 30–50 秒后完成 MCP 核验；双板仍不承诺一分钟内全部就绪。每个目标独立防覆盖、核对工程路径并生成子会话，按输入顺序逐项报告结果。若仅一个成功，返回 `partial`，不要把成功项再次新建。升级验收须分别核对两份文件、两个会话身份及侧窗可交互状态，不能把“并发任务已提交”视为两板就绪。

新建依赖 RedEDA 3.0 R3 已核验的产品启动配置和纯 ASCII 完整路径；非 ASCII 新建路径在本机未可靠落盘，应提前拒绝。旧独立会话保留为 `legacy`，不改写父子关系。升级后分别验证：什么都未打开时自动启动 HOME 后开板；HOME 已就绪时不重复启动；HOME 正在启动时等待；其他 RedEDA 软件或无关软件已打开时保持原状；目标设计已打开时按完整路径复用；HOME 服务未就绪时不启动 RedPCB并返回明确原因。独立启动主控和侧窗可用[联合启动脚本](scripts/rededa-companion/start-redagent.ps1)；已运行主控时不要启动第二份。

### 开发期 PCB 编辑链路冒烟

[单点能力与连续执行提案](.agents/notes/proposed/architecture/2026-12-13-rededa-skill-execution.zh.md)的首个实现是[合并铜皮](integrations/redpcb-host/README.md#单点能力)。自主工程师一次调用 `rededa_execute_capability` 即可检查、提交、查询任务并读回新对象，只有 `verified` 的 `object` 可用于挖洞。主控只看到阶段和失败码。受限模式保留逐项调用。未确认的写入在重启后仍暂停。

自主工程师在实例 `ready` 后可调用 [start-environment](rededa_bussiness_package/redpcb/skills/start-environment/SKILL.md)，一次只读核验编辑器响应、绑定设计和板单位精度。升级后恢复[核验方法](integrations/redpcb-host/capabilities/start-environment.js)、公共板单位、目录版本、宿主注册和多步只读查询。`bridge_ping_v1` 归入 PCB 适配器的只读工具，避免在业务声明中重复登记。用已打开的测试板核验 `pong`、路径、单位和精度，设计不匹配时不得读后续设置。坐标导出与丝印仍须单独预检。

自主工程师可单独做[坐标导出预检](rededa_bussiness_package/redpcb/skills/export-fpt-coordinates/SKILL.md#只读预检)。升级后恢复[预检方法](integrations/redpcb-host/capabilities/export-fpt-coordinates.js)、目录版本、注册和启动器安装核验。`plctxt_usage` 由 PCB 适配器声明只读。用已绑定测试板检查只调用一次用法查询，正常时返回 `editor`，接口不匹配且找到备用程序时返回 `cli_after_save`。两种结果均须为 `exported: false`；拒绝、断连或其他错误不得切换路径。

升级后从[业务包入口](rededa_bussiness_package/README.md)核对[中文效率专题](rededa_bussiness_package/专题/业务执行效率优化/README.zh.md)及实验记录可访问，确认动作目录与主控提示未引用专题。

方案 F 的[职责划分](rededa_bussiness_package/专题/业务执行效率优化/02-执行架构优化.md)与[开发路径](rededa_bussiness_package/专题/业务执行效率优化/07-分层混合开发路径.md)是开发资料。升级后保留专题导航、任务表和实机记录；按当前 Host 注册内容核实可执行方法，不能依据计划启用 Runner 或修改权限。

升级后按[单项能力规范](rededa_bussiness_package/专题/业务执行效率优化/08-Capability单项能力规范.md)复核移动读回、仅预检不导出和板框模拟项三种结果；在仓库根目录运行 `node --test integrations/redpcb-host/tests/capability.test.mjs`，确认丢失回执不重写。规范只供开发，不加入运行时提示。

[CAP-02 退出评审](rededa_bussiness_package/专题/业务执行效率优化/09-退出能力可行性.md)未放行自动退出能力。升级后核对保存后再改、延后导出和断连恢复的证明条件；不得将已有退出工具声明误作已注册的单项方法，原有退出 Skill 保持不变。

恢复受管工程时，[绑定提示](integrations/redpcb-host/prompt.js)引导工程师按原分配核验实例；[Host](integrations/redpcb-host/index.js)和[能力执行器](integrations/redpcb-host/capabilities/runtime.js)在实例与连接就绪后才提供编辑工具。升级后恢复这三处，重启独立 Host，打开原主控与已有测试板，确认上次仅绑定失败时先复核绑定，不重复启动编辑器；用只读查找确认新步骤可用，不自动重发旧写入。

CAP-04 支持按位号原地相对旋转。升级后恢复[旋转方法](integrations/redpcb-host/capabilities/rotate-component.js)、[移动与旋转共享查询](integrations/redpcb-host/capabilities/editable-component.js)、注册、目录版本、[旋转 Skill](rededa_bussiness_package/redpcb/skills/rotate-component/SKILL.md)和第 7 步归属。重启独立 Host，在新授权测试板上按[器件回归判据](rededa_bussiness_package/专题/业务执行效率优化/实验记录/器件连续操作实机回归.md)独立查找复核角度和移动后原点，不重放历史相对写入。用离线测试复查回执缺失后不重发。

PERF-010 采用[意图与显式步骤分层](rededa_bussiness_package/专题/业务执行效率优化/10-最小Runner设计.md)。升级后恢复[器件配方](integrations/redpcb-host/runner/component-plan.js)、[顺序校验](integrations/redpcb-host/runner/sequence.js)和移动、旋转方法的 `inputProblem`，运行 `node --test integrations/redpcb-host/tests/runner-plan.test.mjs` 核对两条路径及末步无效时整段拒绝。

PERF-011 仅在测试中接入[串行原型](integrations/redpcb-host/runner/pilot.js)。升级后保留 Runtime 的 `withSegment`、`checkPrepared` 和 `rededa_runner_intents` 存储，按[模拟演示](integrations/redpcb-host/README.md)验证步骤间拒绝抢占、重启后重复请求不重发。不要清空意图记录或将模拟调度器注册到独立 RedAgent。

[工程师自主工作讨论纪要](rededa_bussiness_package/专题/业务执行效率优化/11-工程师自主工作与复杂任务.md)和 [Runner 业务样本分析](rededa_bussiness_package/专题/业务执行效率优化/12-EDA典型业务流程与执行信息抽象.md)仅用于研发。升级后保留专题链接，不将研究材料加入主控提示、动作目录或 Skill 依赖；临时计划与工程工作记忆仍是设计设想。

最小闭环统计区分并发墙钟、外层工具累计和内部 MCP 调用。升级后恢复[统计模块](integrations/redpcb-host/performance/stats.js)和[本地报告输出](integrations/redpcb-host/performance/output.js)，用 `node --test integrations/redpcb-host/tests/performance-*.test.mjs` 核对等待扣除、未完成区间和报告写入失败隔离。

恢复[步骤分类](integrations/redpcb-host/performance/steps.js)后，用[步骤测试](integrations/redpcb-host/tests/performance-steps.test.mjs)核对第 0–17 步与场景一致，预检不算导出，延后导出不计入保存。

升级后保留[离线基线分组](integrations/redpcb-host/performance/baseline.js)，按[验收说明](rededa_bussiness_package/专题/业务执行效率优化/06-性能回归与验收.md)复核冷热分组、重复编号拒绝和三轮门槛。性能报告不是业务通过凭证。

开发主控自动生成[本地性能报告](integrations/redpcb-host/README.md#开发性能报告)。升级后恢复 `performance` 目录、包文件清单、[开发配置](integrations/redpcb-host/cordis.patch.yml)的两个开关、工程交接、实例计时、HOME 状态及[启动脚本](scripts/rededa-companion/start-redagent.ps1)的版本注入。重启独立 Host 后用已授权的一次性工程执行最小闭环，核对用户目录下 `.dsh-redagent/performance/pcb-min-loop` 的同编号 JSON 和 Markdown，主控汇报前不得把 `running` 当成完整样本。关闭 `performanceReports` 后重启应不再写新报告。

[矩形板框](rededa_bussiness_package/redpcb/skills/draw-rectangle-outline/SKILL.md)仅在开发版最小闭环的新建测试板启用模拟分层查询。升级后恢复[实现](integrations/redpcb-host/capabilities/draw-rectangle-outline.js)、动作版本、注册、场景标识、只读外接框查询与逐层写入记录。用一次性测试板确认两笔创建、放置外接框一致、返回 `mocked` 和 [REDEDA-001](rededa_bussiness_package/redpcb/bussiness/最小闭环实验/接口缺口.md)，再次调用不重画；普通新建或打开工程应拒绝该模拟路径。

[丝印检查预检](rededa_bussiness_package/redpcb/skills/silkscreen-check/SKILL.md#只读预检)只读当前配置并核对全量 DRC 的参数。升级后恢复[预检方法](integrations/redpcb-host/capabilities/silkscreen-check.js)、目录版本、注册和 `hasTool` 的参数校验。用测试板确认只调用一次 `inspect_silkscreen_check`，保留缺层警告，返回 `drcExecuted: false`。缺少全量 DRC 工具时不得报告可用，源笔画数为零时不得推断零违规。

自主工程师可用 [find-component](rededa_bussiness_package/redpcb/skills/find-component/SKILL.md) 按完整位号只读查询器件。升级后恢复[查询方法](integrations/redpcb-host/capabilities/find-component.js)、宿主注册和只读分支、目录中的 `methodVersion: 1` 及技能正文。用下述能力测试和会话回放确认查询只调用一次 `design_findbyname_query_v1`，区分唯一可定位、未找到、多匹配、不可定位和查询失败，不返回编辑标识或覆盖写入记录。

自主工程师通过 [move-component](rededa_bussiness_package/redpcb/skills/move-component/SKILL.md) 按位号相对移动器件。升级后恢复[移动方法](integrations/redpcb-host/capabilities/move-component.js)、查询方法、宿主注册、运行时对 `writeArgs` 的校验、目录版本及技能正文。在测试板副本上要求将 U1 向右移 5 mm，核对一次能力调用只写入一次，前后坐标之差符合板精度，角度不变且未保存。回执缺失或读回不符时停止写入，重启后不得重复移动。

待合并铜皮必须用静态填充（`static_solid` / `static_crosshatch`）创建，动态铺铜 `dynamic_*` 会被合并检查判 `not_mergeable`。该前提已写入[合并技能](rededa_bussiness_package/redpcb/skills/merge-copper/SKILL.md)与[建铜皮技能](rededa_bussiness_package/redpcb/skills/create-copper-rectangle/SKILL.md)；升级后恢复这两份技能文本。

升级后恢复宿主的 [capabilities 目录](integrations/redpcb-host/capabilities/)、[注册入口](integrations/redpcb-host/index.js)、[绑定写入检查](integrations/redpcb-host/binding.js)、[工程权限](integrations/redpcb-host/business-policy.js)、[状态查询](integrations/redpcb-host/project-status-tool.js)、[轮询配置](integrations/redpcb-host/cordis.patch.yml)和[动作目录](rededa_bussiness_package/redpcb/catalog.json)中的 `methodVersion`。保留原配置目录的 `rededa_capability_runs` 存储，重启独立 RedAgent。用 `node --test integrations/redpcb-host/tests/capability.test.mjs` 和 `pnpm run test:snapshot -t rededa-project-agent` 验证自主合并、拒绝时零提交、超时重启后只读复核和主控状态。实机验证只在已授权的测试板上进行，确认工具回执的新标识、层、网络和包围盒；完整轮廓及落盘需另行核验。

仓库本地 bundle 启用 `includeDevelopmentActions` 后，在自主模式下对主控说“按业务包执行最小闭环，网表文件在：〈绝对路径〉”。主控直接派发 `rededa_project` 的 `pcb-min-loop` 动作，每次在 `Downloads` 下分配独立测试目录。工程师创建 `minloop.rpcb`，按[场景默认值与判据](rededa_bussiness_package/redpcb/bussiness/最小闭环实验/SKILL.md)执行第 0 至 17 步，结束后自动回报实际证据。`assigned` 只表示已派发；全部通过也不表示制造就绪。

升级后恢复 [min-loop.js](integrations/redpcb-host/min-loop.js) 及其打包清单、[主控工具](integrations/redpcb-host/project-tool.js)和 [Host 装配](integrations/redpcb-host/index.js)。保留[子 Agent 创建参数](packages/subagent/subagent/src/types.ts) `workspaceFromCwd`、[创建元数据](packages/subagent/subagent/src/child-agent.ts)、[运行时检查](packages/subagent/subagent/src/index.ts)、[目录传递](packages/subagent/subagent/src/manager.ts)和[工程派发](integrations/redpcb-host/project-agent.js)。重启后从不同于测试板的目录发起上述请求，核对主控首个调用为 `rededa_project`、子会话归属新工程目录、首个工具 `rededa_project_instance` 返回 `ready`，并检查预检结果和实际产物。旧会话头不更改。

升级时恢复以下位置：

- [动作目录](rededa_bussiness_package/redpcb/catalog.json)保留 `kind`、`lifecycle`、`userInvocable`、`entry` 与 `requires`；`pcb-min-loop` 是 `development` 场景，依赖原子技能。[动作加载器](integrations/redpcb-host/business-actions.js)拒绝重复动作、非法入口、未知依赖和依赖环，并在未启用开发动作时隐藏该场景。
- [能力声明](rededa_bussiness_package/redpcb/capabilities.json)只声明原子技能，不重复写 `pcb-min-loop`。[binding.js](integrations/redpcb-host/binding.js)始终加入全部兼容声明能力；`approval: "free"` 仍标识不改变设计的配置会话调用。
- [skill-catalog.js](integrations/redpcb-host/skill-catalog.js)只向精确受管工程子 Agent 提供 `rededa_list_skills` 与 `rededa_read_skill`。读取目标必须来自已启用目录，不能按任意路径读取业务包；产品配置隐藏 development 条目。
- 正式[主控规则](rededa_bussiness_package/主控Agent/skill.md)不含开发场景；只有开启开发动作时才追加[开发主控规则](rededa_bussiness_package/主控Agent/development.md)。产品配置省略 `includeDevelopmentActions`，主控和工程师均看不到 `pcb-min-loop`。
- 工具名以本机 RedEDA 3.0 R3 的 MCP 工具表为准。升级编辑器后先重新枚举工具名，再改原子能力声明；组合场景不复制工具调用细节。
- 主控派发后，工程师每次操作前都在本机重新核对编辑器连接。升级时保留 [probe.ps1](integrations/redpcb-host/probe.ps1) 的快速连接表读取和系统查询回退，运行 `node --test integrations/redpcb-host/tests/adapter.test.mjs`，确认不会把客户端、其他进程或已关闭的连接当成目标编辑器。

升级后运行：

```powershell
node --test integrations/redpcb-host/tests/business-actions.test.mjs integrations/redpcb-host/tests/skill-catalog.test.mjs integrations/redpcb-host/tests/min-loop.test.mjs integrations/redpcb-host/tests/binding.test.mjs integrations/redpcb-host/tests/business-policy.test.mjs integrations/redpcb-host/tests/delegated-approval.test.mjs integrations/redpcb-host/tests/action-handoff.test.mjs integrations/redpcb-host/tests/controller-prompt.test.mjs
```

再用真实主控验收一次：新建一块可丢弃、ASCII 路径的测试板 → 一次提供 `pcb-min-loop` 的完整输入 → 工程师从完整目录读取场景及所需原子 skill，并回报第 0 至 17 步证据。确认主控会话没有 `mcp__pcb__*` 工具，工程师可读取 `new-pcb` 等全部已启用产品 skill，读取任一正文后编辑器能力集合不缩减，声明写入不需要主控逐项批准。产品配置另做一次负向验收：省略 `includeDevelopmentActions` 后，skill 目录和主控提示均不得出现该场景。

## 5. 上游升级操作规程

```bash
# 1) 拉上游（fork 的 origin 是公开 fork；上游是 deepseek-ai/deepseek-harness）
git fetch origin            # fork
git fetch https://github.com/deepseek-ai/deepseek-harness.git master:upstream/master

# 2) 在新分支上重贴，不直接在 rededa-branding 上冒险
git switch -c rededa-branding-$(date +%Y%m%d) upstream/master

# 3) 先吃 L1/L2：把 rededa-palette.ts、RededaHomeFrame.*、RededaHeroMark.tsx 复制过来，
#    再在 ui-brand-official/src/client/index.ts 里补三行注册（palette / frame / hero mark）

# 4) 再吃 L3/L4：照着 §4 的锚点逐个贴；stub 冲突先保留上游，再叠加我们的改动

# 5) 自检（见 §6）
bash scripts/rededa-audit.sh

# 6) 构建 + 重启 + 截图对比
pnpm run build && /Users/radica/.dsh-redagent/stop.sh && /Users/radica/.dsh-redagent/start.sh
```

> 原则：**能用 L0 配置解决的绝不写代码；能用 token 解决的绝不改组件。**
> 例如「隐藏某个插件入口」优先考虑 profile 里 `disabled: true`，只有当「插件还要用、只是不想显示入口」时才动 L3。

---

## 6. 自检脚本

`scripts/rededa-audit.sh` 会逐项检查 §4 的锚点是否还在，输出 `PASS`/`MISSING`：

```bash
bash scripts/rededa-audit.sh
# 例：
# PASS  L1 palette            packages/client/ui-brand-official/src/client/rededa-palette.ts
# PASS  L1 overrideTokens     packages/client/ui-brand-official/src/client/index.ts
# MISSING L3 sidebar-hidden   packages/client/ui-sidebar/src/client/SidebarRoot.tsx  → 需重贴 HIDDEN_PANEL_IDS
```

它只做静态检查（grep + 文件存在），不验证运行时效果；运行时效果靠「构建通过 + 首页/侧栏/设置三张截图」。

---

## 7. 部署环境（仓库外，换机/重装时必须重建）

Windows 原生 HOME 使用 `%USERPROFILE%\.dsh-redagent\profiles\web\cordis.patch.yml`。恢复时在 `llm-pi-ai` 的 `rededa` 模型列表登记 `deepseek-v4.1-flash-1214`，将 `agent-default-model` 设为同一提供方和型号，保留原网关及凭据引用。重启 RedEDA 后在新会话核对模型；已有会话若单独选择过模型，需另行切换。以下为独立的 macOS 配置。

| 项 | 值 |
|---|---|
| DSH_HOME | `/Users/radica/.dsh-redagent` |
| Profile patch | `$DSH_HOME/profiles/web/cordis.patch.yml`（快照：[`docs/rededa/cordis.patch.yml`](docs/rededa/cordis.patch.yml)，**不含密钥**） |
| 密钥 | `$DSH_HOME/.credentials.yaml`（600，`REDEDA_DEFAULT_API_KEY` 指向内网网关） |
| 模型网关 | `http://192.168.1.137:22080/v1`，`api: openai-completions`，默认模型 `rededa-deepseek-flash-circuit` |
| 禁用插件（8） | `llm-deepseek`、`llm-deepseek-account`、`deepseek-account`、`deepseek-auth`、`ui-settings-account`、`web-search-deepseek`、`web-deepseek-api`、`ui-account-notifications` |
| 主题 | `ui-theme.preference: dark`；权限预设由 [RedPCB bundle patch](integrations/redpcb-host/cordis.patch.yml) 提供，默认为 `rededa-restricted`（受限模式），可选 `rededa-autonomous`（自主模式） |
| 端口 | 3081（3080 留给日常 npx 实例） |
| 启停 | `/Users/radica/.dsh-redagent/start.sh` / `stop.sh`（`start_new_session` 脱离父 shell） |
| 工具链 | Node `~/.local/node-v24.23.0`（仓库要求 ≥ 24.22.3）、pnpm 11.28.5 |

> 关掉发版 Web 搜索的副作用：`web_search` / `web_fetch` 两个工具随之不可用（它们只走 DeepSeek 官方通道）。要恢复就把 `web-search-deepseek` / `web-deepseek-api` / `deepseek-auth` 三个插件重新启用。

---

## 8. 已知限制与未做项

1. **几何层未做**（R8）：DSH 的 12/16/20px 大圆角、12/16/24px 宽松间距、0.5px 发丝线仍是原厂。
   相关散点：`gap` 约 720 处、`font-size` 约 579 处为字面量，无法靠 token 一次改完。
2. **桌面端仍叫 RedAgent Harness**（R9）：`apps/desktop/**` 的菜单/安装器/托盘未改；若要统一，重跑一次 `RedAgent Harness → RedEDA` 批量替换（范围含 `apps/desktop`）。
3. **公开 fork 无隐私**：fork 的可见性跟随上游，无法转私有；公司代码不要往这里推。
4. **认证 token 每次重启会变**：`start.sh` 会打印当次 URL，旧的链接失效。
5. **上游 API 是 pre-stable**：`overrideTokens`、slot 名、`settings.section` 行结构都可能变；这正是 §6 自检脚本存在的原因。

---

## 9. 变更时间线

| 阶段 | 内容 |
|---|---|
| fork 初版 | DeepSeek Harness → RedAgent Harness（208 文件，含桌面端） |
| 品牌层 | 调色板、首页背景、标题图标、产品名统一为 RedEDA |
| 导航收敛 | 侧栏隐藏 `plugins`/`schedules` 与 More；设置白名单 `general`/`models`；新会话收敛与自定义 API 设置 |
| 设计绑定 | 外置侧窗按 `.rpcb` 路径绑定会话；Host 插件核验设计并只向该会话暴露工具 |
| 最小闭环（2026-12-09） | 能力声明改用 `skills` 数组并覆盖闭环工具、新增 `skills/pcb-min-loop/SKILL.md`、主控规则增加闭环派发段、配置型调用免审批、bundle 默认预设改 `rededa-confirm`；新增 `tests/min-loop.test.mjs` |
| 业务目录与开发场景（2026-12-10） | 新增 `redpcb/catalog.json` 与动作依赖解析；最小闭环迁入 `bussiness/最小闭环实验` 并改为一次性测试工程的编辑链路冒烟；能力声明只保留原子技能；组合动作通过 `rededa_read_skill` 按需读取依赖；产品配置默认隐藏 development 场景 |
| 完全权限授权（2026-12-10） | 内置「完全权限」改为常驻授权：[approval.js](integrations/redpcb-host/approval.js) 的 `standingGrant` 对根会话直接放行开板与写入，委派子会话的 `never` 仍拒绝；`not_approved` 增加 `nextStep`；主控规则、README、`cordis.patch.yml` 注释同步；单测覆盖根会话放行与子会话拒绝 |
| 侧窗体验修复（2026-12-10） | 侧窗吸附编辑器框外、无空间时移屏幕外不覆盖（[window-core.ps1](scripts/rededa-companion/window-core.ps1) `Get-DockedPosition`）；保留用户调整的侧窗尺寸；取消抢焦点（删 `FocusCompanion`）修任务栏闪烁与中文输入法；设计就绪即创建侧窗不等聚焦；页面 `translate="no"` 抑制 Edge 翻译提示；当时的动作交接会等待 MCP 核验，该旧交接模块现已由持久工程子 Agent 流程取代 |
| 侧窗身份与启动修复（2026-12-10） | 窗口身份改按专属来宾进程 `CompanionWindow`（删零宽标题标记 `BoundWindow`），修直接开编辑器的独立会话对话后闪退；来宾窗口启动经 CDP 停屏幕外，修创建时桌面闪现黑色大窗 |
| HOME 冷启动修复（2026-12-11） | [launcher.js](integrations/redpcb-host/launcher.js) 在启动 RedPCB 前复用、等待或补启动 HOME；[launcher.ps1](integrations/redpcb-host/launcher.ps1)用最新 `HomeIpcResponder` 端口、监听 PID 与 `RedEDA.exe` 完整路径共同核验服务，避免把残留注册进程或旧端口当成 HOME 就绪；不干扰其他已打开软件。 |
| 合并铜皮静态填充前提（2026-12-14） | 实机最小闭环发现动态铺铜 `dynamic_solid` 被合并检查判 `not_mergeable`；[合并技能](rededa_bussiness_package/redpcb/skills/merge-copper/SKILL.md)与[建铜皮技能](rededa_bussiness_package/redpcb/skills/create-copper-rectangle/SKILL.md)写明待合并铜皮须用 `static_solid` / `static_crosshatch`，并补充动态填充导致 `not_mergeable` 的处置；升级后恢复这两份技能文本 |

---

## 10. 对上游文档门禁的本地调整

`pnpm run test:docs` 在上游基线里全绿；下面两处是 fork 为了容纳 RedAgent 文档而改的门禁配置。上游若重写这两个清单，先重贴这两条再判断门禁结果。

| 文件 | 调整 | 理由 |
|---|---|---|
| `scripts/doc-budgets.manifest.json` | `AGENTS.md` 上限 2120 → 2150 | 上游基线正好 2120 词顶格，fork 必须多一条「改 RedAgent 功能同步定制地图」的常驻规则（29 词）。升级后若上游预算变化，按新的上游值加上这条规则的字数重设。 |
| `scripts/translation-pairing.manifest.json` | 排除 `integrations/redpcb-host/README.md`、`project-notes/README.md`、`scripts/rededa-companion/README.md`、`rededa_bussiness_package/README.md`、`rededa_bussiness_package/redpcb/README.md` | 这五份是 fork 自己的中文运维/业务文档，不维护英文对照。上游重写 `excluded` 后补回这五条。 |

`REDEDA-CUSTOMIZATION.md` 自身不在双语范围内（根目录非 README 文档），但**不能写提交号**：`verify-repository-references` 拒绝能解析到本地提交的十六进制串，用阶段名或日期代替。

> 分支：`rededa-branding`；备份分支：`backup-rededa-v1`（品牌提交 rebase 前的版本）。

Runner 异常退出回归：升级后运行 `node --test --test-name-pattern="Runner crash recovery" integrations/redpcb-host/tests/capability.test.mjs`。核对[两个中断窗口](rededa_bussiness_package/专题/业务执行效率优化/10-最小Runner设计.md)重开存储后均不重发。保留单项检查点和整段意图两份记录；进度计数不能作为续行依据。

Runner 检查点关联：升级保留 `rededa_capability_runs` 的可选 runner 字段及 `rededa_runner_intents` 的 writes 归档。按 [Host 模拟续行回归](integrations/redpcb-host/README.md)核对原任务显式恢复时只旋转一次，位置漂移和未知写入不续行。保留 `recoverComponentMove` 和 Runtime 双记录比对；不开放实机写入。

PERF-012：升级后保留 [Host 内部工程师预检](integrations/redpcb-host/capabilities/index.js)，运行 `node --test integrations/redpcb-host/tests/capability.test.mjs` 核对无权限、断连、工具未声明和未决写入时拒绝，预览时编辑器调用为零。没有新增模型工具。

PERF-012 工程师工具：恢复 [预览工具及定义身份检查](integrations/redpcb-host/capabilities/index.js)，重启独立 Host，绑定自主工程师后要求仅预览，确认 `rededa_preview_component_plan` 返回 `executable: false`，主控不可见。回放 `pnpm run test:snapshot snapshots/session/headless.snapshot.ts -t rededa-project-agent`。

按 [Host 模拟说明](integrations/redpcb-host/README.md)恢复开发版双开关和[隔离内存板](integrations/redpcb-host/runner/simulation.js)。重启独立 Host，核对自主工程师在实例 ready、MCP 尚未重连时仍可模拟，受限模式撤下，重复模拟从同一初始状态开始；生产配置不启用 `runnerSimulation`。模拟入口不向编辑器派发工具，真实能力及预览仍要求当前绑定。

升级后的研发验收参照[真实模型模拟记录](rededa_bussiness_package/专题/业务执行效率优化/实验记录/工程师驱动Runner模拟.md)：检查无历史示范时的工具选择、缺失目标停写及实际调用次数。通过[研发交接页](rededa_bussiness_package/专题/业务执行效率优化/研发主线与当前进度.md)恢复开发上下文，不注入工程师提示。

工程师直问只在工程会话答复；主控委派由 Host 通过完成通知交付摘要。升级时恢复 packages/subagent/subagent 的 subagent/input-route 事件与 manager 通知处理，以及 integrations/redpcb-host 的 business-policy.js 和 prompt.js。按直问、委派、再次直问顺序检查主控收到的完成通知数为 0、1、0，委派详情留在工程师会话；另测中途求助。

按[去重实验记录](rededa_bussiness_package/专题/业务执行效率优化/实验记录/工程师驱动Runner模拟.md)区分工程师主动汇报、Host 完成通知和主控补充请求。升级时对照直问成功、直问缺失、委派、切回直问四轮，核对通知数 0、0、1、0 和委派摘要首行；派发前额外工具调用单独统计。

RedEDA 原生集成使用[独立生命周期和窗口探针](integrations/rededa-native/README.md)。升级后分别检查 Home 和 RedPCB 的产品插件目录，恢复可选插件并核对装配和销毁日志。仅在测试进程传入 `REDAGENT_PROBE_UI=1`，对照主窗口类型、Dock 参数和 CEF 父级。探针不替换 Copilot，也不启动 RedAgent 服务。

RedPCB 右侧静态面板需随插件恢复 [panel.py](integrations/rededa-native/r_red_agent_plugin/panel.py)。仅在测试编辑器进程传入 `REDAGENT_PANEL=1`，核对右侧显示、关闭、重开和退出清理；不传开关即关闭该功能。Home 不变。

RedPCB 原位入口试点需恢复 [replacement.py](integrations/rededa-native/r_red_agent_plugin/replacement.py) 和插件装配入口。按[原侧栏试点步骤](integrations/rededa-native/README.md)核对设计路径匹配、浏览器交接和原面板恢复。升级后容器不匹配时保留原界面，不要强行移除宿主控件。

原位内嵌模式另需按[WebView2 试点说明](integrations/rededa-native/README.md)发布并部署 [RedAgentView](integrations/rededa-native/webview/RedAgentView.csproj)，仅在测试编辑器设置 `REDAGENT_WEBVIEW=1`。分别核验登录页、工程会话和恢复操作，不把 HTTP 成功当作工程绑定成功。

HOME 方案 A 按[原生集成说明](integrations/rededa-native/README.md)恢复 [HOME 视图](integrations/rededa-native/r_red_agent_plugin/home.py)、[自有子进程](integrations/rededa-native/r_red_agent_plugin/owned_host.py)、主控模式 WebView2、可信仓库路径与 `home.enabled`。核验普通启动后 Host 和内嵌页均为 HOME 直接子进程、自动授权成功、侧栏导航保留、空闲退出后两者被回收。不要预启动外置 3081 服务。设置 `REDAGENT_HOME=0` 后重启可临时回退。

原生 Host 启动时设置 `REDAGENT_NATIVE_PCB=1`。恢复 [实例工具](integrations/redpcb-host/project-instance-tool.js)和[启动器](integrations/redpcb-host/launcher.js)后，核验只有受管的新建或打开操作才向新 PCB 进程传入已核对的执行会话地址。既有窗口不会被热切换；跨主控接管时应校验当前控制权和子会话，不以旧路由文件作为授权依据。

HOME 与 RedPCB 原生集成已于 2026-12-17 通过用户实机验收。升级后按[双窗口验收步骤](integrations/rededa-native/README.md)复验真实主控委派，不能只测启动器；关闭测试板后核对原控件恢复、工程师网页退出和 HOME 共享服务仍可用。

同步升级原生启动器、[侧栏链接校验](integrations/rededa-native/r_red_agent_plugin/replacement.py)和[客户端地址解析](packages/client/ui-workspace/src/client/rededa-design.ts)。原主控使用 `rededaParent`，隔离会话使用 `rededaController`；两类受管链接都必须拒绝缺失或父级不符的目标，不能新建空白会话。

最小闭环第 3 步恢复 [V3 Logic 输入隔离](integrations/redpcb-host/min-loop.js)、委派摘要字段 `netlistV3Sha256`、绑定层对会话及目录的校验和[导入技能](rededa_bussiness_package/redpcb/skills/import-netlist/SKILL.md)。升级后核对指定文件副本、目录参数、逻辑计数及放置数；拒绝错目录、文件名重复、错误格式或变更内容，失败不在原板重导。参见[专项体检](rededa_bussiness_package/专题/业务执行效率优化/实验记录/最小闭环稳定交付体检.md)。

升级后先离线运行[实机验收驱动](integrations/redpcb-host/smoke/README.md)的报告测试。实机入口只接受已授权固定样本并新建板；先核实预检、导入、放置，再对照导出和进程退出。不得将 `smoke_with_mock` 当作全部真实核验或 HOME 性能基线。

HOME 模型中断时按[实机体检记录](rededa_bussiness_package/专题/业务执行效率优化/实验记录/最小闭环稳定交付体检.md)区分最后一次成功回执与下一次模型失败；没有完整证据不判通过，不自动重发历史操作。

实机回归遇矩形创建错误时保留[只读失败诊断](integrations/redpcb-host/smoke/report.mjs)，核对状态、阶段、创建数和放置边界；诊断不改变停写判定。

恢复方案 E 时同步更新[工程快照技能](rededa_bussiness_package/redpcb/skills/project-snapshot/SKILL.md)、`brief` 和 `checkEvidence` 查询、工程师工具定义。用[证据反例](integrations/redpcb-host/tests/circuit-brief.test.mjs)验证分页、错网、伪造对端和过期编号。连接证据通过不表示功能或布局已验收。

升级时恢复快照 `reportEvidence`、[逐项核验](integrations/redpcb-host/capabilities/evidence-report.js)、[模型提交处理](integrations/redpcb-host/capabilities/evidence-submission.js)及技能说明，运行 `node --test integrations/redpcb-host/tests/circuit-brief.test.mjs integrations/redpcb-host/tests/evidence-submission.test.mjs`，核对混合结果、候选范围外关系和非法入参。[Flash 复测记录](rededa_bussiness_package/redpcb/bussiness/自动布局/13-答案证据约束复测.md)说明程序生成的最终报告和回放方式。普通工程师自由文本尚未接入该约束；模型功能判断、串联和归属仍须额外证据。

升级时同步恢复[锚点评价和局部模块](integrations/redpcb-host/capabilities/module-candidates.js)、角色索引和工程快照 `anchors`、`module` 两个只读操作。用[局部模块反例](integrations/redpcb-host/tests/module-candidates.test.mjs)和工程师无密钥回放核对纯供电锚点、公共网歧义、跨锚点证据及快照失效。

恢复[器件和网络角色查询](integrations/redpcb-host/capabilities/circuit-roles.js)时同步恢复工程快照的 `componentRoles`、`netRoles` 和工程师工具定义。验证[冲突和缺证反例](integrations/redpcb-host/tests/circuit-roles.test.mjs)，确认同网与同封装不自动产生功能归属，缓存失效不沿用分类。

升级时恢复[重复支路识别器](integrations/redpcb-host/capabilities/repeated-branches.js)、快照 `repeats` 入参和工程师快照。用[反例测试](integrations/redpcb-host/tests/repeated-branches.test.mjs)检查匿名重编号、跨接、共享端点和分页。只读候选不作为功能确认或移动许可。

恢复[电路连接图](integrations/redpcb-host/capabilities/circuit-graph.js)时同步恢复快照索引、工程快照 `branches` 与 `trace` 及工程师无密钥快照。用[图查询反例](integrations/redpcb-host/tests/circuit-graph.test.mjs)验证多脚去重、无名脚、公共网筛选和路径范围；同网事实不得作为自动分组或移动许可。

升级时核对 ecad-agent 的 `objects` 引脚摘要 `pinRefdes` 和 `idf_export` 只读 `design_board_loops_inspect_v1`；同时恢复快照 `outline`、`validate` 和[离线预览生成器](integrations/redpcb-host/smoke/snapshot-view.mjs)。按[批量对账与板框实测](rededa_bussiness_package/redpcb/bussiness/自动布局/05-批量读取与轮廓实测.md)复验归属、首尾轮廓、手动复核与旧工具兼容。不得覆盖本机已审批配置。

恢复[工程快照](rededa_bussiness_package/redpcb/skills/project-snapshot/SKILL.md)时，同步恢复产品目录、[快照方法](integrations/redpcb-host/capabilities/project-snapshot.js)、采集与索引、只读翻页和写入失效检查。升级后用隔离板验证续采、同编号查询零编辑器调用、旧编号失效及无密钥工程师回放。外部手动修改后须显式重采，不能以历史快照执行写入。

升级后恢复[布局概况](rededa_bussiness_package/redpcb/skills/layout-overview/SKILL.md)的产品目录、[Host 查询](integrations/redpcb-host/capabilities/layout-overview.js)及只读分页参数校验。用超过 100 个器件的隔离副本核对跨页去重、面别、单位和原点粗筛；无外接框时返回未检查。验证工程师无密钥快照，参考[实机记录](rededa_bussiness_package/redpcb/bussiness/自动布局/03-只读感知实机记录.md)复验引脚对账，不把研发全量扫描接入默认请求。

工程师模型可见的编辑器工具由默认只读清单、能力声明和显式配置决定，自主模式不再把编辑器全部工具 schema 带入请求；`design_board_loops_inspect_v1` 为默认只读工具。绑定的编辑器结果把 `-0` 归一为 `0`，避免无损 JSON 输出校验拒绝含负零的板框或坐标结果。快照可选轮廓读取被拒绝或工具不可用时其余清单继续采集、`boardLoops` 为 null，取消、绑定变化或不合规轮廓仍失败。升级时同步保留[绑定](integrations/redpcb-host/binding.js)、[适配器](integrations/redpcb-host/adapters/pcb.js)与[采集](integrations/redpcb-host/capabilities/snapshot-capture.js)，按绑定、快照采集和能力测试核对工具清单、轮廓降级与失败详情；实际模型上下文以会话记录核对。

升级后用[离线报告反例](integrations/redpcb-host/smoke/report.test.mjs)确认板框回执缺失、同层重复、边界不符、仅有 Gerber 参数文件和补导失败均返回 `incomplete`。

最小闭环优先使用[本机 CLI 预检](integrations/redpcb-host/capabilities/export-fpt-coordinates.js)及 Runtime 的 `localPreflight`，与[闭环步骤](rededa_bussiness_package/redpcb/bussiness/最小闭环实验/SKILL.md)和[实机入口](integrations/redpcb-host/smoke/README.md)同步恢复。核对双层板框固定选项、CLI 可用时无 PDF/坐标编辑器调用、保存后副本导出和文件证据；普通任务仍可选编辑器。

自动布局的[访谈手册](rededa_bussiness_package/redpcb/bussiness/自动布局/PCB自动布局访谈手册.md)与[题库及记录模板](rededa_bussiness_package/redpcb/bussiness/自动布局/PCB自动布局访谈题库与记录表.xlsx)仅供研发调研。手册用虚构样板 EX-01 逐题给出工程参考回答。升级时保留两份材料，对照模板核对手册的 150 个题号和逐题回答，保留演示卡答法与工程资料索引，不把示例当作实测结果或业务规则加载。实际访谈记录另存于获准位置，不回填到仓库模板。

自动布局的 [Flash 电路理解实验](rededa_bussiness_package/redpcb/bussiness/自动布局/12-Flash电路理解盲测.md)保留三题的证据和局限。升级时核对历史快照与答卷是否仍可读取，并按报告区分离线模型实验和完整工程师流程；不得把模型建议当作自动摆件授权。

## 五步自动布局实验

升级保留[五步场景](rededa_bussiness_package/redpcb/bussiness/自动布局实验/SKILL.md)、验收模板和开发目录中的 `pcb-auto-layout`、`plan-component-layout`、`review-component-layout`。运行 `node --test integrations/redpcb-host/tests/skill-catalog.test.mjs`，确认仅开发目录可读，原 17 步场景仍独立。目录注册不等于 HOME 派发或批量写板授权。

## 只读布局分组

恢复 [V5.6 选择性移植与测试点交换](integrations/redpcb-host/experiments/placement-v56.mjs)、[离线复核](integrations/redpcb-host/experiments/placement-v56-review.mjs)和[对照图](integrations/redpcb-host/experiments/placement-v56-views.mjs)后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)核对两套原位置集合、逐网和多尺度结果。未确认治具映射前不采用交换坐标写板。

恢复 [V5.5 全局试算](integrations/redpcb-host/experiments/placement-v55.mjs)、[复核](integrations/redpcb-host/experiments/placement-v55-review.mjs)和[对照图](integrations/redpcb-host/experiments/placement-v55-views.mjs)后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)核对原测试位置集合、逐网退步及保留坐标，不把全局试验结果当作写板许可。

恢复 [V5.4 弹性调整](integrations/redpcb-host/experiments/placement-v54.mjs)、[离线复核](integrations/redpcb-host/experiments/placement-v54-review.mjs)、[图表](integrations/redpcb-host/experiments/placement-v54-views.mjs)和 V5.3 评分后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)核对三组方案和逐步重放。未确认治具要求前，测试点位移仅作假设。

恢复 [V5.2–5.3 通道区域搜索](integrations/redpcb-host/experiments/placement-v53.mjs)、[复核](integrations/redpcb-host/experiments/placement-v53-review.mjs)和[诊断图](integrations/redpcb-host/experiments/placement-v53-views.mjs)后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)核对双通道相对位置和冻结器件，不将未通过验收的坐标作为新基准。

恢复 [V5 模块分析](integrations/redpcb-host/experiments/placement-v5.mjs)、[离线复核](integrations/redpcb-host/experiments/placement-v5-review.mjs)及[图表](integrations/redpcb-host/experiments/placement-v5-views.mjs)后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)核对 13 个锚点及核心、扩展两套矩阵，保留冲突和共享证据，不自动移动器件。

恢复 [V4.5 分面对照](integrations/redpcb-host/experiments/placement-v45.mjs)、[复核](integrations/redpcb-host/experiments/placement-v45-review.mjs)、[图表](integrations/redpcb-host/experiments/placement-v45-views.mjs)及成对投影、IPC 大网络统计后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)复核六组结果。不得将离线投影假设作为实际翻面或写板许可。

恢复 [V4.3 / V4.4 分面试算](integrations/redpcb-host/experiments/placement-v44.mjs)、[离线评审](integrations/redpcb-host/experiments/placement-v44-review.mjs)、[图表](integrations/redpcb-host/experiments/placement-v44-views.mjs)及 V4 热点统计后，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)从 V4.1 比较顶面和单件翻面方案。核验冻结位号、跨面树边与相同搜索范围，不将试验授权用于写板。

恢复 [V4.2 分面分析](integrations/redpcb-host/experiments/placement-v42.mjs)、[离线复核](integrations/redpcb-host/experiments/placement-v42-review.mjs)、几何求解器和 V3 代理后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement*.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)核对人工板顶面 109 件、底面 93 件及 V4.1 单面兼容性。人工板放置面不授予自动翻面权限。

恢复 [V4.1 双件搜索](integrations/redpcb-host/experiments/placement-v41.mjs)、[离线评审](integrations/redpcb-host/experiments/placement-v41-review.mjs)及 V4 评分函数，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement-v41.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)复核 V4 起点、冻结名单及交叉增减；不写板。

恢复 [V4 局部求解](integrations/redpcb-host/experiments/placement-v4.mjs)、[离线复核](integrations/redpcb-host/experiments/placement-v4-review.mjs)和[对照图](integrations/redpcb-host/experiments/placement-v4-views.mjs)后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement-v4.test.mjs`，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)复核 V3 基准、热点及冻结器件。结果仅供离线评审，不作为布线或写板授权。

恢复 [P3 需求热力图](integrations/redpcb-host/experiments/placement-p3.mjs)和 V3 评审脚本后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement-p3.test.mjs ../integrations/redpcb-host/tests/placement-v3.test.mjs`。按 [Host 说明](integrations/redpcb-host/README.md#单点能力)复核人工板、V2、V3 交叉数 63、270、250，勿把需求密度当作布线容量。

恢复 [V3 离线求解器](integrations/redpcb-host/experiments/placement-v3.mjs)及[评审脚本](integrations/redpcb-host/experiments/placement-v3-review.mjs)后，在 `.tmp` 运行 `node --test ../integrations/redpcb-host/tests/placement-v3.test.mjs`，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)用同源副本复核两轮受限搜索。仅比较布局代理，不连接编辑器、不布线、不写板。

人工板引脚级对照使用 [P0–P2 诊断器](integrations/redpcb-host/experiments/routing-diagnostics.mjs)和人工 IPC-356/坐标，逐脚对齐后比较代理飞线，不接受仅由器件包围盒估算的引脚位置。用 [layout-compare](integrations/redpcb-host/experiments/layout-compare.mjs) 生成相同几何比例的并排图和交叉热点。测试 `node --test integrations/redpcb-host/tests/placement-v2.test.mjs` 与布局回归套件，并检查报告与图。代理交叉数不是 DRC 结果；输入版本或脚号映射不一致时不得生成评分。

恢复 [V2 分区求解](integrations/redpcb-host/experiments/placement-v2.mjs)和[占位预览](integrations/redpcb-host/experiments/placement-preview.mjs)后，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)用 `preview-v2` 比较多种尺寸。运行 `node --test integrations/redpcb-host/tests/placement-v2.test.mjs`，检查 270° 非对称包围盒、重复通道、同网焊盘及障碍保护。目标框和排除铜区只用于离线评审，不作为实际写入回执。

另有[独立副本布局试验](integrations/redpcb-host/experiments/placement-trial.mjs)，不改变 HOME 只读权限。升级保留求解器和验证脚本，运行 `node --test integrations/redpcb-host/tests/placement-solver.test.mjs`，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)在授权副本复核添加和移动模式以及独立坐标读回。安装孔和接口须另行确认，几何检查不能替代 DRC。

升级后保留 [布局分组](integrations/redpcb-host/capabilities/layout-groups.js)、快照查询入口与 [人工布局对照工具](integrations/redpcb-host/experiments/layout-review.mjs)。重启 HOME 后在工程快照上查询 `layoutGroups`，核对每个位号只出现一次、U3/U4 同族、共享电容不独占、冲突器件待确认、`executable` 为 false。运行 `node --test integrations/redpcb-host/tests/layout-groups.test.mjs`。没有原理图支持时不标强关联；不得以候选等级直接生成搬移指令。

## 原理图与 PCB 快照对齐

升级后保留[原理图对齐](integrations/redpcb-host/capabilities/schematic-alignment.js)和[数据源绑定](integrations/redpcb-host/capabilities/schematic-source.js)，按 [Host 说明](integrations/redpcb-host/README.md#单点能力)恢复 `schematicSources` 中的工程、坐标表与网表目录，重启后重新采集。检查 `component` 返回 U6 逻辑引脚、C13 与 C22 的同页近邻；未配置工程不得带入其他板的参数。原理图位置不作为实际布局约束。

运行 `node --test integrations/redpcb-host/tests/schematic-alignment.test.mjs`。用电源板的 Capture 导出、日志和历史 PCB 快照复核：封装名仅大小写不同不报冲突，库名与设计值分列，J4 仅在坐标表出现时待确认，J3.15、J3.16 的 ORCAP-36038 标记为电气设计冲突并保留导出网络 `GND_EARTH1`。未提供日志时不得推定无警告。

## HOME 电路理解的答案证据约束

升级时保留 `subagent/prepare-owner-prompt` 与 RedPCB 的 `registerProjectPromptRecovery`，重建 Host 并重启 HOME。不先打开旧主控，直接在原工程侧栏发送普通问候，核对消息只出现一次且回复留在侧栏。已归档的工程不自动恢复。原只读任务的写入限制仍有效，主控委派的报告仍由 Host 核验。

原生独占部署在 HOME 和 RedECAD 的 `r_red_agent_plugin` 中启用 `exclusive.enabled`，同步 `exclusive.py`、入口及 HOME/PCB 面板模块，两端复制同一份 WebView 发布产物。保留原 AI 插件容器依赖，接管后销毁原页面，不卸载后台服务。失败保留 RedAgent 状态提示。手动打开已有 PCB 时按文件路径读取既有受管路由，无路由则使用独立入口，不能视为受管任务已创建。升级后运行原生离线测试并分别核对 HOME 页面、PCB 页面与真实 MCP 身份。回退时关闭原生程序，移除独占标记并重启，或恢复两端备份。

主控使用 `rededa_project(action=circuit-evidence)` 将已有工程交给受管工程师进行只读分析。工程师提交 `rededa_submit_circuit_report` 后，Host 通过原能力运行时核验关键连接并生成最终文本。正文中的工程含义均标为未核验推断，空报告不能作为电路理解成功。该任务禁止改板和本地写入，恢复后工程归属未核验时仍保留只读和正文过滤限制。普通 create/open 任务保持原有行为。

报告输出后不再调用模型改写。查询过程的模型正文过滤，包括省略文本块起始标记的流，推理、工具、错误和真实 Token 用量保留。报告有效期限定于本轮、本次输入、任务和编辑器绑定，记录历史采集时间；自动运行上下文更新不使已提交报告失效。未提交有效报告时显示未验收提示。

升级恢复时保留 HOME profile 中 redpcb-host 及其模型路由，确认 bundle 打包清单包含 `circuit-evidence.js`，运行 build:artifacts、build:check 后重启原生 Host。执行 circuit-evidence.test.mjs 并在 HOME 对已有工程做一次只读电路分析，确认报告由 Host 生成、拒绝项不升级为已核事实、功能与布局仍标为未核验。持久化 assignment.scenario 新增 circuit-evidence，旧记录无需迁移，旧版本不支持读取该新任务值。
