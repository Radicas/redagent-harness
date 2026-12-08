# RedEDA 定制记录与升级路径

> 仓库：`Radicas/redagent-harness`（`deepseek-ai/deepseek-harness` 的 fork）
> 基线：上游 `841f76d3c5`（dsh `0.2.3-alpha.3`）+ fork 自有提交 `e35b2b78`（RedAgent 改名）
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
| R9 | 桌面端命名是否统一为 RedEDA | ⬜ 待定 | fork 提交 `e35b2b78` 仍是 RedAgent Harness |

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

### Windows 外置 PCB 聊天框

[侧窗原型](scripts/rededa-companion/README.md)按 `red_pcb` 窗口标题中的完整 `.rpcb` 路径绑定设计会话。从其他应用或设计切入工程时，跟随器显示对应侧窗并将其激活一次；之后点击同一设计的画布不会再次抢焦点。设计窗口最小化或切到其他应用时收起。侧窗不更改编辑器布局，空间不足时会盖住画布边缘。普通 Web 主对话不使用此绑定。

升级后，用同一目录下两个不同的 PCB 文件验证：分别打开侧窗、切回原设计、移动窗口，再将两个编辑器都最小化，分别先还原其中一个。确认对应侧窗可见且成为前台、另一侧窗仍隐藏；活动侧窗在编辑器之上显示，不依赖键盘焦点；Windows 还原期间暂拒焦点时，跟随器仅在该编辑器仍是前台时有限重试。最后从同一路径重开，核对会话复用。若不能恢复，分别核对 Windows 标题识别、浏览器登录和 `ui-workspace` 的设计会话导航；不要将登录链接、Cookie 或侧窗浏览器配置目录提交到仓库。

### PCB 工程身份查询（可选 Host 插件）

[RedPCB Host 插件](integrations/redpcb-host/README.md)只向 PCB 工程会话提供无参工具 `pcb_current_design()`，普通主对话不提供。宿主按调用会话的 ID 找到唯一窗口，从所属进程的 IPv4 回环监听端口发现 MCP，通过 `ecad_design_inspect_v1` 核对设计名。查询结果只证明查询时刻的身份；不开放修改、保存，也不代表整个 Agent 的其他工具都被隔离。前端与插件共用 [v1 身份算法](integrations/redpcb-host/identity.mjs)，原有工程会话无需迁移。

换机或升级时只在 RedAgent 的 Web profile 安装、启用此本地 bundle，不要挂到普通 DSH 实例或全局 MCP 列表。升级后从两个真实工程侧窗分别询问「我绑定的是哪个设计？」，检查工具结果中的路径，而不是只看模型文字；窗口、进程或端口有歧义时应返回不可验证，不应选择其他设计。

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

| 项 | 值 |
|---|---|
| DSH_HOME | `/Users/radica/.dsh-redagent` |
| Profile patch | `$DSH_HOME/profiles/web/cordis.patch.yml`（快照：[`docs/rededa/cordis.patch.yml`](docs/rededa/cordis.patch.yml)，**不含密钥**） |
| 密钥 | `$DSH_HOME/.credentials.yaml`（600，`REDEDA_DEFAULT_API_KEY` 指向内网网关） |
| 模型网关 | `http://192.168.1.137:22080/v1`，`api: openai-completions`，默认模型 `rededa-deepseek-flash-circuit` |
| 禁用插件（8） | `llm-deepseek`、`llm-deepseek-account`、`deepseek-account`、`deepseek-auth`、`ui-settings-account`、`web-search-deepseek`、`web-deepseek-api`、`ui-account-notifications` |
| 主题 | `ui-theme.preference: dark`；权限预设 `danger-full-access` |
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

| 提交 | 内容 |
|---|---|
| `e35b2b78` | fork 自带：DeepSeek Harness → RedAgent Harness（208 文件，含桌面端） |
| `68481d97` | RedEDA 品牌层：调色板、首页背景、标题图标、产品名统一为 RedEDA |
| 本次未提交前的工作树改动 | 侧栏隐藏 `plugins`/`schedules` + More；设置白名单 `general`/`models` |

> 分支：`rededa-branding`；备份分支：`backup-rededa-v1`（品牌提交 rebase 前的版本）。
