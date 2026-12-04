"""Эталон физики событий для тестов сцены: планы по учебным версиям каждого дела.

Сцена (web/src/scene/reenact.ts) берёт механизм, фазы и тайминги из ответа /api/cases/{id}/physics.
Её тесты работают без сервера, поэтому читают тот же ответ из cases/<дело>/fixtures/physics.json.
Файл пересобирается этой командой; tests/test_physics.py проверяет, что он не устарел.

    python tools/physics_fixture.py            # пересобрать оба дела
    python tools/physics_fixture.py --check    # только проверить
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.rules.events import build_report  # noqa: E402
from contracts import Hypothesis, load_case  # noqa: E402

CASES = ("lab-305", "stairs-02")


def render(case_id: str) -> str:
    case = load_case(ROOT / "cases" / case_id / "case.json")
    raw = json.loads((ROOT / "cases" / case_id / "fixtures" / "hypotheses.json").read_text(encoding="utf-8"))
    hyps = [Hypothesis.model_validate(h) for h in raw["hypotheses"]]
    report = build_report(case, hyps)
    body = {"_comment": "Сгенерировано: python tools/physics_fixture.py. Ответ /physics для учебных версий; руками не править.",
            **report.model_dump(mode="json", by_alias=True)}
    return json.dumps(body, ensure_ascii=False, indent=1) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="не писать, только сверить")
    args = ap.parse_args()
    stale = []
    for cid in CASES:
        path = ROOT / "cases" / cid / "fixtures" / "physics.json"
        text = render(cid)
        if args.check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                stale.append(cid)
        else:
            path.write_text(text, encoding="utf-8")
            print(f"записан {path.relative_to(ROOT)}")
    if stale:
        print("устарел эталон физики:", ", ".join(stale), "— запустите python tools/physics_fixture.py")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
