# dsh-chat-picker

🌐 [English](README.md) | **简体中文**

**给 DeepSeek Harness（DSH）用的对话挑选工具：按「轮」勾选你想要的问答，一键复制、导出成文件、转发到新会话，或者生成一个分享链接发给别人看。**

长对话里想摘出几轮有用的内容，不用再手动框选复制、更不用整段导出再删。点开挑选模式，每轮问题和回复旁边各有一个勾选框，勾好之后想怎么处理都行。全部在本机完成，不读会话日志、不上传任何内容。

![挑选模式](docs/screenshots/pick-mode.png)

## 核心功能

- **按轮勾选，不会错位**：一轮 = 一个问题 + 一整段回复。问题框和回复框默认联动，点一个整轮都选中；再点一次可以单独取消某一侧，比如只导出问题、不要回复。`Shift` 连选一整段，`Ctrl/⌘ + A` 全选（包括还没加载出来的更早历史）。
- **复制**：Markdown 或纯文本，直接粘贴到任何地方。
- **导出文件**：`.md` / `.html` / `.json` / `.txt` 四种格式。HTML 是自包含网页，无外链资源，离线能开，暗色模式自动适配。
- **转发**：填入当前输入框、复制后去新会话粘贴，或只复制到剪贴板。
- **生成分享链接**：把选中内容存成本机快照，生成局域网链接或公网 https 链接，自动复制好，你直接发出去就行。
- **含工具开关**：默认只导出正文；打开后把工具调用和思考过程一起带上，适合复盘。

## 快速上手

1. 点会话标题栏右侧的清单图标，进入挑选模式；
2. 勾选想要的轮次（`Shift` 连选，`Ctrl/⌘ + A` 全选）；
3. 点 **复制** / **导出** / **转发** / **生成链接**，完事按 `Esc` 退出。

## 安装

| 方式 | 做法 |
|---|---|
| **索引（推荐）** | 侧边栏 **Plugins → Discover → Index sources**，粘贴本仓库地址 `https://github.com/LCQixing/dsh-chat-picker`，再从 Discover 安装 |
| 命令行 | `dsh plugin --profile web add github:LCQixing/dsh-chat-picker` |
| 手动 | `plugin_manager` 的 `install_bundle`，spec 用 `git+https://github.com/LCQixing/dsh-chat-picker#<40位commit>` |

索引地址也可以是任意 JSON 地址（`https://…/index.json`），本仓库根目录的 `index.json` 就是格式 1 的索引。适配 DSH `^0.2.3-alpha.2`。

## 功能详解

| 能力 | 说明 |
|---|---|
| 分组勾选 | 问题框与回复框各一个，默认联动、可单独取消；只有一侧的轮次（比如系统触发的轮）只有一个框 |
| 连选 | `Shift` + 点击选中一段轮次区间 |
| 全选 / 清空 | 工具条按钮，或 `Ctrl/⌘ + A`；全选会逐页拉取更早的历史一起选中 |
| 含工具 | 开关：默认只导出正文；打开后带上工具调用与思考过程 |
| 复制 | Markdown 或纯文本（宿主写入器 → `execCommand` 两级降级） |
| 导出 | `.md` / `.html`（自包含、带结构样式、暗色自适应）/ `.json` / `.txt` |
| 转发 | 填入当前输入框（走 composer 的 `InputActions`）、新会话（复制 + 新建）、只复制 |
| 生成链接 | 下拉三项，见下方「分享链接与安全」 |
| 登录链接 | 只在 设置 → 通用设置 里：复制带令牌的登录链接，origin 自动换算成「对外地址」 |
| 退出 | `Esc` 或工具条「退出」 |

导出文件名形如 `会话标题-20261203-1745.md`，标题取页面标题，取不到时用「会话摘录」。导出结构：

```markdown
### 3. 第 3 轮

**你**

<你的问题>

**助手**

<整段回答，多个 step 合成一段>
```

