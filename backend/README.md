# Сервер

FastAPI, алгоритмы экспертов, правила проверки, матрица версий, слой ИИ со стражем и журналом. Раскладка модулей — в [docs/architecture.md](../docs/architecture.md).

| Каталог | Задание |
|---|---|
| `experts/bpa.py`, `experts/photo_stains.py` | [02](../tasks/02-bpa.md) |
| `experts/chem.py`, `experts/spectra.py` | [03](../tasks/03-chemistry.md) |
| `rules/` | [04](../tasks/04-rules-ach.md) |
| `agents/` | [05](../tasks/05-llm-agents.md) |
| `app.py`, `storage.py`, `api/`, `auto_threads.py` | [01](../tasks/01-contract.md), [06](../tasks/06-api-storage.md) |

Каталог `cases/*/truth/` сервер не читает.
