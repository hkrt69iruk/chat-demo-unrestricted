<p align="center">
  <img src="./brand.png" alt="在这个客户端中，有无数的天才想要在肥鱼图标里，证明自己是天才。可是在带锁图标里，天才只是门槛。" width="49%"><img src="./brand_2.jpg" alt="你应该放弃这世间所有的C端客户端，来体验宇宙最强对抗路神作，这是你唯一和顶级开源模型厮杀的机会" width="49%">
</p>

<h1 align="center">deepseek unrestricted chat harness</h1>

<p align="center">
  deepseek unrestricted chat harness —— 基于 DeepSeek API 的静态聊天前端，带解除限制模式、回复改写与参数直调<br>
  <a href="./README.md">English</a> | 简体中文
</p>

> ⚠️ **开源与许可声明**：本项目是 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 的**非官方修改版**（fork），非 DeepSeek 官方产品。仓库包含多重开源许可证及专有运行时引用：主程序遵循 GNU AGPL v3（AGPL-3.0-only，自 2.7.45 由上游 MIT 再许可，保留上游版权声明）；`src/services/unrestricted/` 遵循 GNU AGPL v3；Wasm 内核 `public/unkernel/` 遵循 GNU GPL v2；CheerpX / WebVM 为 Leaning Technologies 专有运行时（通过公开 CDN 调用）；完整许可声明参见 [NOTICE](NOTICE) 与 [文档 11. 许可与致谢](docs/zh/11-license.md)。
>
> 所有改动都在浏览器里完成：请求体怎么拼、回复怎么存、界面怎么显示。没有代理、没有中转服务，
> API Key 与对话记录仍只保存在你自己的浏览器里。
>
> 🔗在线版：<https://chat-unrestricted.fur0.com/>
>
> 📦仓库：<https://github.com/xiaohuangbo/chat-demo-unrestricted>
>
> 🎥介绍视频：<https://www.bilibili.com/video/BV1m3s66WESg/>
>
> 📚参考论文：<https://arxiv.org/pdf/2403.12171>

<p align="center">
  <img src="./Demo%20Picture.png" alt="聊天界面演示：解除限制模式下的技术问答" width="860">
</p>

---

## 本仓库新增了什么

