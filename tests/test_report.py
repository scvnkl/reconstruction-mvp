"""Отчёт (задание 09): все противоречия из claims.json и матрица из hypotheses.json, без модели и без truth/."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import create_app
from llm_fakes import make_settings

ROOT = Path(__file__).resolve().parents[1]
LAB = "lab-305"
FIX = ROOT / "cases" / LAB / "fixtures"


def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(make_settings(tmp_path, "off")))


def load_fixtures(c: TestClient) -> tuple[dict, dict]:
    claims = json.loads((FIX / "claims.json").read_text(encoding="utf-8"))
    hyp = json.loads((FIX / "hypotheses.json").read_text(encoding="utf-8"))
    items = [{"id": t["id"], "statementId": t["statementId"], "quote": t["quote"], "claim": t["claim"]} for t in claims["tests"]]
    assert c.put(f"/api/cases/{LAB}/clarifications", json=items).status_code == 200
    assert c.put(f"/api/cases/{LAB}/hypotheses", json={"hypotheses": hyp["hypotheses"], "checks": hyp["checks"]}).status_code == 200
    return claims, hyp


def test_report_empty_case_is_honest(tmp_path):
    r = client(tmp_path).get(f"/api/cases/{LAB}/report")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/markdown")
    md = r.text
    for title in ("## 1. Дело", "## 2. Выводы экспертов", "## 3. Проверка показаний", "## 4. Матрица версий",
                  "## 5. Что проверить дальше", "## 6. Ограничения", "## 7. Журнал"):
        assert title in md
    assert "ручной режим" in md and "Утверждения из показаний ещё не приняты" in md
    assert "trueOriginMm" not in md and "/truth/" not in md


def test_report_has_all_contradictions_and_matrix(tmp_path):
    c = client(tmp_path)
    claims, hyp = load_fixtures(c)
    md = c.get(f"/api/cases/{LAB}/report").text
    section = md.split("### Противоречия")[1].split("## 4.")[0]
    contradicted = [t for t in claims["tests"] if t["expected"]["status"] in ("contradicted", "source_conflict")]
    assert contradicted
    for t in contradicted:
        assert f"«{t['quote']}» — **противоречит**" in section, t["id"]
        for s in t["expected"]["sourceIds"]:
            assert f"`{s}`" in section.split(t["quote"])[1].split("\n")[0]
    matrix = md.split("## 4. Матрица версий")[1].split("## 5.")[0]
    expected = hyp["expected"]["ach"]
    for hid, row in expected.items():
        for pid, mark in row["cells"].items():
            line = next(x for x in matrix.splitlines() if f"`{pid}`" in x)
            assert f"**{mark} — " in line, pid
        summary = next(x for x in matrix.splitlines() if x.startswith(f"| {hid}: "))
        assert f"| {row['inconsistent']} | {str(row['score']).replace('.', ',')} |" in summary
    best = hyp["expected"]["ranking"][0]
    assert "наименее опровергнутая" in next(x for x in matrix.splitlines() if x.startswith(f"| {best}: "))
    checks = md.split("## 5. Что проверить дальше")[1].split("## 6.")[0]
    order = [x.split(":")[0][2:] for x in checks.splitlines() if x.startswith("| K")]
    assert order == hyp["expected"]["checksOrder"]


def test_report_links_lead_to_originals(tmp_path):
    """Если у материала есть файл, отчёт ведёт прямо к нему; в lab-305 файлов нет — тогда только ID материала."""
    import re
    from datetime import datetime, timezone

    from backend.api.report import build_report
    from contracts import CaseState, load_case

    c = client(tmp_path)
    case = load_case(ROOT / "cases" / LAB / "case.json")
    lab = next(s for s in case.sources if s.id == "src_lab_gcms")
    lab.asset = "spectra/smp_mug.json"
    md = build_report(case, CaseState(), make_settings(tmp_path, "off"), [], [], datetime(2026, 12, 6, tzinfo=timezone.utc))
    links = set(re.findall(r"\]\((/api/cases/[^)]+)\)", md))
    assert links == {f"/api/cases/{LAB}/media/spectra/smp_mug.json"}
    for url in links:
        assert c.get(url).status_code == 200, url
    assert "Сформирован 06.12.2026 00:00 UTC" in md  # РФ — по умолчанию


def test_examples_without_answers(tmp_path):
    c = client(tmp_path)
    hyp = c.get(f"/api/cases/{LAB}/examples/hypotheses").json()
    assert [h["id"] for h in hyp["hypotheses"]] == ["H1", "H2", "H3"] and "expected" not in hyp
    cl = c.get(f"/api/cases/{LAB}/examples/clarifications").json()
    assert cl and all(x["statementId"] for x in cl) and all("expected" not in x for x in cl)
    # пример проходит обычные проверки сохранения
    assert c.put(f"/api/cases/{LAB}/hypotheses", json=hyp).status_code == 200
    assert c.put(f"/api/cases/{LAB}/clarifications", json=cl).status_code == 200
    assert c.get("/api/cases/nope/examples/hypotheses").status_code == 404


def test_report_has_physics_of_each_version(tmp_path):
    """Физика события в отчёте: итог по каждой версии, проверки с основанием и то, что говорят улики без версий."""
    c = client(tmp_path)
    load_fixtures(c)
    md = c.get(f"/api/cases/{LAB}/report").text
    phys = md.split("### Физика события (алгоритм)")[1].split("## 5.")[0]
    assert "По уликам, без версий:" in phys and "1,13–1,17 м" in phys
    plans = {p["hypothesisId"]: p for p in c.get(f"/api/cases/{LAB}/physics").json()["plans"]}
    verdict = {"consistent": "физически возможно", "gaps": "возможно, но не хватает данных", "inconsistent": "физически не согласуется"}
    for hid, p in plans.items():
        row = next(x for x in phys.splitlines() if x.startswith(f"| {hid}: "))
        assert f"**{verdict[p['verdict']]}**" in row, hid
        for ch in p["checks"]:
            assert any(x.startswith(f"| {hid} | {ch['label']} |") for x in phys.splitlines()), (hid, ch["id"])
    # стремянка противоречит уликам по высоте головы и досягаемости — это видно в строке итога
    h1 = next(x for x in phys.splitlines() if x.startswith("| H1: "))
    assert "Высота головы при ударе" in h1 and "Досягаемость" in h1
    assert "по уликам" in phys and "по словам версии" in phys


def test_report_has_review_of_each_version(tmp_path):
    """Сверка версий с уликами в отчёте: слова криминалиста, итог алгоритма и где именно версия расходится с уликами."""
    c = client(tmp_path)
    load_fixtures(c)
    md = c.get(f"/api/cases/{LAB}/report").text
    rev = md.split("### Сверка версий с уликами (алгоритм)")[1].split("## 5.")[0]
    words = {"consistent": "согласуется с уликами", "gaps": "не хватает данных", "inconsistent": "не согласуется с уликами"}
    for r in c.get(f"/api/cases/{LAB}/reviews").json():
        row = next(x for x in rev.splitlines() if x.startswith(f"| {r['hypothesisId']}: "))
        assert f"**{words[r['server']['verdict']]}**" in row and f"| {len(r['server']['wrong'])} |" in row
    assert "полез на стремянку" in rev and "Где версия H1 расходится с уликами:" in rev
    assert "Где версия H2" not in rev     # у согласующейся версии расхождений нет
