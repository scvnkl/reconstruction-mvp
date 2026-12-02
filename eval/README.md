# Оценка

| Файл | Метрика | Задание |
|---|---|---|
| `refusal_prompts.md`, `run_refusal_test.py` | Выбор локальной модели: отказы, JSON, время | 05 |
| `statements_holdout.jsonl`, `run_parser_eval.py` | M4: разбор показаний на фразах, которых не видел автор промптов | 05 |
| `bpa_calibration.py`, `calibration/` | M1: точность угла соударения на настоящих каплях | 02 |
| `chem_eval.py` | M3: точность поиска по спектрам | 03 |

Формат `statements_holdout.jsonl` — одна фраза на строку:

```json
{"id": "h01", "caseId": "lab-305", "speakerId": "belov", "text": "...", "expected": {"claims": [{"kind": "at", "objectId": "belov", "placeId": "outside", "time": "19:40"}], "unresolvedCount": 1}, "author": "не из команды"}
```

Фразы пишет человек, который не видел промптов. Эталон размечает команда **до** запуска модели. Результаты — в [docs/evaluation.md](../docs/evaluation.md).
