# 个人学习与试验项目

[![课伴 · 测试与发布](https://github.com/toreverse1-dotcom/-/actions/workflows/ku-ban.yml/badge.svg)](https://github.com/toreverse1-dotcom/-/actions/workflows/ku-ban.yml)
[![Codex 连接助手 · 测试与发布](https://github.com/toreverse1-dotcom/-/actions/workflows/codex-connection.yml/badge.svg)](https://github.com/toreverse1-dotcom/-/actions/workflows/codex-connection.yml)

这里维护两个用于个人学习和日常工作的工具。

| 项目 | 运行环境 | 主要功能 |
| --- | --- | --- |
| [课伴](课伴/) | Chrome / Edge | 连续播放课程、课件翻阅、本机学习记录和卡顿排查 |
| [Codex 连接助手](Codex连接助手/) | Windows 10 / 11 x64 | 连接检测、NoDramaVPN 恢复和本机诊断 |

## 下载与安装

请前往 [Releases](https://github.com/toreverse1-dotcom/-/releases)，根据发布标题选择对应项目的最新版本。每个正式版本附安装包及 SHA-256 校验文件，历史版本也可下载。

- 课伴：下载 `kuban-版本号.zip`。解压，在扩展管理页启用开发者模式，然后加载 `extension` 文件夹。[详细说明](课伴/安装与试用.md)
- 连接助手：下载 `codex-connection-assistant-版本号.zip`。完整解压后阅读说明，再运行 EXE。[详细说明](Codex连接助手/README.md)

## 版本管理与自动发布

两个项目分别采用 `主.次.修订` 版本号。常规代码提交和 PR 会触发项目测试与构建，并保留可下载的 Actions 构建产物。正式发布使用独立 Git 标签。

| 项目 | 发布标签示例 |
| --- | --- |
| 课伴 | `kuban-v0.7.1` |
| Codex 连接助手 | `codex-connection-v2.1.0` |

标签必须与源码版本一致。GitHub Actions 只有在测试、构建及包校验成功后才发布对应的 Release。两种产品可以独立升级。

开发说明见 [维护与发布](维护与发布.md)，测试状态见 [Actions](https://github.com/toreverse1-dotcom/-/actions)。
