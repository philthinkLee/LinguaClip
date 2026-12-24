# LinguaClip Lab 测试指南

测试版整合 main 的 0.14.0 与 dev 的移动 Web 功能。App 名为 LinguaClip Lab，标识符为 com.linguaclip.lab，媒体目录是 ~/Movies/LinguaClip Lab，模型目录位于 ~/Library/Application Support/com.linguaclip.lab/whisper。首次运行需要重新配置，不会自动导入原版的密钥和学习库。建议用一份短视频副本进行测试。

## 先试播放

1. 导入一段英文音视频，优先用有单词时间戳的转录。只有句级 SRT 时，单词位置会标记为估算。
2. 进入精听或先读字幕。点一个词，或按 Option + 左右方向键选词。试试同一句中第二次出现的词。连续按四次 R，等每次播放完成。前三遍听素材原声，第四遍听标准音。Shift + R 连播原声，T 直接听标准音。无原声时会尝试标准音。
3. 拖选短语，Enter 从此处继续，Shift + Enter 从句首听，Shift + L 只听选段，L 循环。方括号键微调起点 100 毫秒，加 Shift 调整 500 毫秒，也可以在起点栏输入秒数。整句提前 200 毫秒，不更改字幕时间。
4. 在设置的复习卡片页找到「查词与精听」，可以调整次数、语速、连播间隔、自动播放和联想数量。在快捷键设置的「查词」「精准播放」页改键。

## AI 联想与文件转录

- 在 AI 设置配置查词模型。默认自动联想可能产生调用费用，可先关闭自动生成。查 brief 或 term，按 A 显示或收起联想，Shift + A 重新请求。上下键选关联词，R 听选中词。模型收到查询词及上下文句，结果仅供学习参考。
- 在导入与转录中选「OpenAI / 兼容接口」。可使用单独凭据，也可关联已保存的 OpenAI 或自定义 AI 配置。转录模型单独指定，聊天模型不能直接替代语音模型。Lab 版 AI 和转录密钥通过 macOS 钥匙串保存，不随普通配置导出。
- 用不超过 1 MiB、包含清晰人声的 WAV、MP3 或 M4A 做一次兼容测试。该操作会上传所选音频且可能计费。普通兼容模型需支持 /audio/transcriptions、verbose_json 和分段时间戳。gpt-transcribe、gpt-4o-transcribe 和 gpt-4o-mini-transcribe 只返回文本，按约 15 秒的音频切片估时，每小时约 240 次请求，注意费用和限流。gpt-4o-transcribe-diarize 使用分段时间戳。需要真实单词时间戳时选择支持该能力的模型，例如 whisper-1。确认后导入完整素材，不要同时指定已有字幕，否则将沿用现成字幕。
- 原有移动 Web 用 npm run build:mobile 构建，部署仍需 Python 服务。桌面文件转录不经过 tx-cloud。未实现仅有纯文本的模型与本地强制对齐混合处理。

## 重建

运行 npm ci 和 bash scripts/build-lab.sh，输出到 src-tauri/target/lab/release/bundle/macos/。不要用 npm run release，它会触发原项目的覆盖安装脚本。开发验证使用 npm run check 和 cd src-tauri 后的 cargo test --lib。测试包为本机临时签名，未公证。
