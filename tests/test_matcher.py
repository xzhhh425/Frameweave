import numpy as np
import pytest
from pydantic import ValidationError

from app.director import parse_phrases
from app.domain import Clip, Document, EditError, Match, NewProject, uid
from app.index import _cuts, _sample_times
from app.matcher import assign, match
from app.store import REELS, STORY, Store


def test_assignment_reserves_a_unique_best_window_for_the_prompt_that_needs_it():
    # A greedy search would give both prompts the first window.
    assert assign(np.array([[0.52, 0.51], [0.51, 0.28]])) == [1, 0]
    assert assign(np.array([[0.52, 0.29], [0.51, 0.28]])) == [0, 0]
    assert assign(np.array([[0.48], [0.46], [0.51]])) == [0, 0, 0]


def test_cut_detection_keeps_stronger_adjacent_boundary_and_samples_each_shot():
    log = b"\n".join(
        f"lavfi.scd.score: {score}, lavfi.scd.time: {t}".encode()
        for t, score in [(0.2, 20), (1, 12), (1.1, 24), (1.2, 16), (2, 22), (2.9, 50)]
    )
    assert _cuts(log, 90) == [0, 33, 60, 90]
    assert _sample_times([0, 6]) == [0]
    cuts = [0, 17, 32, 52, 200, 219]
    samples = _sample_times(cuts)
    assert samples == sorted(set(samples))
    assert all(s % 10 == 0 for s in samples)
    for left, right in zip(cuts, cuts[1:], strict=False):
        assert any(left <= s < right for s in samples)


def test_real_model_ignores_filenames_and_respects_reverse_story_and_scene_cuts(tmp_path):
    project = Store(tmp_path).create(NewProject(name="逆序", demo=True))
    folder = tmp_path / project.id
    ids = [m.id for m in project.media]
    assert [c.media for c in project.doc.clips] == ids
    for i, item in enumerate(project.media):
        item.name = list(REELS.values())[-1 - i]
    request = Match(queries=STORY[::-1], frames=120)
    assembled = match(folder, project.media, request)
    assert [c.media for c in assembled["clips"]] == ids[::-1]
    for alternatives in assembled["alternatives"]:
        for clip in alternatives:
            with np.load(folder / clip.media / "index.npz") as index:
                cuts = index["cuts"]
                assert not ((cuts > clip.start) & (cuts < clip.end)).any()
                assert 0 <= clip.start < clip.end <= cuts[-1]
    absent = Match(queries=["一碗牛肉面", "雪地里的小狗", "森林里的鹿"], frames=120)
    assert all(c.warning == "weak" for c in match(folder, project.media, absent)["clips"])


def test_reuse_and_shortage_are_labelled(tmp_path):
    project = Store(tmp_path).create(NewProject(name="不足", demo=True))
    folder = tmp_path / project.id
    request = Match(queries=["蓝色面包车"] * 2, frames=360)
    clips = match(folder, [project.media[1]], request)["clips"]
    assert clips[0].warning == "short"
    assert clips[1].warning == "reuse"
    assert clips[0].id != clips[1].id
    assert clips[0].start == clips[1].start


def test_parse_phrases_uses_plain_text_only_and_preserves_explicit_order():
    assert parse_phrases('["大海","公路","山峰"]', "山峰，公路，大海") == ["山峰", "公路", "大海"]
    assert parse_phrases('["夕阳","冲浪"]', "冲浪，用夕阳收尾") == ["冲浪", "夕阳"]
    assert parse_phrases('["公路","山峰"]', "大海开头，公路，山峰，最后是夕阳") == [
        "大海",
        "公路",
        "山峰",
        "夕阳",
    ]
    assert parse_phrases('[{"media": "虚构", "start": 100}]', "雨夜，霓虹灯") == ["雨夜", "霓虹灯"]
    assert parse_phrases('["小狗",null,1,"","小狗"]', "小狗") == ["小狗"]
    assert parse_phrases("bad json", "甲，乙，丙，丁，戊，己，庚") == [
        "甲",
        "乙",
        "丙",
        "丁",
        "戊",
        "庚",
    ]
    with pytest.raises(EditError):
        parse_phrases("", "，，")


def test_timeline_rejects_invalid_inpoints_and_unknown_sources():
    cid = uid()
    for start, end in [(-1, 10), (10, 10), (1, 6)]:
        with pytest.raises(ValidationError):
            Clip(media=cid, start=start, end=end, query="画面")
    clip = Clip(media=cid, start=0, end=6, query="画面")
    with pytest.raises(EditError):
        Document(name="测试", clips=[clip]).check([])
