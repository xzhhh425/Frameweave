# 模型、音乐与影像来源

## 运行模型

| 功能 | 模型 | 本地文件 |
| --- | --- | --- |
| 中文和画面检索 | [OFA-Sys Chinese-CLIP ViT-B/16](https://huggingface.co/OFA-Sys/chinese-clip-vit-base-patch16)，使用 [Xenova 的 ONNX 转换](https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/tree/f26904860903e70e050b8f48255e5f48401816e9) | `models/model_quantized.onnx` 和 `models/tokenizer.json` |
| 创意拆解、画面描述、辅助复核 | [Qwen3.5-0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B)，使用 [MLX Community 4 位量化版](https://huggingface.co/mlx-community/Qwen3.5-0.8B-4bit/tree/da28692b5f139cb0ec58a356b437486b7dac7462) | `models/director/` |

模型在本机使用。源码包通过[准备脚本](../scripts/prepare_model.py)按固定版本下载，脚本列出了各文件的 SHA-256 校验值。权重及其使用条件以发布方页面为准。Python 和界面依赖版本分别记录在 [uv.lock](../uv.lock) 和 [package-lock.json](../ui/package-lock.json)。

## 示例工程「逐浪海岸」

视频选段来自 Pexels。按[素材许可页面](https://www.pexels.com/license/)标示来源，以下链接指向每个作者的原始页面。将所选片段截短、统一尺寸与帧率、调整色彩，移除全部原声，组合成 6 个用于编辑体验的多镜头文件。作者没有参与产品制作或为产品背书。

| 工程内的名称 | 来源，按出现顺序 |
| --- | --- |
| 山海航拍 | [Felipe David · 15462307](https://www.pexels.com/video/aerial-view-of-the-ocean-and-mountains-15462307/)、[Felipe David · 15462304](https://www.pexels.com/video/aerial-view-of-the-ocean-and-waves-crashing-on-the-rocks-15462304/) |
| 沿海公路 | [RDNE Stock project · 8230497](https://www.pexels.com/video/a-camper-van-on-the-road-8230497/)、[Kenan Turguç · 29525845](https://www.pexels.com/video/aerial-view-of-scenic-coastal-road-at-sunset-29525845/) |
| 走向海滩 | [Taryn Elliott · 8677886](https://www.pexels.com/video/a-man-walking-on-the-beach-while-carrying-his-surfboard-8677886/) 的两个不同时段 |
| 碧海逐浪 | [Jess Loiterton · 7498731](https://www.pexels.com/video/surfer-riding-a-wave-7498731/)、[Jess Loiterton · 9259171](https://www.pexels.com/video/top-view-of-a-woman-surfing-on-a-beach-9259171/) |
| 浪尖滑行 | [Kindel Media · 7425581](https://www.pexels.com/video/a-man-surfing-on-the-waves-7425581/)、[Lachlan Ross · 8775726](https://www.pexels.com/video/a-man-surfing-the-waves-of-the-sea-8775726/) |
| 落日余晖 | [8Percent Media · 36146021](https://www.pexels.com/video/surfer-at-sunset-on-tranquil-beach-36146021/)、[Mavi Yeşil · 27778474](https://www.pexels.com/video/a-boat-sailing-in-the-ocean-at-sunset-27778474/)、[Jacob Swing · 18322074](https://www.pexels.com/video/silhouette-palm-trees-at-sunset-18322074/) |

配乐 **Coastline** 是为本项目用 Sound 生成的 24 秒原创器乐。示例默认以 80% 音量混入，新建空白工程默认关闭。波形采样来自随程序提供的音轨。

## 额外验证视频

用于空白工程验证的四个片段分别来自 [K · 5473758](https://www.pexels.com/video/two-pet-dogs-running-in-a-grass-field-5473758/)、[Phillip Dillow · 9424214](https://www.pexels.com/video/close-up-of-coffee-being-poured-into-a-cup-9424214/)、[Altaf Shah · 9357930](https://www.pexels.com/video/time-lapse-of-a-city-at-night-9357930/) 和 [Oskar Gross · 35543585](https://www.pexels.com/video/aerial-view-of-snow-covered-alpine-mountains-35543585/)。它们不在示例素材库里。测试文件用固定频率测试音核对音轨，截图只展示核对分镜的过程。

预构建界面使用的开源组件及相应许可见[第三方声明](third-party-notices.txt)。