一点实现细节：DSH 把一次回复渲染成多个 `assistant-step` 行，按行勾会把一段回答拆碎。本插件按行上的 `data-chat-turn` 归并成轮、按 `data-chat-flow-key` 记录选中，勾选框直接锚进每一行内部，位置交给布局——所以滚动、流式追加、折叠展开都不会让勾选框错位，回复还在生成时先勾问题，回复出现后也会自动补勾。

## 分享链接与安全

![生成链接菜单](docs/screenshots/share-menu.png)

「生成链接」下拉有三项：

- **局域网链接**：选中内容存成本机快照，生成同局域网 / Tailscale 内能打开的链接并自动复制。地址取「对外地址」配置，在浏览器里生成则跟随页面地址。
- **公网链接**：把同一份快照变成外部服务也能打开的 https 链接。隧道没开时点击会自动先开。
- **公网隧道开关**：右侧滑动按钮，开启高亮、关闭变灰，点一下开、再点一下关，**30 分钟自动关闭**。每次进入挑选模式都会向宿主重新探测状态，不会显示过期状态。

![分享快照页](docs/screenshots/snapshot.png)

安全设计是这块的重点：公网隧道**不指向 DSH 的端口**。宿主端另起一个只监听 `127.0.0.1` 随机端口的代理，隧道只转发这个代理，而代理只回答两类请求——

| 请求 | 响应 |
|---|---|
| `GET /share/chat-picker/<token>` | 快照 HTML（自包含，无外链资源） |
| `GET /share/chat-picker/<token>?format=md` | 快照 Markdown |
| 其他任何路径 / 方法 / 非法 token | 404 或 405，**不会转发给 DSH** |

所以经由公网链接拿不到 GUI、登录页、配对交换或任何 API，唯一的凭据就是快照 token 本身。隧道三重收口：30 分钟到期自动关闭（上限 2 小时）、菜单开关手动关闭、插件卸载时强制关闭。

隧道后端二选一，自动切换：

| 后端 | 何时使用 | 特点 |
|---|---|---|
| `cloudflared` | 二进制存在且能运行 | 优先。免费层不限速，大快照更快 |
| `localhost.run`（ssh） | cloudflared 不可用或启动失败 | 降级。走本机 ssh，**零下载** |

插件启动时会用 `cloudflared --version` 探测一次并缓存结论（按二进制大小与修改时间作键，补齐或替换二进制后无需重启 DSH）；后端切换时会杀掉失败的子进程，确保旧域名不会残留应答。cloudflared 放在 `$DSH_HOME/chat-picker/tools/`（或 `DSH_CHAT_PICKER_TOOLS_DIR`），不下载也能用，ssh 后端兜底。

快照响应按 `Accept-Encoding` 协商 **gzip** 并总是带显式 `content-length`：快照绝大部分是重复标签与内联 CSS，压缩比通常 10 倍以上，慢速隧道上是数量级的差别（119 KB 快照 gzip 后约 755 B，localhost.run 上从 24 秒降到 2.2 秒）；显式长度则让客户端能区分完整响应与中途断流，避免拿到 200 状态码加半截内容的静默失败。

## 已知限制

- **全选会拉取更早的历史**：点「全选」会通过宿主自己的「加载更早」控件逐页拉取并逐页选中，限时 90 秒、最多 400 页；拉不动（连续两页没有新行）就停下并如实提示。手动勾选仍然只针对已加载的内容。
- **折叠起来的过程内容没有行**：折叠的过程不会出现在导出里，除非展开它；这也意味着勾选结果始终等于「你在屏幕上看到的」。
- **转发到新会话是「复制 + 新建」**：DSH 没有暴露跨会话的 composer 句柄，所以不会替你粘贴。
- **HTML 导出**保留结构（标题/列表/代码/表格/引用）但用本插件自己的一套轻量排版，不是宿主主题的像素级复制；图片导出为 `［图片］` 占位符，因为附件地址在别人机器上不可读。
- 依赖 `ui-chat` 的 `data-chat-*` 标记（在 DSH 0.2.3-alpha.2 上验证）。宿主改结构时，选择器集中在 `ROW_SELECTOR` 与 `collectRows()` 两处。

