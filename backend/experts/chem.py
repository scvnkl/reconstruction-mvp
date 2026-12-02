"""Офлайн-проверка зарегистрированных лабораторных результатов."""
import json

from backend.config import ROOT, Settings
from backend.experts.spectra import load_library, search
from contracts import Case, ChemMatch, PresumptiveResult
from contracts.models import PresumptiveTest


def _matches(case, sample_id, records):
    result = ChemMatch(sampleId=sample_id, labResultId=None)
    reviewed = [r for r in case.labResults if r.method == "gcms" and r.sampleId == sample_id and r.reviewed]
    if not reviewed:
        return result
    if len(reviewed) > 1:
        result.libraryNote = "Несколько проверенных спектров. Требуется выбрать лабораторную запись."
        return result
    lab = reviewed[0]
    result.labResultId = lab.id
    cases = Settings.from_env().cases_dir.resolve()
    folder = (cases / case.id).resolve()
    path = (folder / lab.spectrumAsset).resolve()
    if folder.parent != cases or not path.is_relative_to(folder / "spectra") or path.suffix != ".json":
        raise ValueError("ожидается файл JSON в каталоге спектров дела")
    if not path.is_file():
        result.libraryNote = "Файл зарегистрированного спектра отсутствует."
        return result
    sample = json.loads(path.read_text(encoding="utf-8"))
    result.hits = search(sample["peaks"], records, top=len(records))
    notes = []
    if sample.get("synthetic"):
        notes.append("Учебный спектр образца (смоделирован).")
    if any(record.get("synthetic") for record in records):
        notes.append("Библиотека содержит синтетические эталоны.")
    else:
        notes.append("Эталонные ЭИ-спектры MassBank.")
    result.libraryNote = " ".join(notes)
    return result


def match_spectrum(case: Case, sample_id: str) -> ChemMatch:
    result = _matches(case, sample_id, load_library())
    result.hits = result.hits[:3]
    return result


def substance_score(case: Case, sample_id: str, substance_id: str) -> float | None:
    records = [r for r in load_library() if r["id"] == substance_id]
    if not records:
        return None
    result = _matches(case, sample_id, records)
    return result.hits[0].score if result.hits else None


def presumptive(case: Case, sample_id: str, test: PresumptiveTest) -> PresumptiveResult:
    entries = [r for r in case.labResults if r.method == "presumptive" and r.reviewed
               and r.sampleId == sample_id and r.test == test]
    values = {r.result for r in entries}
    if not values:
        status = "none"
    elif len(values) > 1:
        status = "conflict"
    else:
        status = values.pop()
    facts = json.loads((ROOT / "data/presumptive_tests.json").read_text(encoding="utf-8")).get(test, {})
    meanings = {
        "none": "Проверенные результаты отсутствуют.",
        "conflict": "Проверенные записи расходятся. Нужна сверка исходных материалов.",
        "negative": "Предварительная проба дала отрицательный результат.",
        "inconclusive": "Результат предварительной пробы неопределён.",
        "positive": facts.get("positive", "Зарегистрирована положительная предварительная проба."),
    }
    return PresumptiveResult(sampleId=sample_id, test=test, result=status,
                             labResultIds=[r.id for r in entries], meaning=meanings[status],
                             falsePositives=facts.get("falsePositives", []),
                             confirmWith=facts.get("confirmWith", []))
