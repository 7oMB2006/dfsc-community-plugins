# Catalyst 跨平台视频与图文研究

插件包版本 `0.1.0-preview.6`。模型来源改为全局互斥的 DFSC Broker（默认推荐）或
Catalyst 原生配置，不再按文本、图片、视频和转写分别混合。工作台提供两种模式的
卡片与详情预览，实际来源仍由 DFSC 插件配置和宿主授权管理。

首次配置托管工作台时，如果国内 Step Plan 已向 Catalyst 共享 `stepaudio-3-asr`
且宿主在语音转写候选中提供该模型，工作台会预选它。可改选或选择“不使用”再保存。
已有配置、暂停状态、独立服务和旧宿主不会自动切换。预选不会发起转写，也不代表已授权。
使用 BVR 的用户需要单独安装和配置 Catalyst。

Catalyst 是从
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
- DFSC 插件页可选 WebUI，用于全局模型模式、独立 Provider、外部工具路径和平台登录管理。
- B 站和小红书登录卡片使用各自官方图标；Windows 一键登录会显式定位 Chrome/Edge，
  并只为登录浏览器进程补齐用户目录环境变量，不读取日常浏览器登录态。

MCP 服务标识为 `catalyst__research`。宿主工具超时声明为 1900 秒，以覆盖
Catalyst 最长 1800 秒的研究请求和启动、清理开销。

## 宿主与外部准备

声明 `>=1.0.0 <1.1.0`，但该范围不等于所有 1.0.x 构建都具备新能力。右栏工作台需要
托管 `webui`、`local-ticket-v1`、前端 SDK 和 `bindings: true`；全局来源编辑还需要
支持 Model Services 扩展的宿主。只有 `independent-settings-v1` 时可编辑独立配置，
没有设置适配器时为只读。正式 Windows DFSC `v1.0.5` 不提供完整托管工作台，独立 MCP
配置和模型来源仍在插件中心管理。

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
4. 在插件配置中选择一种全局模型来源：DFSC 官方账户或 Catalyst 原生配置。
5. 保存后按提示重启需要使用 Catalyst 的会话。
6. 用 `/mcp` 或宿主工具列表确认 `catalyst__research` 已连接。
7. 有托管入口时可在插件详情启动并打开工作台；无入口时继续使用插件中心的独立配置。

示例：

```text
/catalyst https://www.bilibili.com/video/BV1DTxXzUEvW/?p=17 这一节介绍了哪些自注意力机制？请区分原话、画面证据和推断。
```

## 模型来源与 WebUI

- DFSC Broker 使用当前登录账户和宿主授权；文本、图片、视频、ASR 共用同一来源。
- 独立配置支持 StepFun、Gemini 和 OpenAI 兼容端点；Key 由 DFSC 私密保存，不回显。
- 未分配、不可用或被拒绝的能力明确失败，不会自动切换到其他 Provider、账户或计费渠道。
- 有 `catalyst-settings-v1` 和支持 bindings 的宿主时，可在工作台保存独立 Provider、
  工具路径、平台 Cookie 文件路径和全局模型来源。设置页面不返回 Key 或 Cookie 内容，
  实际 Broker 调用仍须向宿主授权。没有该能力的宿主仍可使用插件中心的配置入口。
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

- 本次 Windows 源码验证通过：`npm test` 共 764 项，757 通过、7 跳过、0 失败；
  DFSC 插件测试 7/7，类型检查、构建和设置页测试通过。跳过项为平台或权限相关用例。
- 本次同步后另运行市场静态校验、Python 单元测试、Node 元数据检查和 Catalyst 专项测试；
  结果以 PR 检查记录为准。
- Windows 正式 `v1.0.5` 的安装包内运行时与管理入口：一次性安装、保存并读回独立配置、枚举 11 个 MCP 工具、使用本地合成视频和兼容端点验证 `analyze_video`、卸载。未启动旧桌面窗口或验原生会话挂载。
- Windows 含 #320 的 `3f873bb1e2cee3af4cf93c22e377abe7ab880eac`：验收工作台设置和模型来源保存、服务重启回读、旧票据拒绝；分别验证中国区 Step Plan 与开放平台的视频 Broker 路由，均使用夹具。
- 未验证公开市场升级或回滚、真实模型与平台登录、计费、所有模型路由、macOS/Linux
  和长时间运行；一键登录修复已做单元与构建验证，但未用真实平台账号完成端到端登录。

## 许可证

Catalyst 代码与文字采用 MIT 许可证。`server/configuration.mjs` 保留 DFSC 公共
`json-file-v1` 配置读取器的来源和 MIT 许可；`server/host-client/` 来自 DFSC
StepAudio 0.4.2 社区资源，保留原许可证。第三方依赖声明见
`runtime/THIRD_PARTY_NOTICES.txt`。

`icon.png` 来自 Catalyst Web 设置页顶栏的 `brand-mark` 标识，按插件图标尺寸
重新栅格化，不使用第三方图片素材。
