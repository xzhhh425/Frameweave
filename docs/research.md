# 为什么选择本地 AI 初剪

调研截止 2026 年 12 月 30 日，北京时间。

**我的判断是，到 2028 年底，能在个人电脑上读懂私有素材、交出可修改初剪并指回每个原片时间点的助手，有机会成为消费级剪辑软件的常见入口。** 我选择先做中文旅行、生活和活动记录短片。它们有一个反复出现的问题，拍摄者记得自己拍过什么，却要逐条拖动进度条才能把镜头找齐。

## 三条值得下注的技术路线

| 方向 | 已有研究和能力 | 今天可以做什么 | 取舍 |
| --- | --- | --- | --- |
| 端侧视频分割和持续跟踪 | [EdgeTAM，CVPR 2025](https://openaccess.thecvf.com/content/CVPR2025/papers/Zhou_EdgeTAM_On-Device_Track_Anything_Model_CVPR_2025_paper.pdf) 报告了 iPhone 15 Pro Max 上每秒 16 帧的设备端分割与追踪 | 点一次选定主体，跨帧抠像或局部打码 | 一旦遮挡或多人交错导致跟丢，用户必须逐帧复查。对“找出拍过的几个时刻”帮助有限。 |
| 用多种线索提取特定声音 | [SAM Audio，ICML 2026](https://proceedings.mlr.press/v306/shi26u.html) 可用文本、视觉区域和时间位置提示声源分离 | 从嘈杂素材中提取想保留的声音 | 适合采访、演出和现场录音。漏音与失真需要仔细试听，本次更希望先解决素材选择。 |
| 多模态检索、分镜分配和复核 | [WorldMM，CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/papers/Yeo_WorldMM_Dynamic_Multimodal_Memory_Agent_for_Long_Video_Reasoning_CVPR_2026_paper.pdf) 研究多种视频记忆。[Video Harness，2026 年 12 月修订的预印本](https://arxiv.org/abs/2611.39366) 研究先编排叙事再结合视觉证据、时间和复用约束选镜 | 在本地把私有原片整理成可检查、可修改、可直接导出的粗剪 | **选中。** 用户可以立刻播放每条建议，错误通常只需更换一个镜头。全程不必把未发布素材交给外部推理服务。 |

硬件数字来自对应论文，不能当作帧序的实测速度。技术路线的比较依据是用户收益、当前交付可行性和误判后的修正成本。

## 市场信号与仍待解决的问题

- 2026 年 12 月 1 日，[Google Photos 介绍 Video Maker](https://blog.google/products-and-platforms/products/photos/google-photos-video-maker/)，可按描述找出相关照片和视频供用户选择。Adobe 的 [Firefly Quick Cut](https://helpx.adobe.com/firefly/web/firefly-video-editor/create-quick-cut/quick-cut-overview.html) 也可根据用户素材和要求生成初稿。[Premiere 的 AI 助手](https://helpx.adobe.com/id_id/premiere/desktop/premiere-ai-assistant/overview.html) 已能用自然语言组织素材和修改时间线。这些产品说明自动初剪本身已经出现。
- 现有能力仍有边界。Adobe 的 [Premiere 媒体智能视觉搜索说明](https://helpx.adobe.com/premiere/desktop/organize-media/file-organization/search-for-media-using-ai-powered-media-intelligence.html) 对该项功能列出英语查询和快速动作识别方面的限制。这一限制只针对该页面描述的视觉搜索功能。对中文用户，能否直接输入口语、核对原片和局部重选，都直接影响日常使用。
- [长视频时间定位研究，2026 年预印本](https://arxiv.org/abs/2606.12300) 在其小时级基准上发现，找到相关时段是主要难点。帧序借鉴了先建索引再局部读取的思路。该论文的结果不能用来推断本项目在小时级素材上的表现。
- [EditDuet](https://research.adobe.com/publication/editduet-a-multi-agent-system-for-video-non-linear-editing/) 研究剪辑与复核分工。[Timeline-Bench，2026 年预印本](https://arxiv.org/abs/2609.35143) 让系统提交成片，论文中最强方案仅通过 56 项任务中的 15 项。剪辑审美、叙事和动作连续性仍很难靠自动检查保证，所以本版本让人保留最后决定权。

没有可靠的公开数据能证明“全本机、中文、逐镜核对、可逆编辑”这一组合的市场渗透率。我把它视为仍在早期的组合，判断依据是大厂开始验证交互方式、端侧模型已可运行，以及本机试验中纠错成本可控。若到 2028 年底，多款主流创作工具仍无法在离线状态下从私有原片生成可回溯的时间线，或用户主要依赖云端托管，那么这项预测就需要下调。

## 为什么今天就能交付

1. **先把素材变成可以查询的时间段。** FFmpeg 生成 30 fps 预览，检测突变切点。在每个片段内平均约每秒取一帧，通过 [Chinese-CLIP](https://huggingface.co/OFA-Sys/chinese-clip-vit-base-patch16) 的[量化 ONNX 版本](https://huggingface.co/Xenova/chinese-clip-vit-base-patch16) 得到 512 维向量。这个检索基座已较成熟。文件名不参与打分。
2. **把创意变成可以搜索的画面。** Apple 芯片上的 [Qwen3.5-0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B) 使用 [MLX 4 位量化权重](https://huggingface.co/mlx-community/Qwen3.5-0.8B-4bit)，只生成中文短语。返回内容无法解析时会按用户原句分段。用户也可以直接逐行指定分镜。
3. **同时考虑所有镜头。** 在切点之间划分互不重叠的时间区间。每个候选按覆盖时长加权均值的 70% 和峰值的 30% 打分，短镜头有额外扣分。线性分配算法尽量避免重复。当其他候选明显更差时，允许付出 0.045 的分值代价重复使用最佳候选。低于 0.39 标成弱匹配。这些是当前模型的经验参数，分数不能解释成概率。
4. **重新读取候选画面。** 一句话模式从预览中解码选段中间帧，先在不提供原始文案的情况下生成画面描述，再单独核对检索短语。模型无法肯定时标注“画面存疑”。弱匹配、存疑和重复片段默认不勾选。每条都可以播放、调入出点、重新搜索。逐行脚本模式直接上时间线，省去编导推理，保留匹配提醒和撤销。
5. **让中文描述参与取景。** 横片转竖片时，选段正确也可能把主体裁掉。点「AI 取景」后，在镜头 16%、50%、84% 的位置读三帧，在待裁方向上依次遮挡九个区域，比较遮挡前后文字和画面的相似度。若挡住某处导致相似度下降较多，便给该位置更高权重。最后求出一个固定取景位置供用户微调。这是对已有模型的遮挡分析，没有额外训练检测器。
6. **用原片渲染。** 起止点来自已建索引并经过范围验证。导出时从用户导入的原片副本逐段解码，渲染前后校验画幅和帧数。示例使用随程序提供的 720p 剪辑素材。镜头清单记录每个片段来自哪个文件、哪一段以及取景的位置。

设计借鉴了上述研究中的不同思路。这里没有复现论文整套系统，也没有联网检索素材、生成新画面或自动判断整个故事的好坏。实际效果和错误示例见[验收记录](validation.md)。
