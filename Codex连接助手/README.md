# Codex 连接助手

Windows 连接检测和恢复小工具。通过当前网络检查 chatgpt.com 的连接质量，并在授权后针对受支持的 NoDramaVPN 版本尝试自动恢复。运行记录保存在本机。

## 下载与使用

1. 从 [Releases](https://github.com/toreverse1-dotcom/-/releases?q=codex-connection) 下载 `codex-connection-assistant-版本号.zip`。
2. 完整解压，阅读 [使用前必读](使用前必读.txt) 和 [Codex 断线排查与恢复说明](Codex%20断线排查与恢复说明.html)。
3. 在 Windows 10 / 11 x64 上运行解压后的 EXE，需要 .NET Framework 4.8。自动恢复功能需要说明中列明的 NoDramaVPN 版本和相应授权。

## 开发与测试

`source/` 包含 C#、WPF 布局、图标和本机测试。自动构建使用 Windows 自带的 .NET Framework 编译器。从仓库根目录运行：

```powershell
./scripts/build-assistant.ps1 -OutputDirectory build
python -X utf8 scripts/package.py codex-connection --output dist --executable 'build/Codex 连接助手.exe'
```

云端运行离线逻辑和模拟恢复测试，同时正式编译程序。实际 VPN 连接、切线和界面验证需要在安装了受支持 NoDramaVPN 的 Windows 环境中完成。正式版本以 `source/App.cs` 的 `AssemblyVersion` 前三段为准。
