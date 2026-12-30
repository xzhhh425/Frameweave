"""Fetch only pinned model files. No media or prompts are sent to the network."""

import hashlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "Xenova/chinese-clip-vit-base-patch16"
REVISION = "f26904860903e70e050b8f48255e5f48401816e9"
FILES = {
    "onnx/model_quantized.onnx": "a2c2849329eafb24100acec5a9421a39f8cb445296444c5c98855b69e5e7a751",
    "tokenizer.json": "7dfbf1966ebf99d471c3796e9b457329d2b2182b817e144f1e904b957745c839",
}


DIRECTOR_REPO = "mlx-community/Qwen3.5-0.8B-4bit"
DIRECTOR_REVISION = "da28692b5f139cb0ec58a356b437486b7dac7462"
DIRECTOR_FILES = {
    "chat_template.jinja": "273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80",
    "config.json": "ba7770da23eae5ebd6827571f086e331956b33f4442a9e876fb4aa10969a6772",
    "model.safetensors": "f5a0d9dd3efa73510542a8023d610ff26be2b4b020d181cfc4bedaa1fcc5dd9e",
    "model.safetensors.index.json": "6e48f2fa5d6f033a6d77bf833abfa9698ca24d1715ecea4c67447bcfaee44650",
    "preprocessor_config.json": "27225450ac9c6529872ee1924fcb0962ff5634834f817040f444118116f4e516",
    "processor_config.json": "14932921ca485d458a04dafd8069fbb0a4505622a48208d19ed247115801385b",
    "tokenizer.json": "87a7830d63fcf43bf241c3c5242e96e62dd3fdc29224ca26fed8ea333db72de4",
    "tokenizer_config.json": "e98f1901ac6f0adff67b1d540bfa0c36ac1a0cf59eb72ed78146ef89aafa1182",
    "video_preprocessor_config.json": "7768af27c1fafa9cc9011c1dc20067e03f8915e03b63504550e11d5066986d13",
    "vocab.json": "ce99b4cb2983d118806ce0a8b777a35b093e2000a503ebde25853284c9dfa003",
}


def digest(path: Path) -> str:
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def prepare(folder: Path, repo: str, revision: str, files: dict[str, str]) -> None:
    folder.mkdir(exist_ok=True, parents=True)
    for name, sha in files.items():
        target = folder / Path(name).name
        if target.is_file() and digest(target) == sha:
            continue
        print(f"正在下载本地模型 {name} …", flush=True)
        if not shutil.which("curl"):
            sys.exit("缺少 curl。请安装 curl，或按 README 放入模型文件。")
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            partial = Path(tmp) / target.name
            url = f"https://huggingface.co/{repo}/resolve/{revision}/{name}"
            subprocess.run(
                [
                    "curl",
                    "--fail",
                    "--location",
                    "--retry",
                    "3",
                    "--connect-timeout",
                    "20",
                    "--progress-bar",
                    "-o",
                    str(partial),
                    url,
                ],
                check=True,
            )
            if digest(partial) != sha:
                sys.exit(f"{name} 校验失败，请重新下载。")
            partial.replace(target)


if __name__ == "__main__":
    prepare(ROOT / "models", REPO, REVISION, FILES)
    if "--director" in sys.argv:
        prepare(ROOT / "models" / "director", DIRECTOR_REPO, DIRECTOR_REVISION, DIRECTOR_FILES)
