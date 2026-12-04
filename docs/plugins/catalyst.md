# Catalyst 跨平台视频与图文研究

Catalyst 是从 [Bilibili Video Research](https://github.com/7oMB2006/Bilibili-Video-Research)
演进而来的跨平台研究 MCP。本市场条目只分发 DFSC 配套资源：MCP 启动器、
独立配置、技能、`/catalyst` 命令、文档和图标。Catalyst 本体、依赖、FFmpeg 和
yt-dlp 需要另行准备，市场安装不会执行 npm、pip 或下载安装脚本。

当前资源版本为 `0.1.0-preview.1`，**不包含 WebUI 前端，也不声明
`dfsc.host.json` Broker 能力**。用户使用自己配置的 StepFun、Gemini 或
OpenAI 兼容端点；安装不授予 DFSC 账户或付费授权。

## 用户获得什么

- B 站候选发现、公开视频读取、B 站分 P 与长视频分段研究。
- YouTube 公开视频、字幕与媒体研究。
- 小红书视频笔记和图文正文、逐页 OCR、图片画面研究。
- 长视频本地检查点与显式续跑，只处理未完成窗口。
- 11 个默认 MCP 工具、`catalyst-research` 技能和 `/catalyst` 命令。
- 3 个保留的 BVR 兼容工具：`analyze_bilibili_video`、`analyze_video`、
  `inspect_video_window`。

MCP 服务标识为 `catalyst__research`。宿主工具超时声明为 1900 秒，以覆盖
Catalyst 最长 1800 秒的研究请求和启动、清理开销。

## 宿主与外部准备

`dfsc.plugin.json` 声明 DFSC `^1.0.0`。这是作者声明的数值范围，不等于所有
构建都已通过原生安装验收。

| 准备项 | 是否必需 | 说明 |
| --- | --- | --- |
| Node.js 24+ | 必需 | 在运行 DFSC 的同一环境加入 PATH；插件不自动安装 Node.js |
| Catalyst 运行时与依赖 | 必需 | 单独克隆 Catalyst，完成 `npm ci` 和 `npm run build`，在插件设置中登记绝对路径 |
| yt-dlp 与 FFmpeg | 必需 | 可来自 Catalyst 依赖或显式配置的本机可执行文件；YouTube 还需要 EJS |
| 模型访问与额度 | 必需 | 独立配置 StepFun、Gemini 或 Custom Provider；调用可能消耗余额或套餐额度 |
| 平台 Cookie | 可选 | 仅在匿名访问不足时使用自己授权的本地文件，不绕过付费或私密权限 |

资源更新不会克隆、更新或构建 Catalyst 本体，也不会自动迁移用户配置。

## 安装与配置

1. 准备上面的 Catalyst 运行时和模型连接。
2. 在 DFSC「设置 → 插件 → 市场来源」添加社区市场并刷新。
3. 在「发现」安装 `catalyst`。
4. 打开插件配置，填写 Catalyst checkout 的绝对路径。
5. 选择 Provider 并填写模型连接；Key 由 DFSC 私密保存，不回显。
6. 保存后按提示重启需要使用 Catalyst 的会话。
7. 用 `/mcp` 或宿主工具列表确认 `catalyst__research` 已连接。

示例：

```text
/catalyst https://www.bilibili.com/video/BV1DTxXzUEvW/?p=17 这一节介绍了哪些自注意力机制？请区分原话、画面证据和推断。
```

## 独立配置边界

- StepFun：官方 API 或 Step Plan 地址、Key、读取模型和 ASR 模型。
- Gemini：Key 和支持所需图片、视频或音频输入的模型。
- Custom：OpenAI 兼容 Base URL、读取模型和 ASR 模型；Key 可选。
- 外部 yt-dlp、Python、FFmpeg 和平台 Cookie 路径均为可选项。
- 当前版本不使用 DFSC 登录账户的 Broker 额度，失败时不会自动切换到其他 Provider、账户或计费渠道。

Catalyst 仓库仍保留 `npm run setup` 本地 Web 设置页，用于 Provider、外部工具和
平台登录管理。它是 Catalyst 独立工具，**不是 DFSC 插件 WebUI**，也不会被插件中心加载。

## 数据、进程与费用

Catalyst 会访问所请求的平台，使用本地文件，并可能启动 Node、FFmpeg、yt-dlp、
Python 或本地浏览器。媒体、字幕、笔记正文、OCR、图片和可选评论可能发送给用户
配置的模型 Provider，并产生费用。

长视频进度默认保存在 `~/.catalyst/sessions`，只保存脱敏结果和进度，不保存媒体、
Key 或签名获取地址。Cookie 文件由用户显式配置或通过 Catalyst 本地设置页授权保存。
卸载 DFSC 插件不会删除 Catalyst 本体、`~/.catalyst` 数据或用户私密文件。

## 与 BVR 的关系

BVR 条目继续保留，面向 Bilibili 专用场景和已有用户。Catalyst 是新条目，面向跨平台
来源研究，并保留 BVR 工具名作为兼容入口。两者可以共存；MCP 命名空间不同，不会自动
替换或升级已安装的 BVR 资源。

## 验证范围

上游 Catalyst 提交 `613ac8aef9754b5cceaa566b8368ddc8058da8d2` 已通过：

- `npm test`：751 项来源测试，747 通过、4 跳过、0 失败；Catalyst 上游另有 5 项 DFSC 插件专项测试全部通过。
- 市场侧 Catalyst 专项：3 项通过。
- `npm run typecheck`、`npm run build`、`npm audit` 和 `git diff --check`。
- 真实编译版 MCP 初始化与 11 个默认工具发现，无模型或平台请求。

市场静态校验、固定 SHA 同步和来源锁另行验证。DFSC 原生插件中心安装、真实平台、
真实模型、账户计费、macOS/Linux 和长时间运行**尚未验证**，不以静态通过替代。

## 许可证

Catalyst 代码与文字采用 MIT 许可证。`server/configuration.mjs` 保留 DFSC 公共
`json-file-v1` 配置读取器的来源和 MIT 许可，详见包内 `server/UPSTREAM.md` 与
`server/DFSC-LICENSE`。

`icon.png` 来自 Catalyst Web 设置页顶栏的 `brand-mark` 标识，按插件图标尺寸
重新栅格化，不使用第三方图片素材。
