# dfsc-stepaudio（阶跃 StepAudio 语音）

版本 0.4.1。把阶跃 StepAudio TTS 能力接入 DFSC 会话的 MCP 插件，并附带可选的本地 WebUI 工作台。本次修复市场包的 WebUI 启动；MCP、权限和计费路径不变。

## 功能

三个 MCP 工具：

- `text_to_speech`：文本合成语音。支持全局 instruction 定调、句内 `()` 内联语境指令、语速/音量/采样率控制；单次最多 1000 字符。
- `list_voices`：39 个官方音色 + 已复刻音色查询（scope: official/cloned/all）。
- `clone_voice`：5–10 秒参考音频复刻音色（正式复刻 9.9 元/音色；可先试听）。

## 可选本地 WebUI

独立本地 WebUI 提供：

- 音色库：官方/复刻音色搜索、筛选、试听和带入合成台。
- 合成台：文本、音色、模型、instruction、语速、音量、格式；分阶段进度与耗时展示。
- 试听与下载：StepAudio 自定义播放器，支持播放/暂停、拖动进度、时间、静音、音量和键盘操作。
- 设置页：独立模式连接与默认合成参数；DFSC 托管安装下为只读。

通过社区市场升级到 `0.4.1` 后，在 DFSC 数据目录下的 `step-runtime/plugins/dfsc-stepaudio`（已安装的插件目录）运行：

```sh
node dist/webui-server.mjs
```

市场包无需 npm 或重新构建。旧版 `0.4.0` 的启动器依赖市场包未附带的 `package.json`，请更新插件，不要手改已安装资源。WebUI 不随 MCP 自动启动，默认仅监听 `127.0.0.1:8871`。不要分享终端打印的本地 token；API Key 不返回浏览器。

托管安装的设置页只读，WebUI 合成使用插件中心保存的独立 API 配置，不继承 DFSC Broker 跟随授权。仅使用 Broker 的用户仍在 DFSC 对话中合成。

## 复刻音色本地信息

WebUI 可给复刻音色设置本地名称、描述和标签，映射保存在本机 profile 的 `stepaudio/voice-aliases.json`，不会上传或修改官方音色。

- `list_voices` 返回本地名称、描述和标签。
- Agent 可直接使用名称作为 `text_to_speech.voice`，原始 `voice_id` 仍然可用。
- 修改后无需重启；WebUI 立即刷新，MCP 下一次工具调用重新读取本地元数据。

## 模型与工具来源

| 模式 | 凭据 | 前置条件 |
| --- | --- | --- |
| Step Plan / 开放平台 API（Broker） | **零 Key**，使用当前登录的 Step 账户 | 需 DFSC 1.0.x（v018 运行时）；首次合成经宿主逐项授权 |
| 独立配置 | 自备 Step Plan 订阅或阶跃开放平台 API Key | 插件中心设置页填写，Key 由宿主保管 |

broker-v018 起支持 `independentTools`：语音合成模型行与插件自有工具可分别选择来源。例如合成走 Broker（零 Key），`list_voices`/`clone_voice` 走独立配置；也可把语音合成分配给独立 API。未分配模型行的工具调用会明确拒绝，不自动借用其他来源。

## 安装与配置

插件中心设置页填写：后端模式（Step Plan / 开放平台）、接口地址、默认模型、API Key、输出目录及合成默认值（默认音色/语境/格式）。保存后重启会话生效。卸载只移除资源，不停止已完成合成。

## 依赖与边界

- 运行时仅需 Node.js 20+；市场安装不执行 npm install（自包含 `dist/index.mjs` 与 `dist/webui-server.mjs`，官方 MCP SDK 已打包）。
- WebUI 是独立手动进程，只监听回环地址；token、私密配置和生成音频位于插件目录外的 profile 中。
- 使用外部模型服务会上传文本并消耗套餐额度或按量计费；计费按所配置渠道，不随聊天账户切换；市场收录不等于账户或付费授权。
- 音色复刻按次收费（9.9 元/音色）；参数非法的复刻请求不会产生付费资产。
- 音色复刻走独立连接。指定 `audio_path` 会读取该本地音频并上传至配置的服务；指定 `file_id` 则使用服务端已有文件，不再次上传本地音频。只提交有权使用并上传的音频。
- 无遥测。Broker 合成默认输出至宿主数据目录，独立合成默认输出至插件配置的目录；单次 `output_path` 可指定其他文件位置，可能覆盖同名文件。托管安装不允许将输出指向插件包内；默认输出目录不是文件访问边界，插件以当前系统用户权限读写。
- 不含 DFSC `desktop` 顶栏入口，也未接入 DFSC 右栏。

## 验证记录

- 上游 `npm test`：90/90 通过，包含无 `package.json` 的托管安装副本启动回归。
- 市场专项测试直接启动随包入口，验证页面和本机 token 鉴权。
- 未调用真实 TTS，不包含 macOS/Linux 运行验证。