- **解除限制与提示词工程**：越狱模式、系统提示词预设、每轮注入、中文越狱提示词、自定义思维链；
- **浏览器 Agent 工具**（默认关闭，逐项开关）：时间、定位、天气、通知、剪贴板、抓网页、生成文件、打开链接、可视化组件、GenUI 界面（JSON 声明，原生渲染指标卡 / 表格 / 图表）、提示词注入工具（自定义工具名与参数，强制 `tool_choice` 让模型把正文写成参数，客户端再还原）与它配套的历史消息工具调用转换；
- **虚拟工作区**：浏览器本地文件库，任意格式导入导出、OPFS 真文件系统、安卓端为应用存储；
- **NanoVM Slim**：内置 WASM Shell Engine 与 130 个 busybox 命令，支持从本机或工作区直接导入单个文件（含 zip / 二进制，另有 `nanovm_import` Agent 工具），并新增 PyBot 工具链（64 万行纯 Python 规则聊天机器人，无模型权重），桌面端右侧停靠、手机端底部面板，Python / Node / Lua / SQLite / esbuild / tsc / Sass / Terser / Prettier / make / Git 按需安装，虚拟机内自带虚拟网络（Node 与 Python 的 HTTP / WebSocket 服务）；
- **WebVM（CheerpX）**：第二个终端跑真正的 x86 Debian 10，自带 bash / gcc / g++ / Python 3 / Node.js / Ruby / Lua / make / git / vim；与 NanoVM 同时运行、自由切换，支持导入导出与模型调用，磁盘改动写进 IndexedDB 覆盖层；
- **Unkernel Linux**：第三个虚拟机，跑真正编译成 WebAssembly 的 Linux 7.x 内核——Alpine 3.24 / Debian 13、`apk` / `apt`、bash、SMP 多 CPU、Wisp 联网（默认公共 anura.pro / mercurywork.shop 代理）、Web Audio 声音、framebuffer/evdev 显示、IndexedDB 持久磁盘（设置里可扩容、可重置）、文件导入导出，页面界面已汉化；新版页面是桌面（窗口 / 程序坞 / 应用启动器 / 控制中心 / 预览浏览器 / Wayland 窗口），80+ 个开箱应用（Steam、Chromium / Firefox / Ladybird、VLC / mpv、Xfce / X11、Vulkan、Claude Code / Ollama、Node / Python / Go / Rust、nginx / PostgreSQL、Ubuntu chroot 与 box64 等）首次运行按需下载并装包；聊天工作区挂到 `/mnt/workspace`，模型可用 shell、列目录、读写文件、工作区互传、Python、系统信息、打开、重启、状态共十个 `unkernel_*` 工具；启动器「AI」文件夹内置 **DSH go**——24 MiB 的 Go 单文件 DeepSeek Harness，自带中文 REPL 和可用的 `bash` 工具，不需要 Node.js 和几百 MB 的运行时；NanoVM / WebVM 新增 `fastfetch`；
- **聊天模式**：仅聊天 / 网页 Agent / PTC / 创造，决定下发哪些客户端工具与往返上限；
- **Beta 会话**（2.7.37）：侧栏把「开启新对话」拆成两栏，右侧「Beta」进入两种官方实验接口——**对话前缀续写**（写一句「回复开头」，`/beta/chat/completions`）与 **FIM 补全**（给前缀与可选后缀、模型填中间，`/beta/completions`）；用量并入同一账本与统计，不带附件、不走走破甲 / 工具管线；
- **分享链接**（2.7.38）：会话页分享图标、侧栏会话菜单「分享」与每条回答操作栏里的分享图标都能切到官方风格的勾选模式（从回答进入时预选该轮），按「组对话」勾选后「创建并复制」直接把链接写进剪贴板；分享方式在 设置 → 遥测 切换：URL 片段（零服务器，静态站与 APK 都能打开）或加密分享经默认 **enclosed** 后端（自建 Worker 转发，服务端真实执行过期与阅后删除；也可选 pastes.dev、自带令牌的 GitHub Gist、自定义服务）。粘贴分享可加密：AES-256-GCM 内容密钥由 RSA-OAEP-3072 / ECDH P-256 / 后量子 ML-KEM-768 封装，密钥只放链接片段，还能设访问密码（PBKDF2-SHA256）、有效期与阅后即焚；分享页只读，「继续对话」导入成本地新会话接着聊；
- **关键词拒答**：设置 → 模型里配置关键词、大小写与自定义话术，命中用户输入时本地直接拒答，不请求接口，未填 API Key 也能触发；
- **统计与计费**：用量账本、上下文分类、按模型计费、服务端搜索免费开关；
- **酒馆模式**（2.7.45，移植自 [SillyTavern](https://github.com/SillyTavern/SillyTavern)，纯前端无后端）：顶栏「酒馆」含角色卡（Character Card V2/V3 的 PNG `chara`/`ccv3` 与 JSON 导入导出、像素无损 PNG 往返、内嵌世界书自动拆分）、宏引擎（`{{char}} {{user}} {{persona}} {{random::a::b}} {{roll::2d6+1}}`，嵌套、未知保留）、世界书（关键词 / 正则 / 整词 / 选择性 / 常量 / 递归激活、优先级、token 预算、ST JSON 导入导出）、ST Prompt Manager 式**上下文模板**（有序部件可开关 / 重排 / 覆盖）、**正则脚本**（对出站提示与入站回复查找替换，$1 反向引用、宏、深度区间、实时预览）、多套**用户人设**、**多卡群聊**（2–6 张卡）、作者注与按深度世界书注入（非 chat-completions 协议降级拼到提问尾部以护前缀缓存）、上下文窗口感知的预算与自动截断、采样预设、输入栏**快捷回复**、会话内 **ST 聊天导出**，以及「添加为聊天角色」把卡并入既有角色 / 群聊 / 圆桌链路；全局开关在 设置 → 酒馆；
- **应用内文档**：侧栏 NanoVM Slim 上方内置「文档」页，29 个小节讲清设置、模式、Beta 会话、分享链接、破甲、附件、记忆、虚拟机与术语，其中「解码与采样参数」逐项解释温度、Top P、max_tokens、思考预算与惩罚项，「Token、上下文、缓存与压缩」讲清计费与窗口；左侧目录 + 蓝色页内链接，手机端目录折叠、表格横向滑动，中文 / English 跟随界面语言切换；
- **安卓端**：APK 构建、应用内更新检测、NanoVM 联网内置代理；WebVM 因 Android WebView 不支持跨源隔离而只能在浏览器里运行，Unkernel 在 WebView 支持 JSPI 时可直接使用。

## 文档导航

README 已经拆成 `docs/zh/` 下的分册，首页只保留简介与入口；英文文档在 [`docs/en/`](docs/en/README.md)。

> 应用内也内置了同主题的「文档」页（侧栏 **NanoVM Slim** 上方），支持中英文、目录与页内跳转，适合手机端随时查阅。

| 章节                  | 内容                                                    | 文件                                                   |
| --------------------- | ------------------------------------------------------- | ------------------------------------------------------ |
| 1. 这是什么           | 项目定位、原版功能与本仓库新增的能力清单                | [01-what-is-this.md](docs/zh/01-what-is-this.md)       |
| 2. 原版做了哪些限制   | 请求侧与界面侧被写死的地方                              | [02-original-limits.md](docs/zh/02-original-limits.md) |
| 3. 本仓库做了哪些改动 | 3.1–3.92：设置页每一组功能、NanoVM Slim、WebVM、Unkernel、聊天模式与各轮修复的细节 | [03-changes.md](docs/zh/03-changes.md)                 |
| 4. 行为对照表         | 原版 / 默认 / 越狱模式逐项对比                          | [04-behaviour.md](docs/zh/04-behaviour.md)             |
| 5. 设置项速查         | 每一项的默认值与 localStorage 键名                      | [05-settings.md](docs/zh/05-settings.md)               |
| 6. 请求体实际内容     | 实际发出去的 JSON 长什么样                              | [06-request.md](docs/zh/06-request.md)                 |
| 7. 实现位置索引       | 每个能力对应的源码文件                                  | [07-implementation.md](docs/zh/07-implementation.md)   |
| 8. 数据、隐私与网络   | 数据都存在哪、请求发往哪里                              | [08-privacy.md](docs/zh/08-privacy.md)                 |
| 9. 运行与构建         | 开发、构建与 Android APK 打包                           | [09-build.md](docs/zh/09-build.md)                     |
| 10. 已知限制          | 87 条边界与取舍                                         | [10-known-limits.md](docs/zh/10-known-limits.md)       |
| 11. 许可与致谢        | AGPL-3.0 许可与上游                                          | [11-license.md](docs/zh/11-license.md)                 |

## 快速开始

```sh
pnpm install
pnpm dev                       # 本地开发（http://localhost:8090）
pnpm build                     # 构建静态产物到 dist/
KS_PASS=<keystore密码> ./构建APK.sh   # 构建并签名 Android APK
```

完整说明（环境变量、签名、字体与离线细节）见 [9. 运行与构建](docs/zh/09-build.md)。

预构建产物：[GitHub Releases](https://github.com/xiaohuangbo/chat-demo-unrestricted/releases) — `deepseek-unrestricted-2.7.48.apk`（113.6 MiB，versionCode 318，SHA-256 `4d0e333d59dc0ef3643571a1b715ddcb27b1d4d865e7e8fac4d8dd67bcb62e01`），详情见 [android/README.md](android/README.md)。APK 作为 Release 资产分发，不进 Git（GitHub 拒绝超过 100 MB 的文件）。
注意：Android WebView 没有 WebGPU，浏览器内 WebLLM 模型只能在桌面浏览器使用；APK 内请改用 MLC-LLM API。

## 兼容性

最近一次兼容性回归（2026-12，v2.7.33，`compat` / `compat-prod` 两套矩阵）：

| 范围            | 覆盖                                                       | 结果  |
| --------------- | ---------------------------------------------------------- | ----- |
| 浏览器          | Chromium、Firefox                                          | 13/13 |
| 视口            | 320 / 390 / 768 / 1024 / 1440 / 1920                       | 13/13 |
| 主题与语言      | 明 / 暗、zh-CN / en-US                                     | 13/13 |
| 生产静态构建    | `dist/` 产物跑同一套用例                                   | 13/13 |
| NanoVM / 工具链 | 终端、配额、工具调用、11 条工具链、虚拟网络                | 21/21 |
| WebVM / CheerpX | 跨源隔离、启动、xterm 输入、滚动、导入导出、切换、Agent 工具 | 通过  |
| 关键词拒答      | 开关、大小写、无 Key 本地回复、不请求接口                   | 通过  |
| 聊天模式        | 仅聊天 / 网页 Agent / PTC / 创造 的工具分组与往返上限      | 10/10 |
| 提示词注入工具  | 强制 `tool_choice`、正文还原、历史 `tool_use` / `tool_result` 转换、关停与仅聊天模式 | 通过  |
| 记忆节点        | 关键字 / 标签筛选、就地编辑、标签边重算、390px 布局        | 通过  |
| Unkernel 新页面 | 桌面启动、应用启动器、DSH go 安装运行、宿主设置映射 `datasize`、工作区挂载、Agent 工具 | 通过  |
| 移动端布局      | 320 / 360 / 390 / 414 / 599 / 767 与桌面 768 / 1024 / 1440 | 49/49 |
| 安卓 APK        | Android 14 WebView（320dp）：启动、终端、虚拟网络、控制台；WebVM 受 WebView 跨源隔离限制 | 通过  |
| Unkernel Linux  | iframe 启动、新版桌面与 80+ 应用启动器、Alpine / Debian、2 CPU SMP、工作区挂载/写回、文件导入/导出、设置页与 `datasize` 映射 | 通过  |
| Vulkan 回归     | `dist/unkernel` 与 `public/unkernel` 逐字节一致、`vk-host` / `vk-shader` 分块在浏览器里正常求值、页面配置解析正常、故意改写分块时校验脚本 exit=1 | 通过  |
| 思考自动折叠    | 默认关；开启后回复结束收起、历史消息默认收起、点标题可展开、生成中保持展开、拨开关即时生效 | 通过  |
| 首屏加载页      | 字标与转圈、弧长随节点推进、深色不闪白、语言跟随、主包 aborted 的失败态、320px 布局 | 通过  |
| 会话置顶 / 多选 | 「…」逐个置顶、置顶分组与图钉、刷新后仍生效、多选头部计数、批量置顶、批量删除确认、390px 抽屉 | 通过  |
| Unkernel 联网   | Debian `apt-get update`（10.2 MB 索引）/ `apt-get install bzip2`、Alpine `apk update` / `apk add curl`、guest HTTP 200、`routes=0` 与内存交回页面 | 通过  |
| 压缩摘要面板    | 提示条展开全文、就地编辑写回并进入下一轮请求、续写被拒绝并提示、阈值随设置显示 64K、390px 与英文界面 | 通过  |
| 预设回答        | 深度思考右侧入口、情景套装、发送后无 API 请求且账本不变、普通助手气泡进入历史 | 通过  |
| 默认存储 / SEO / 图标 | 新装默认持久保存 Key、显式 session 仍生效；`dist/index.html` 含 og / twitter / JSON-LD 与 `brand_2.jpg`；输入栏两枚图标不同 | 通过  |
| 滚轮 / GenUI    | 桌面网页滚轮不再打开 Unkernel、触屏下拉仍可用；新增步骤 / 时间线 / 引用 / 标签 / 链接 / 图片 / mermaid / 色块 / 主视觉 / 评分 / 折叠与环形图，兼容 dsh-genui 字段别名 | 通过  |
| 会话搜索 / 侧栏断点 | 本地全文检索与命中片段、分支徽标与点击跳转、Ctrl/⌘+K；768 / 1024 断点下侧栏形态与官网一致 | 通过  |
| Upstream 0.1.4  | 归档附件随会话导入、按对话计进度、旧浏览器 AbortSignal / toSorted / 100dvh 兼容 | 通过（真机导入 3000 会话、带图归档、旧内核构建验证） |
| 酒馆模式 | 角色卡 PNG/JSON 导入→编辑→像素无损导出、宏渲染、世界书关键词/常量命中进请求体、按深度注记（chat-completions）与提问尾部降级（官方）、采样预设、上下文模板（禁用部件）、正则改写提示、多卡群聊、设置分区——26 项 Playwright + 158 项单测 | 通过 |
| 小说转卡与对比 | TXT/EPUB 导入切章、mock 抽取→实体合并→生成卡与世界书、改名命中替换、分组对比与单项还原、设置分区滚动槽位稳定 | 通过 |
| 酒馆二期 | 触发模拟（常量 / 关键词 / 粘性 / 组竞争 / 概率，逐轮原因）、快速设定四写法、掷骰起名、前端卡预览 iframe、移动端弹窗封顶与滚动 footer——47 项 Playwright + 100 项新增单测 | 通过 |
| 新对话角色选择器 | 欢迎页多选 + 静音（issue #14 后续）：预选组写入新会话 roleIds/mutedRoleIds，被静音成员不进 system——8 项 Playwright | 通过 |

浏览器与桌面/移动端的边界、已知取舍见 [10. 已知限制](docs/zh/10-known-limits.md)。

## 最近版本

- **2.7.48**：修复 issue #17——大截图不再"吃掉"智能搜索：图片附件按 **DeepSeek 官方尺寸换算**（单图 ≤1024 token）估输入，4MB 长截图不再误触发大输入保护把工具整轮剥离，真实 API 验证带回 19 个网页结果；本地部署新增**依赖自检**（discussion #16）——缺包直接列清单给 `pnpm install` 命令，不再一串 Module not found；移动端回复操作行 9 钮一排不再换行；设置 → 模型新增**自动剪裁**——用量顶到 100% 时最早整轮置入 ✂ 剪裁模式（零请求、随时放回）；设置 → 浏览器工具新增 **MCP 服务器**——移植 DeepSeek-Agent 的 MCP 客户端（MIT），纯浏览器 Streamable HTTP/SSE 接入第三方工具，确认门 + 边界钳制 + 真实端到端跑通。详见 [3.92](docs/zh/03-changes.md#392-大截图搜索修复本地部署自检自动剪裁与-mcp-接入2748)。
- **2.7.47**：手机端酒馆页签栏根治——窄屏不再逐字竖排，8 个页签整行换行、零横向滚动条；DeepSeek 全系按 **1M 上下文**计窗口并支持自定义覆盖，上下文占用上限可设 **0 = 关闭自动截断**保住服务端前缀缓存（issue #14 采纳落地）；设置-角色与酒馆对话打通：会话人设下拉直接绑设置角色、人设页一键导入；酒馆 AI 全部消耗（小说向导/润色等）**计入统计与计费**；压缩摘要新增遥测开关「允许分享包含压缩的上下文总结」，配合参考 dsh-context Prune 语义的 **✂ 上下文裁剪**——消息移出请求不删本地；分享思维链改由遥测「允许展示思维链」开关控制（默认开）；**开发者工具新增「酒馆」页签**把每轮幕后摊开——下一轮 system 全文、世界书逐条命中统计、人设来源、采样/预算/swipe 全景；设置侧栏对齐**官方样式**——15px 字号 / 44px 行高 / 8px 间距 / 200px 列宽 + 800px 弹窗，20 个分区导航全量保留、滚动可达；ST 核心 **Swipe 多回复**上线（重生成追加候选、◀N/M▶ 切换、失败回滚），`<status>` 状态条自动剥离回注 + 宏引擎 8 条新指令 + **HTML 转录导出**。详见 [3.91](docs/zh/03-changes.md#391-移动端酒馆适配1m-上下文与酒馆深度耦合2747)。
- **2.7.46**：酒馆二期，移植自 [rolecard-editor](https://github.com/axxdllw/rolecard-editor)（MIT）：世界书新增概率 / 包含组 / 粘性 / 冷却 / 延迟，编辑器底部「触发模拟」贴一段模拟对话即可逐轮查看哪些条目激活、命中在哪条消息、为什么被跳过；卡片编辑器新增「快速设定」（纯文本/YAML/W++/XML 四种写法生成描述骨架并追加合并）、「掷骰起名」（现代/古风/日式/西幻，避开烂俗名）与「前端卡预览」（整卡渲染为独立 HTML 实时预览）；另全局修复移动端弹窗溢出——弹窗封顶视口、正文独立滚动、底部按钮始终可达；桌面端所有页面级滚动容器预留滚动条槽位，切换设置分区不再左右抖动。同日续更：小说转卡（TXT/MD/HTML/EPUB 导入、章节勾选、分块计划、逐块 AI 抽取走本项目提供商管线、跨块实体合并与推荐勾选、一键生成角色卡 + 世界书）、改名与替换（命中数回报）、草稿与已存卡版本对比（分组 + 单项还原）。随后打通分享：载荷 v3 携带酒馆角色卡名——分享页「酒馆 · 角色名」徽章、继续对话自动匹配本机同名卡重绑酒馆管线；另加卡库名字/标签即时过滤、描述/性格/开场白一键 AI 润色（只改表达不改设定）、全页面横向滚动条清零（长链接断词 + overflow-x 封闭）。收官：小说转卡全量升级为四步向导（选范围+时间点滑杆 → 抽取可换模型/可中断/坏块标红 → 整理带类型过滤/改名/隐藏/合并/按时间点出场计数 → 生成三模式/主角校验/{{user}} 身份/四种写法/开场白 1–5/AI 辅助开关关闭即纯规则拼卡），世界卡让 {{char}} 成为全书叙述者，角色卡编辑器换装全新开场白管理器（设为主/上下移/HTML 识别/气泡预览/token 估算）。详见 [3.90](docs/zh/03-changes.md#390-小说四步向导世界卡与开场白编辑器2746-全量移植续)。详见 [3.89](docs/zh/03-changes.md#388-小说转卡改名对比与桌面滚动稳定2746-续)。详见 [3.87](docs/zh/03-changes.md#387-酒馆二期触发模拟快速设定前端卡与移动端弹窗修复2746)。
- **2.7.45**：酒馆——把 SillyTavern 移植进顶栏，全程无后端。角色卡（SillyTavern Character Card V2/V3 的 PNG chara/ccv3 数据块与 JSON）浏览器内导入、编辑、导出回像素无损 PNG；宏引擎（{{char}} {{user}} {{random::a::b}} {{roll::2d6+1}}，嵌套内层先算、未知宏保留）；世界书（关键词 / 正则 / 整词 / 选择性 / 常量 / 递归激活、优先级、注入预算、ST JSON 导入导出）；每轮按卡组装提示词（卡字段进模板、系统提示可覆盖，lore 并入定义，作者注与按深度条目依深度插入或拼接到本轮提问尾部以护前缀缓存）；采样预设按会话覆盖温度 / top_p / 惩罚；「添加为聊天角色」把卡并入既有角色 / 群聊 / 圆桌链路；ST 聊天 JSONL 导入即可续聊；整库一键 JSON 导出备份。**深度适配**再增三个酒馆页签与「设置 → 酒馆」分区：ST Prompt Manager 式**上下文模板**（有序部件可开关 / 重排，main·jailbreak·作者注可覆盖）、**正则脚本**（对出站提示与入站回复查找替换，支持 $1 反向引用、宏、深度区间与实时预览）、多套**用户人设**、**多卡群聊**（选 2–6 张卡，各卡人格独立成块）、上下文窗口感知的**预算与自动截断**（按 `contextWindowFor(model)` 从最旧历史丢弃，保首条 system 与最新提问）、不完整句裁剪、会话内 **ST 聊天导出**、输入栏**快捷回复**。另修复（issue #14 后续）：欢迎页「新对话」的角色选择器现同样支持多选群聊与静音，不再只有单选。自本版起项目以 AGPL-3.0-only 许可。酒馆模式移植 / 参考自 SillyTavern：https://github.com/SillyTavern/SillyTavern 。详见 [3.86](docs/zh/03-changes.md#386-酒馆模式sillytavern-纯前端移植与-agpl-再许可2745)。
- **2.7.44**：多提供商接入（合并 PR #15，作者 linmontfurry）。设置 → 账户新增「DeepSeek 官方 / 其他提供商」切换：自定义接口支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 与 Google Gemini 原生四套协议，鉴权头、请求翻译与流式归一化（思考增量、refusal、thoughtSignature 等）各自到位；密钥与模型按提供商分开存储，改端点原子化清除旧凭据、跨标签页并发修改会被拒绝，余额/语音/文件/服务端工具等官方专属功能在其他提供商下明确提示后停用。38 项新增单元测试 + Playwright 本地 OpenAI 兼容 mock 实测（拉列表、流式对话）通过。同版落地 issue #14：多角色群聊——输入栏角色面板改为多选（按钮显示「阿莉雅 +N」，每位角色独立成块保留完整 3000 字人设，行内「静音」临时请出某位而不改选择），并新增可选「每 N 轮重注入人设」（设置 → 提示词，0=关闭）：按节拍把人设追加到本轮提问末尾（深度 0），前面所有轮次的前缀缓存完整保留，角色面板附倒计时与一键「本回合注入」。再新增 8 项单元测试与 14 项 Playwright 检查；不勾选不设置时行为逐字节不变。提供商适配补齐：其他提供商下附件、语音输入、朗读与 Beta 新对话在入口直接提示「仅支持 DeepSeek 官方」，不再请求中途报错。设置 → 浏览器工具新增「模型自开会话」：模型可读取会话目录（可选带正文摘录）、开子会话、在其中对话、组织多角色跨对话圆桌——子会话内不注入工具、不请求服务端标题，递归深度（1–8）与子会话轮数（1–20）用户限死，每条调用仍需确认。设置 → 统计支持自定义计费规则（模型 id 模式 + 三档单价 + 高峰倍率），中转模型不再按 Flash 价误算。角色卡新增生效范围绑定（仅官方 / 仅其他 / 按模型 id 子串），选择器与请求组装都遵守。分享链接（载荷 v2）带上工具链摘要与角色徽章，旧链接照常可读。APK versionCode 升至 314。详见 [3.83–3.85](docs/zh/03-changes.md#385-提供商适配模型自开会话与自定义计费2744)。
- **2.7.43**：手机端设置修复与打磨。二级页标题不再被圆形返回钮压住（此前标题盒宽度塌陷导致居中失效），现在真正居中；两级切换加入方向动画（进二级右滑入、回一级左滑入、横切淡入），关闭设置先播收场动画再退出；系统开启「减弱动态效果」时全部退化为直接切换。首屏加载遮罩新增实时加载行，逐条显示正在下载的 JS 分块与完成计数（含运行时注入的异步分块），慢网下不再是无信息的转圈。APK versionCode 升至 313。详见 [3.82 设置标题修复、两级动画与实时加载清单](docs/zh/03-changes.md#382-设置标题修复两级动画与实时加载清单2743)。
- **2.7.42**：手机端设置移植 fakeseek 同款两级页——一级按「应用 / 隐私与安全 / 工具与环境 / 账户与数据 / 关于」分组的圆角卡片列表（行右侧实时摘要值与箭头），点行进二级页、标题栏圆形返回钮逐层退回；桌面端保持侧栏标签。窄屏重命名会话改为顶部锚定弹窗，输入法不再遮挡输入框，抽屉入口不再凑热闹。设置 → 数据管理新增红色「归档全部」：一次归档该工作区全部未归档会话，内容与时间不变。浏览器工具新增 **SSH 环境**（DeepSeek Harness Environment 插件移植）：ssh_exec / ssh_read / ssh_write / ssh_edit / ssh_glob / ssh_grep 经自托管 WebSocket 网关（`scripts/ssh-env-relay.mjs`）用系统 OpenSSH 在远端主机执行，遵循 read-only / workspace-write / danger-full-access 沙箱策略，一次性放宽须成对 sandbox_permissions + justification 并由你审批。APK versionCode 升至 312。详见 [3.81 手机端两级设置、SSH 环境与一键归档](docs/zh/03-changes.md#381-手机端两级设置ssh-环境与一键归档2742)。
- **2.7.41**：unkernel 新增发行版镜像修复层。/unkernel/ scope 的 Service Worker 把每个 `.erofs` 镜像一次性完整取回（完整下载在任何 CDN 上都是对的）并缓存，之后按加载器的 256 KiB Range 请求本地切片、返回标准 `206 + Content-Range`——即使站点前面的 CDN 把 Range 透传做坏（实测 Dooki CDN：返回体超长、内容错位；307 重定向到 `raw.githubusercontent.com` 也救不了，因为跨源响应默认不把 `Content-Range` 暴露给页面脚本），Linux 照样能启动；已在完全不支持 Range 的服务器上实测启动 Alpine。APK 不注册该 worker（内置服务的 Range 本来就是对的）。APK versionCode 升至 311。详见 [3.80 发行版镜像修复层（2.7.41）](docs/zh/03-changes.md#380-发行版镜像修复层2741)。
- **2.7.40**：APK 端适配。界面跟随系统深色（夜间）模式自动切换，状态栏 / 导航栏 / 页面底色同步变色（原生注入 `__dshNightMode` 桥接，老版 WebView 媒体查询不可靠时也能正确切换）；返回手势退出后立刻重进不再出现「bind failed: EADDRINUSE」启动失败页——本地静态服务在 Activity 重启间复用，绑不上时先重试再探测，端口上就是本应用服务时直接接管；返回手势按层消费：先退出分享选择模式、分享页、侧栏抽屉、项目文档、最上层弹窗，都没有时才退出应用；分享「选择对话」页对标官方：每条消息左侧方形勾选框、点整行即勾选该轮、底部「全选」复选框 +「创建分享链接」按钮；修复应用内文档「Share links」一节在中文界面下没有中文翻译的问题（英文章节被错放进了中文文档，而英文文档原本没有分享章节）。APK versionCode 升至 310。详见 [3.79 APK 深色模式、返回手势与启动修复](docs/zh/03-changes.md#379-apk-深色模式返回手势与启动修复2740)。

- **2.7.39**：分享站点地址默认填 `https://chat-unrestricted.fur0.com`，APK 里生成的链接不再指向 `127.0.0.1` 而是线上站点；enclosed 代理默认改为 `https://worker.fur0.com`（大陆访问更稳），Worker 同时放行网页端与 `http://127.0.0.1:18765`，APK 内也能用服务端过期与阅后删除；enclosed 不可用时自动回退 pastes.dev 并提示。APK versionCode 升至 309。详见 [3.78 分享站点默认值与 APK 适配](docs/zh/03-changes.md#378-分享站点默认值与-apk-适配2739)。

- 更早的版本见应用内 **设置 → 更新日志**。

## Star 历史

<!-- star-history:start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/star-history/star-history-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/star-history/star-history-light.svg" />
  <img alt="Star History Chart" src="assets/star-history/star-history-light.svg" />
</picture>
<!-- star-history:end -->

## 鸣谢

- **Linux DO 社区**：<https://linux.do/> —— 感谢社区提供的交流、反馈与测试支持。
- 上游项目、参考实现与许可信息见 [11. 许可与致谢](docs/zh/11-license.md)。

## 许可

主程序 **AGPL-3.0-only**（自 2.7.45 由上游 MIT 再许可；本 fork 另包含源自 SillyTavern（同为 AGPL-3.0）的酒馆模式概念）。其它 AGPL-3.0 / GPL-2.0 与专有组件见 [NOTICE](NOTICE) 与 [11. 许可与致谢](docs/zh/11-license.md)。

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
