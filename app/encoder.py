"""Chinese CLIP, quantized ONNX. Text and frames share one embedding space."""

from functools import lru_cache
from pathlib import Path
from threading import Lock

import numpy as np
import onnxruntime as rt
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[1]
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)


class Encoder:
    def __init__(self, directory: Path):
        options = rt.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = rt.InferenceSession(
            str(directory / "model_quantized.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=52)
        self.tokenizer.enable_padding()
        self.run_options = rt.RunOptions()
        self.run_options.only_execute_path_to_fetches = True
        self.lock = Lock()

    def _features(self, name: str, tokens: list[str], pixels: np.ndarray) -> np.ndarray:
        batch = self.tokenizer.encode_batch(tokens)
        feed = {
            "input_ids": np.array([t.ids for t in batch], dtype=np.int64),
            "attention_mask": np.array([t.attention_mask for t in batch], dtype=np.int64),
            "pixel_values": pixels,
        }
        with self.lock:
            vectors = self.session.run([name], feed, self.run_options)[0]
        return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-8)

    def images(self, frames: list[np.ndarray]) -> np.ndarray:
        # The published processor resizes RGB to 224 by 224 without center cropping.
        pixels = (np.stack(frames).astype(np.float32) / 255 - MEAN) / STD
        return self._features("image_embeds", [""], pixels.transpose(0, 3, 1, 2).copy())

    def text(self, descriptions: list[str]) -> np.ndarray:
        return self._features("text_embeds", descriptions, np.zeros((1, 3, 224, 224), np.float32))


@lru_cache(maxsize=1)
def model() -> Encoder:
    return Encoder(ROOT / "models")
