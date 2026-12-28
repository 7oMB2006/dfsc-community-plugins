# Hermes x DFSC

**已从社区市场撤下。** 新工程派工请使用 DFSC 百工。撤下不影响已安装的插件、companion、已有任务或已授权目录，也不会自动迁移任务、配置或授权。

以下为 `hermes-engineering-bridge` **0.3.0** 的旧版指南，许可证 **MIT**。

## 安装后提供什么

- Hermes x DFSC 状态入口：在支持 `agent-bridge-v1` 的 DFSC 构建中，顶栏图标先展开轻量 Agent 状态面板，不切换当前聊天。
- 小面板展示本次检查的身份与首批最多 5 项任务，打开或手动刷新时更新，不是实时在线状态；再次点击、Escape 或点击外部收起。
- 只读连接页：用户主动选择本机 profile 后，展示身份目录、companion 配置、Bridge 连接和授权目录四步检查；令牌不进入页面。配置存在不证明 companion 已启用或加载。
- 四页随包指南：开始使用、连接准备、第一项任务、排查问题；无须先打开私有仓库阅读入门内容。
- `hermes-engineering-evidence` 技能与 `hermes-bridge-help` 帮助命令。
- 插件自带图标与更新记录。

旧宿主仍可加载原有资源，不会因为安装插件自动获得新界面。新工作台须使用支持
连接协议的新客户端；相同 `0.6.0` 版本号不证明已有此适配，不声称已发布安装包均支持。
目标平台为 macOS Apple Silicon 和 Windows x64。

**入口出现不代表已连接。只读核验成功也不代表 companion 已加载或可以派工。**
DFSC 宿主 PR #225 已合入通用本机委托入口，但旧安装包不会因安装市场资源自动获得接口。
仍需取得明确包含 `dfsc-external-v1` 的构建，以及独立安装、启用并重载的
Hermes x DFSC companion 0.2.0、使用者自己的 Hermes 与模型环境。
companion 是本项目维护的 Hermes 侧插件，不是 Hermes 官方组件。
同号 `0.6.0` 不能证明所需接口已包含；本市场不分发宿主安装器或 companion，
也不声明本轮源码已成为公开发行版。

新增通用模式不依赖飞书：在本机明确授权目录后，通过原生 Ask 会话派工，
需要的工具审批仍由本机用户处理，不开放远程审批。旧 DFSC Hermes 专版模式
继续使用原协议及飞书工程授权，不会自动切换或降级；不要混用两种模式的配对文件。

## 已安装用户的配套指南

点击 Hermes 顶栏图标查看状态；从「打开完整工作台」进入「连接」，
选择、更换或忘记本机 profile。缺少组件时按四步卡片进入对应随包指南。
旧宿主在插件详情阅读“开始使用”；技能与命令的生效按宿主提示重载会话。
入门指南位于资源包的 `docs/START.md` 等文件，展示清单明确引用，不依赖被市场覆盖的 README。

工程桥项目单独维护：

- [项目与完整组件说明](https://github.com/7oMB2006/hermes-engineering-bridge)
- [配套安装、配对、重载及卸载指南](https://github.com/7oMB2006/hermes-engineering-bridge/blob/main/INSTALL.txt)

配套项目的可访问性以 GitHub 和维护者提供的渠道为准。无法打开时，应向维护者取得受支持宿主和 companion，
不要反复安装资源或使用不明来源的替代包。社区市场没有 companion 安装目录或
宿主安装器，不能用复制资源目录代替配套安装。
通用本机模式的准备顺序是：

1. 在支持构建的「远程访问 → 接入渠道 → 外部 Agent」开启本机接入，为一个空练习项目授权。
2. 复制该连接的非秘密配置路径，在 Hermes 自己的 Python 环境中按随包「连接准备」安装 companion；不手写令牌，也不使用旧模式的 `--pair`。
3. 由你或管理员启用并重载目标 Hermes profile，回到本插件选择身份目录并重新检查。
4. 按「第一项任务」只提交一个练习任务，再核对 DFSC 原生会话、所需本机审批及实际结果。

本市场资源本身不增加模型请求、自动安装或权限。
选择 profile 后，宿主仅检查 `config.yaml` 标记并读取 `dfsc-bridge/config.json`
及其显式 `bridgeRoot` 中对应身份的 `model.json`，不读取 YAML 内容、`human.json` 或 `.env`。
连接面板只列出首批 50 条中符合身份与真实目录交集的最多 20 项，不提供审批或任务控制。
通用宿主当前每页最多 20 项，状态面板仅展示首批状态，不提供回答摘要或翻页，
不能据此判断全部历史、工程正确性或用户验收。通用派工一任务一个新会话、单轮提交，
回答摘要仅当前 DFSC 进程保存，重启后仅保留回执，不回读旧会话。
忘记选择不修改原 profile 或配对文件；资源更新后需重新选择。
用户主动进行真实练习仍可能使用其现有模型或服务并产生对应费用。

## 停用与卸载

撤下后不再通过本市场提供安装或更新。卸载本资源条目只移除指南、
入口声明、技能和命令等资源。

停用完整工程桥按配套项目指南分别处理宿主接入、Hermes 插件与智能体登记。资源卸载不会撤销身份权限或停止正在执行的工程。

## 来源与验证范围

旧版资源来自 [7oMB2006/hermes-engineering-bridge 固定提交](https://github.com/7oMB2006/hermes-engineering-bridge/tree/df523a05e45355d43b911cdb78c163a7a120b1dd/plugins/hermes-engineering-bridge)。
历史清单和文件哈希见[撤下前的市场快照](https://github.com/7oMB2006/dfsc-community-plugins/tree/95783284280e833976bfcffa4efa21002fc9894c)及其[锁文件](https://github.com/7oMB2006/dfsc-community-plugins/blob/95783284280e833976bfcffa4efa21002fc9894c/registry.lock.json)。

0.3.0 的资源结构、固定只读协议、受限指南引用、已确认图标及未新增执行入口有自动化检查。
完整宿主和 companion 的既有验证不等于新入口已在所有已发布宿主可用，
也不代表新用户机器已完成安装、真实飞书新委托或连续过夜运行。
