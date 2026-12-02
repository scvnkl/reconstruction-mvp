#!/usr/bin/env python3
"""M4: разбор показаний на фразах, которых не видел автор промптов (eval/statements_holdout.jsonl).

    python eval/run_parser_eval.py                    # модель и режим из .env
    python eval/run_parser_eval.py --out eval/results/m4.json --include-examples

Для каждой фразы вызывается тот же parse_text, что и в приложении (со стражем), и результат сравнивается с эталоном:
верно — все эталонные утверждения найдены и лишних нет; «уточните» — часть утверждений ушла в unresolved или осталась
без времени, неверных нет; уверенная ошибка — есть утверждение, которого нет в эталоне. Главное число — доля уверенных ошибок.
Строки с "example": true — примеры формата, по умолчанию пропускаются.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.agents.eval_metrics import score_phrase, summarize  # noqa: E402
from backend.agents.llm import LlmUnavailable  # noqa: E402
from backend.agents.parser_agent import parse_text  # noqa: E402
from backend.agents.runner import Runtime  # noqa: E402
from contracts import load_case  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--file", type=Path, default=ROOT / "eval" / "statements_holdout.jsonl")
    ap.add_argument("--include-examples", action="store_true")
    ap.add_argument("--out", type=Path)
    args = ap.parse_args()

    rows = [json.loads(line) for line in args.file.read_text(encoding="utf-8").splitlines() if line.strip()]
    rows = [r for r in rows if args.include_examples or not r.get("example")]
    if not rows:
        sys.exit("В файле нет фраз для оценки: добавьте строки без \"example\": true (пишет человек вне команды).")

    rt = Runtime.default()
    cases: dict[str, object] = {}
    scores, details = [], []
    for row in rows:
        case = cases.setdefault(row["caseId"], load_case(ROOT / "cases" / row["caseId"] / "case.json"))
        try:
            draft = parse_text(case, row["speakerId"], row["text"], None, rt)
        except LlmUnavailable as e:
            sys.exit(f"Модель недоступна: {e}")
        s = score_phrase(row, draft)
        scores.append(s)
        details.append({"id": s.id, "verdict": s.verdict, "wrong": [list(w) for w in s.wrong], "draft": draft.model_dump(by_alias=True)})
        print(f"{s.id}: {s.verdict} ({s.matched}/{s.expected}, неразобранных {s.unresolved})")

    summary = summarize(scores)
    print("\nM4:", json.dumps(summary, ensure_ascii=False))
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps({"summary": summary, "details": details}, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
