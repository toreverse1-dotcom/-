# 课伴 · 连续学习助手

Chrome 和 Microsoft Edge 的 Manifest V3 扩展。可协助连续播放、翻阅课件、处理课程任务和排查播放卡顿，并在本机保留学习与排查记录。

## 安装

1. 从 [Releases](https://github.com/toreverse1-dotcom/-/releases?q=kuban) 下载最新课伴 ZIP。
2. 解压到固定文件夹，在 `edge://extensions` 或 `chrome://extensions` 开启开发者模式。
3. 点击加载解压缩的扩展，选择压缩包内的 `extension` 文件夹。

完整功能、权限、升级及模型配置说明见 [安装与试用](安装与试用.md)。使用时请自行确认课程平台的规则。

## 开发与测试

源码位于 `extension/`，测试位于 `tests/`。从仓库根目录运行：

```bash
node --test 课伴/tests/*.test.mjs
python -m pip install playwright==1.56.0
python -X utf8 课伴/tests/edge_smoke.py
```

浏览器测试使用模拟课程和本机 Edge。正式版本以 `extension/manifest.json` 中的版本号为准，发布标签为 `kuban-v<版本号>`。
