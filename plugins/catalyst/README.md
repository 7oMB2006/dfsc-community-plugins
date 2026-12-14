# Catalyst 跨平台视频与图文研究

插件包版本 `0.1.0-preview.4`。本次修复 DFSC 更新后旧 binding 仍被撤销时 WebUI 无法启动的问题；启动身份改用当前安装 receipt，设置不可用时降级为只读未配置。Catalyst 是从
[Bilibili Video Research](https://github.com/7oMB2006/Bilibili-Video-Research)
演进而来的跨平台研究 MCP。本市场条目分发 DFSC 配套资源、Catalyst 内置
runtime、原 WebUI、技能、`/catalyst` 命令、文档和图标；市场安装不会运行
npm、pip 或下载安装脚本。

## 用户获得什么

- B 站候选发现、公开视频读取、B 站分 P 与长视频分段研究。
- YouTube 公开视频、可用字幕与媒体研究。
- 小红书视频笔记和图文正文、逐页 OCR、图片画面研究。
- 长视频本地检查点与显式续跑，只处理未完成窗口。
- 11 个默认 MCP 工具、`catalyst-research` 技能和 `/catalyst` 命令。
- 3 个保留的 BVR 兼容工具：`analyze_bilibili_video`、`analyze_video`、
  `inspect_video_window`。
- DFSC 插件页可选 WebUI，用于独立 Provider、外部工具路径和平台登录管理。

MCP 服务标识为 `catalyst__research`。宿主工具超时声明为 1900 秒，以覆盖
Catalyst 最长 1800 秒的研究请求和启动、清理开销。

## 宿主与外部准备

`dfsc.plugin.json` 声明 DFSC `>=1.0.0 <1.1.0`。这是作者声明的数值范围，
不代表范围内每个构建都已通过原生安装验收；托管 WebUI 还需要支持
`webui`、`local-ticket-v1` 和 frontend host SDK 的 1.0.x 构建。

| 准备项 | 是否必需 | 说明 |
| --- | --- | --- |
| Node.js 24+ | 必需 | 在运行 DFSC 的同一环境加入 PATH；插件不自动安装 Node.js |
| Catalyst runtime | 已内置 | 留空使用包内 runtime；也可指定同版已构建的本机 Catalyst |
| yt-dlp 与 FFmpeg | 媒体读取时需要 | 可来自 PATH 或显式配置的本机可执行文件；YouTube 还需要 EJS |
| 模型访问与额度 | 必需 | 使用 DFSC Broker 或独立 StepFun、Gemini、Custom Provider；调用可能消耗余额或套餐额度 |
| 平台 Cookie | 可选 | 仅在匿名访问不足时使用自己授权的本地文件，不绕过付费或私密权限 |

## 安装与配置

1. 准备 Node.js 24+；需要读取媒体时再准备 yt-dlp 和 FFmpeg。
2. 在 DFSC「设置 → 插件 → 市场来源」添加社区市场并刷新。
3. 在「发现」安装或更新 `catalyst`。
4. 在插件配置中为文本、图片、视频和转写分别选择来源：DFSC 官方账户、
   独立配置或未分配。
5. 保存后按提示重启需要使用 Catalyst 的会话。
6. 用 `/mcp` 或宿主工具列表确认 `catalyst__research` 已连接。
7. 需要查看账户模型或让 Agent 检查配置时，从插件详情启动并打开 WebUI；独立 Provider、工具路径和平台 Cookie 仍在插件配置中管理。

示例：

```text
/catalyst https://www.bilibili.com/video/BV1DTxXzUEvW/?p=17 这一节介绍了哪些自注意力机制？请区分原话、画面证据和推断。
```

## 模型来源与 WebUI

- DFSC Broker 使用当前登录账户和宿主授权；文本、图片、视频、ASR 可按能力分配。
- 独立配置支持 StepFun、Gemini 和 OpenAI 兼容端点；Key 由 DFSC 私密保存，不回显。
- 未分配、不可用或被拒绝的能力明确失败，不会自动切换到其他 Provider、账户或计费渠道。
- 托管 WebUI 显示账户模型目录并提供 Agent 交接，不读取官方账户凭据，也不修改来源选择或授权；独立设置在当前 1.0.x 托管页中为只读。
- 单独运行 `npm run setup` 仍使用 Catalyst 自己的 `.env`，不读写 DFSC 配置。

## 数据、进程与费用

Catalyst 会访问所请求的平台，使用本地文件，并可能启动 Node、FFmpeg、yt-dlp、
Python 或本地浏览器。媒体、字幕、笔记正文、OCR、图片和可选评论可能发送给
所选模型 Provider，并产生费用。市场收录不等于账户或付费授权。

DFSC 托管运行时将长视频进度和任务记录写入宿主数据目录。记录只保存脱敏结果和
进度，不保存媒体、Key 或签名获取地址。平台登录 Cookie 保存在 managed profile
下的 Catalyst 目录；包内不包含 `.env`、Key、Cookie、会话、日志或个人绝对路径。

卸载 DFSC 插件会移除包内 Catalyst，不会删除外部 runtime、`~/.catalyst` 数据或
用户自行配置的文件。

## 与 BVR 的关系

BVR 条目继续保留，面向 Bilibili 专用场景和已有用户。Catalyst 是新条目，面向跨平台
来源研究，并保留 BVR 工具名作为兼容入口。两者可以共存；MCP 命名空间不同，不会自动
替换或升级已安装的 BVR 资源。

## 验证范围

上游 Catalyst 提交 `78831eb6f1e2cd6b3e301443e27081bbccbd7ee2` 已通过：

- `npm run typecheck`、`npm run build` 和 `git diff --check`。
- `npm test`：757 项来源测试，753 通过、4 跳过、0 失败；DFSC 插件专项 7/7 通过。
- `npm pack --dry-run`：227 个文件。
- DFSC market staging：16.90 MiB，包内无 `.env`、Cookie、会话或日志。
- staged runtime 的真实 stdio MCP 初始化与 11 个默认工具发现。
- Playwright 桌面与 390px 窄屏设置页验收，无横向溢出。
- DFSC 1.0.5 frontend host SDK 适配：账户模型面板、Agent 交接与托管页只读设置通过合成宿主验收。
- 旧安装 binding 已撤销时，WebUI 仍能通过当前 installation receipt 启动；设置读取失败时降级为只读未配置。

市场静态校验、固定 SHA 同步和来源锁另行验证。本次更新**未验证**真实 DFSC
市场升级/回滚、真实 Provider、真实平台登录、账户计费、macOS/Linux 和长时间运行，
不以静态通过替代。

## 许可证

Catalyst 代码与文字采用 MIT 许可证。`server/configuration.mjs` 保留 DFSC 公共
`json-file-v1` 配置读取器的来源和 MIT 许可；`server/host-client/` 来自 DFSC
StepAudio 0.4.2 社区资源，保留原许可证。第三方依赖声明见
`runtime/THIRD_PARTY_NOTICES.txt`。

`icon.png` 来自 Catalyst Web 设置页顶栏的 `brand-mark` 标识，按插件图标尺寸
重新栅格化，不使用第三方图片素材。
