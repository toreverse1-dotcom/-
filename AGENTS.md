# 两个项目的维护约定

正式版本更新包括源码修改、测试、版本号、使用说明、推送与 Release 验证。用户要求草稿或仅本地试验时按其要求执行。

- 课伴：版本取自 `课伴/extension/manifest.json`，运行 Node.js 单元测试与 Edge 模拟课程测试，标签格式 `kuban-vX.Y.Z`。
- Codex 连接助手：版本取自 `Codex连接助手/source/App.cs` 的 `AssemblyVersion` 前三段，窗口与说明同步版本。运行 `scripts/build-assistant.ps1` 的离线测试与编译，实际 NoDramaVPN 功能与界面变动还须在适用的本机环境验证。标签格式 `codex-connection-vX.Y.Z`。
- 工作区原始项目分别位于 `课伴` 和正在维护的连接助手任务目录。若在原工作区维护，使用工作区 `工作区管理/GitHub发布.py` 及根目录 AGENTS.md 的发布规则同步，避免维护副本与原项目发生分歧。
- 此仓库的 GitHub Actions 对每个项目独立构建。正式版本使用对应 Git tag，提交消息具体说明改动。测试通过后，再核对 Actions 和 Releases 的发布状态与资产。已发布标签及安装包保持历史可追溯。
- 新增编译输入和测试时同步修改相关构建流程。公开仓库仅上传项目源码、测试、使用说明及安装包，个人配置、密钥、真实日志和生成缓存留在本机。

详细流程见 [维护与发布](维护与发布.md)。
