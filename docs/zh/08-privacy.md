## 8. 数据、隐私与网络

- 各项设置使用浏览器 localStorage。API Key 默认「保存在此浏览器」（设置 → 数据管理 → API Key 存储）；只有显式改成「仅当前会话」才不持久保存，并删除本地副本，刷新或退出后需要重新输入。Android 壳已关闭应用备份和数据迁移。
- 搜索投毒配置（时间、替换 / 过滤规则、自定义结果）只存 localStorage，启用后会作为 system 上下文发送给你配置的 API 地址；
- 附件投毒配置只存 localStorage；原始附件在本机，上传的是处理后的副本，伴随文本附件会作为普通文件随消息发送；
- 会话搜索只读本机 IndexedDB 的会话内容，不经过任何在线服务；
- 会话与附件原件：IndexedDB，按浏览器用户配置与站点源隔离；长对话的压缩摘要同样只存在这里，并作为上下文随请求发给你配置的 API 地址；
- 对话、附件与语音发往你配置的 API 地址（默认 `https://api.deepseek.com`）：`/models` 校验 Key、`/anthropic/v1/messages` 对话、`/anthropic/v1/files` 附件、ASR / TTS 语音接口；
- Beta 会话（侧栏「Beta」新建）走官方实验接口：前缀续写 `POST /beta/chat/completions`、FIM 补全 `POST /beta/completions`，目的域名与主对话完全相同、只是路径不同；Beta 轮次不携带 latest_reminder 元信息，也不新增外发目标；
- 每轮请求随消息携带一条 `latest_reminder`（`日期,星期,位置,平台,语言` 五段，官方文档 guides/latest_reminder）：位置仅在通用设置里设过才有值，语言段跟界面语言。设置 → 遥测可整体伪造这四段（星期按伪造日期自动推导，搜索投毒开启时以投毒为准），并有一键恢复默认；
- `safety_check.level` 默认 `high`（开启基础风控），可在 设置 → 遥测 改为 `low`；官方规则：审核 Token 按输出计费（本已含在 output_tokens、账本单列「风控审核」便于核对），输入被 400 拒绝仍按缓存命中价计费，拒答前消耗照计；破甲或「跳过安全审核」时字段整体不下发（等同 low）；
- 分享链接按 设置 → 遥测 的选择处理：URL 片段把对话压进链接本体、不经过任何服务器；第三方粘贴会把对话上传到公共粘贴服务（默认 pastes.dev），由服务方公开托管。开启加密后，对话先在本机加密（AES-256-GCM 内容密钥；RSA / ECDH / ML-KEM 只负责封装该密钥），粘贴服务拿到的是密文，解密密钥只放在链接的 # 片段里；设了访问密码时，链接里的密钥材料再用 PBKDF2-SHA256（210,000 次）派生的密钥加密一层，密码不上传也不进链接。分享页只读，导入新会话只写本机 IndexedDB；阅后即焚与过期标记都只写本机 localStorage。分享存储服务默认 enclosed：内容经你部署的转发 Worker 发往 enclosed.cc，服务端只保存密文（解密密钥仍只在链接片段里），并负责按 TTL 过期、按 `deleteAfterReading` 在首次读取后删除；Worker 与 enclosed.cc 都看不到明文。也可选 pastes.dev、GitHub Gist 或自定义地址：选 GitHub Gist 时填写的令牌只存在本机 localStorage，仅用于创建公开 Gist（内容公开可读）。
- 遥测还提供：API 请求 `no-referrer`（隐藏部署域名；`Origin` / `User-Agent` 由浏览器添加无法由脚本去除）、删除会话时清理仅被它引用的云端附件副本（`DELETE /anthropic/v1/files/{id}`，尽力而为）；
- 浏览器工具 / 工作区：开关在 localStorage；工作区文件默认在 `chat-demo:workspace`，切到 OPFS 后改存到站点私有的 `chat-demo-workspace/` 目录（浏览器分配、其它站点无法访问）；工具结果与产物随回复写入 IndexedDB；
- 统计：`chat-demo:usage-ledger`、`chat-demo:context-usage`、`chat-demo:context-breakdown` 只存聚合数字，不含对话正文；
- 酒馆模式（SillyTavern 移植）：角色卡、世界书、采样预设、上下文模板、正则脚本与人设只存于 localStorage 的 `chat-demo:tavern`（配额吃紧时头像自动降级）；酒馆对话就是 IndexedDB 里的普通会话。全程不上传——卡 / 世界书 / 人设的 JSON 导入导出与 ST 聊天导出都是本地文件，唯一的网络请求是发往你所配置 API 源的正常对话请求（携带组装好的酒馆系统提示）；
- 工具会向第三方服务发起请求：Open-Meteo（天气）、BigDataCloud（逆地理）、你让 Agent 抓取的网页；其余工具都在本地完成；
- Unkernel 页面在 iframe 里运行，资源随应用分发；guest 联网走 Wisp 代理（默认 anura.pro / mercurywork.shop），代理运营方能看到连接的主机名、端口与明文 HTTP 内容，TLS 仍端到端；因为页面固定带 `routes=0`，Debian 里 apt 的索引与 `.deb` 也走这个代理，而不是上游的 CORS 镜像（`mirror.unkernel.dev` 只接受白名单页面源，对本应用一律回 403），所以请求不会发往该镜像。应用的首次运行下载（Steam、浏览器、发行版软件包等）也经由页面发起：同源文件直接 `fetch()`，外站文件走 Wisp 或镜像站；
- guest 的 GL / Vulkan / VA-API 在本地渲染（WebGL2 / WebGPU / WebCodecs），画面不上传；DSH go 的 24 MiB 二进制来自本仓库，不联网下载；
- 提示词注入工具只改写请求的结构（`tools` / `tool_choice`），不增加新的出站目标；记忆节点筛选只在本地列表上过滤，不影响检索与注入；
- 没有统计、没有埋点、没有中转服务器。你启用相应功能时才会加载第三方资源：jsDelivr（NanoVM 工具链）、Hugging Face / WebLLM 权重源、CheerpX CDN（WebVM）、GitHub Releases（检查更新）、Open-Meteo、BigDataCloud，以及 Unkernel 的 Wisp 代理。抓网页会访问模型给出的 URL，但会拒绝回环与私网地址；
- 历史导入导出为 ZIP，导出包含会话与本地图片原件，不包含 API Key 与设置；归档格式与保留范围见[历史导入导出说明](../../src/services/chat/history/README.md)。

---

---

[← 返回 README](../../README.md) · [全部文档](README.md)