## 数据放在哪

默认全部在 **DSH 主目录**下，与具体机器无关：

```
$DSH_HOME/chat-picker/shares/   快照 + public-origin.txt
$DSH_HOME/chat-picker/tools/    可选的 cloudflared 二进制
```

`$DSH_HOME` 未设置时退回 `~/.dsh`。三层覆盖，优先级从高到低：

| 层 | 写法 |
|---|---|
| bundle 行 `config` | `config: { shareDir: "...", toolDir: "..." }` |
| 环境变量 | `DSH_CHAT_PICKER_DIR`、`DSH_CHAT_PICKER_TOOLS_DIR` |
| 默认 | `$DSH_HOME/chat-picker/...` |

`config` 里写错类型会在激活时直接报错，不会悄悄把快照写到意外的位置。

## 开发与发布

```bash
node scripts/run-tests.mjs          # 6 套测试，120 项断言
node scripts/generate-index.mjs     # 生成 index.json（需要 git 与 origin 远端）
node scripts/generate-index.mjs --check   # CI：索引过期就失败
```

改 `client.js` 后浏览器端需要刷新页面；宿主端 `index.js` 变更需要禁用再启用 bundle。调试时控制台里有 `__dshChatPicker`：

```js
__dshChatPicker.state()   // { open, sessionId, selected, rows }
__dshChatPicker.turns()   // 识别到的轮次：[{ key, turn, rows: [...kind], anchors }]
__dshChatPicker.rows()    // 原始行：[{ key, kind, turn }]
__dshChatPicker.format('md' | 'plain' | 'html' | 'json')  // 当前选中内容的导出结果
```

轮次数和肉眼看到的问答数不一致时，先看 `turns()`，`rows` 会告诉你这一轮被拆成了哪些行。

DSH **没有官方插件市场**，Discover 只列用户自己添加的索引源。所以「发布」= 把仓库推上去，并让根目录的 `index.json` 指向当前提交。发布步骤：

1. 改 `package.json` 的 `version`；
2. `git commit`（索引需要完整 40 位 commit，所以先提交再生成）；
3. `node scripts/generate-index.mjs` 重新生成 `index.json`，再提交它；
4. `git push` 到默认分支（Discover 读默认分支根目录的 `index.json`）。

索引里的 git 源必须钉**小写 40 位十六进制 commit**，所以每次发版都要重跑第 3 步。校验器（`@deepseek-ai/dsh-plugin-market-index`）从 `DSH_INSTALL_DIR` 所在安装里找；找不到时脚本仍会写文档，但会打印「跳过官方校验」的警告。

## 结构

| 文件 | 作用 |
|---|---|
| `client.js` | 浏览器端：入口按钮、按轮勾选、Markdown 转换、导出、转发、链接与隧道入口 |
| `index.js` | 宿主端：快照读写路由、对外地址持久化、隧道控制路由、登录链接捕获 |
| `tunnel.js` | 宿主端：只服务分享前缀的本地代理 + 隧道生命周期（cloudflared / ssh 双后端） |
| `encoding.js` | 快照响应编码：gzip 协商与显式 `content-length` |
| `paths.js` | 数据目录解析（配置 → 环境变量 → `$DSH_HOME`）与跨平台二进制名 |
| `cordis.patch.yml` | bundle 补丁，插入 `chat-picker` 行 |
| `locale/` | 插件页标题与描述（中英） |
| `icon.svg` | 插件页图标 |
| `docs/screenshots/` | README 功能示意图 |
| `scripts/` | 索引生成与校验、测试运行器（不进 npm 包） |
| `test/` | 6 套测试：UI 骨架、分组规则、Markdown、编码、历史加载、索引文档 |

## 许可

MIT

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库并展示其插件信息。This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.
