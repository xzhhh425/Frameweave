"""Local, optional visual-language assistant. No generated source IDs or timecodes."""

import json
import os
import re
import subprocess
import sys
from importlib.util import find_spec
from pathlib import Path

from .domain import FPS, Brief, EditError, Match, Project
from .encoder import ROOT
from .ffmpeg import read_frame
from .matcher import match

DIRECTORY = ROOT / "models" / "director"


def available() -> bool:
    required = ["config.json", "model.safetensors", "tokenizer.json", "preprocessor_config.json"]
    return (
        not os.getenv("FRAMEWEAVE_NO_DIRECTOR")
        and all((DIRECTORY / f).is_file() for f in required)
        and find_spec("mlx_vlm") is not None
    )


def parse_phrases(raw: str, idea: str) -> list[str]:
    """Keep model output as short, editable queries. Fall back to the user's clauses."""
    array = re.search(r"\[[^\[\]]*\]", raw)
    try:
        phrases = json.loads(array[0]) if array else []
    except json.JSONDecodeError:
        phrases = []
    phrases = list(
        dict.fromkeys(s.strip() for s in phrases if isinstance(s, str) and 1 <= len(s.strip()) <= 40)
    )
    clauses = [s.strip() for s in re.split(r"[，。；;、,\n！!？?]+", idea) if s.strip()]
    if not phrases:
        phrases = [s[:120] for s in clauses]
    if not phrases:
        raise EditError("请用具体的景物或动作描述这条短片。")

    # If every phrase comes verbatim from the brief, retain the author's order.
    if all(phrase in idea for phrase in phrases):
        phrases.sort(key=idea.index)
    for clause in clauses:
        opening = re.search(r"开头|开场|开篇", clause)
        closing = re.search(r"结尾|收尾|结局|最后|落幕", clause)
        if not opening and not closing:
            continue
        terms = re.sub(r"开头|开场|开篇|结尾|收尾|结局|最后|落幕|给我|想要|画面", "", clause)
        terms = re.sub(r"^(?:用|以|是|把|让|一个|来)+|(?:作为|做|作)$", "", terms.strip())
        if not terms:
            continue
        nearest = max(phrases, key=lambda p: len(set(terms) & set(p)))
        if len(set(terms) & set(nearest)) >= min(len(set(terms)), 2):
            phrases.remove(nearest)
        else:
            nearest = terms[:40]
        if closing:
            phrases.append(nearest)
        else:
            phrases.insert(0, nearest)
    return phrases if len(phrases) <= 6 else phrases[:5] + phrases[-1:]


def _send(**values):
    print(json.dumps(values, ensure_ascii=False), flush=True)


def direct(folder: Path, request: Brief) -> dict:
    from mlx_vlm import generate, load
    from mlx_vlm.prompt_utils import apply_chat_template

    project = Project.model_validate_json((folder / "project.json").read_text())
    model, processor = load(str(DIRECTORY), trust_remote_code=False)

    def respond(prompt: str, image=None, tokens=64):
        full = apply_chat_template(
            processor, model.config, prompt, num_images=int(image is not None), enable_thinking=False
        )
        reply = generate(
            model,
            processor,
            prompt=full,
            image=image,
            max_tokens=tokens,
            temperature=0.0,
            repetition_penalty=1.16,
            verbose=False,
        )
        return reply.text.strip()

    _send(progress=0.2, stage="理解剪辑意图")
    idea = request.idea
    raw = respond(
        f"创作意图：「{idea}」。\n按原文顺序提取可以用来搜索视频素材的画面短语。"
        "输出一个由3到6个视觉短语构成的 JSON 字符串数组，保留所有具体事物和动作，"
        "每个短语最多10个字。直接输出数组，不写解释。",
        tokens=96,
    )
    phrases = parse_phrases(raw, idea)
    _send(progress=0.35, stage="查找原片中的画面")
    query = Match(queries=phrases, frames=request.seconds * FPS, excluded=request.excluded)
    clips = match(folder, project.media, query)["clips"]
    project.doc.model_copy(update={"clips": clips}).check(project.media)
    shots = []
    for i, clip in enumerate(clips):
        _send(progress=0.46 + i / len(clips) * 0.53, stage=f"核对候选画面 {i + 1} / {len(clips)}")
        frame = read_frame(
            folder / clip.media / "preview.mp4",
            (clip.start + clip.end) // 2,
            scale="scale=384:384:force_original_aspect_ratio=decrease",
        )
        # Caption the actual selected frame independently. Do not feed the brief
        # into the captioner, so it cannot simply echo an unsupported prompt.
        caption = respond(
            "用一句简短的中文描述这张图片里最突出的景物或人物动作。限18个字，具体客观，不要形容词，不要解释。",
            frame,
            tokens=40,
        )
        # A high retrieval score can just mean a similar setting. Flag an
        # unsupported detail for human review, never remove the candidate.
        if clip.warning in (None, "short"):
            answer = respond(
                f"Is this exact subject or action clearly visible: {clip.query}? "
                "Do not infer actions from objects. Answer Yes or No only.",
                frame,
                tokens=6,
            )
            if not re.match(r"^\**yes\b", answer, re.IGNORECASE):
                clip.warning = "review"
        shots.append({"clip": clip.model_dump(), "caption": caption.strip("。\n ")[:60]})
    return {"idea": idea, "seconds": request.seconds, "excluded": request.excluded, "shots": shots}


def plan(folder: Path, request: Brief, progress) -> dict:
    """Keep the Metal runtime in a short-lived child. Release its memory after planning."""
    progress(0.05, "加载本地视觉语言模型")
    env = dict(
        os.environ,
        HF_HUB_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        TRANSFORMERS_OFFLINE="1",
        TOKENIZERS_PARALLELISM="false",
    )
    command = [sys.executable, "-u", "-m", "app.director", str(folder.resolve())]
    with subprocess.Popen(
        command,
        cwd=ROOT,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    ) as proc:
        try:
            proc.stdin.write(request.model_dump_json())
            proc.stdin.close()
            result = None
            for line in proc.stdout:
                if not line.startswith("{"):
                    continue
                update = json.loads(line)
                if "error" in update:
                    raise EditError(update["error"])
                if "progress" in update:
                    progress(update["progress"], update["stage"])
                if "result" in update:
                    result = update["result"]
            if proc.wait() or not result:
                raise EditError("本机编导模型未能完成分析，可以改用逐行脚本。")
            return result
        finally:
            if proc.poll() is None:
                proc.kill()


if __name__ == "__main__":
    try:
        _send(result=direct(Path(sys.argv[1]), Brief.model_validate_json(sys.stdin.read())))
    except EditError as exc:
        _send(error=str(exc))
