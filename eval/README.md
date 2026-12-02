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

## Запуск (задание 05)

```sh
python eval/run_refusal_test.py --models qwen3:8b qwen3:14b            # выбор модели, нужен запущенный Ollama
python eval/run_parser_eval.py --out eval/results/m4.json              # M4 на statements_holdout.jsonl
python -m backend.agents.audit lab-305                                 # M5: сводка стража по var/lab-305/runs.jsonl
```

В `statements_holdout.jsonl` две строки `"example": true` показывают формат. Эти примеры и все 20 фраз для оценки **не** должен писать тот, кто писал промпты: фразы придумывает человек вне команды, эталон размечает команда до запуска. Поле `expected.claims` — те же виды, что у утверждений (`at`, `throughout`, `sometime`, `no_entry`), время — `"time"` для `at` и `"from"`/`"to"` для интервалов; `null` у конца интервала означает «в тексте не названо». `unresolvedCount` — сколько фрагментов должно уйти в «нужно уточнить».
