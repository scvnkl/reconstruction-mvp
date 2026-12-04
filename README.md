# Нить — реконструкция места происшествия

Учебный проект команды Волгатеха к параду проектов **10 декабря 2026 года**. *Рабочее название.*

Свидетели говорят одно, улики показывают другое. «Нить» сверяет показания и версии с материалами места происшествия и показывает каждое противоречие с доказательством:

- **3D-сцена** по скану телефоном с метками улик;
- **схема связей** с нитями между уликами, показаниями и версиями;
- **три ИИ-эксперта:** следы крови, химия, детектив. Каждый работает поверх детерминированного алгоритма;
- **перемотка** событий с честными пропусками там, где данных нет.

> **Алгоритмы считают, ИИ переводит и объясняет, эксперт решает.** Любое число в ответе ИИ проверяется по результату алгоритма, у любого вывода есть ссылка на материал.

## С чего начать

1. Прочитайте [PROJECT.md](PROJECT.md): пользователь, сценарий, принципы, контракт данных, правила проверки.
2. Откройте [план по дням](docs/plan.md) и [список заданий](tasks/README.md). Рядом с каждым заданием указано, какой нейросети его отдавать и кто из команды за него отвечает.
3. Перед работой с ИИ-агентами разработки прочитайте [AGENTS.md](AGENTS.md) и [docs/ai-dev-workflow.md](docs/ai-dev-workflow.md).

## Что уже есть

| Что | Где | Проверка |
|---|---|---|
| Учебное дело «Лаборатория 305» | [cases/lab-305/case.json](cases/lab-305/case.json) | `python tools/check_case.py cases/lab-305/case.json` |
| Эталонные утверждения и версии | [cases/lab-305/fixtures/](cases/lab-305/fixtures) | Используются в заданиях 04 и 05 |
| Истина дела (только для команды) | [cases/lab-305/truth/](cases/lab-305/truth) | Приложение её не читает |
| Эталонный расчёт брызг крови | [tools/bpa_reference.py](tools/bpa_reference.py) | `python -m pytest -q tests/test_bpa_reference.py` |
| Контракт данных и схемы | [contracts/](contracts) | `python -m pytest -q tests/test_contract.py` |
| Каркас сервера и интерфейса | [backend/app.py](backend/app.py), [web/](web) | `uvicorn backend.app:app`, `cd web && npm run build` |
| Карточки пятен для печати 1:1 | [cases/lab-305/print/](cases/lab-305/print) | Для постановки сцены |
| Тесты моделей на отказы | [eval/refusal_prompts.md](eval/refusal_prompts.md) | Выбор локальной модели в первый день |
| Старые приёмочные примеры правил | [examples/](examples) | Обратная совместимость правил `at`, `throughout`, `clearance` |
| Рабочее место: разделы дела, контекстная панель, возврат к проверке | [docs/workplace.md](docs/workplace.md) | `python tests/e2e/run.py`, `cd web && npm test` |
| Лента агентов, событие версии на плане, «План → 3D» и «Показать в 3D» | [docs/tape-and-camera.md](docs/tape-and-camera.md) | `python tests/e2e/teletype.py`, `python tests/e2e/camera.py` |

## Команды

Нужны Python 3.11+ и Node 20+. Все команды — из корня репозитория.

```sh
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
python -m pip install -e ".[dev]"                     # сервер и тесты
(cd web && npm install)                               # интерфейс
cp .env.example .env                                  # настройки модели; LLM_MODE=off — без ИИ; ключ облачного детектива — только сюда
```

### Запуск и показ

| Что | Команда |
|---|---|
| Всё приложение одной командой (после `cd web && npm run build`) | `python -m backend` → http://127.0.0.1:8000 |
| То же для показа: ответы ИИ только из кэша | `python -m backend --mode cache` |
| Прогреть кэш накануне (нужна модель) | `python tools/warm_cache.py` |
| Проверка перед выходом, чек-лист | `python tools/demo_check.py --mode cache` |
| Сквозной тест по демо в режимах cache и off | `python tests/e2e/run.py` |
| Проверка отказов: без сети, без Ollama, битый скан, пустой файл, `t: null` | `python tests/e2e/resilience.py` |
| Лента ИИ на управляемом тестовом потоке (пауза, ошибка, обрыв, повтор) | `python tests/e2e/teletype.py` |
| Камера: «План → 3D», подвод к улике, прерывания, без WebGL | `python tests/e2e/camera.py` |

Что проверено и как вести показ — [docs/demo-readiness.md](docs/demo-readiness.md). Облачная модель для детектива — [docs/cloud-models.md](docs/cloud-models.md).

### Разработка

| Что | Команда |
|---|---|
| Все тесты Python | `python -m pytest -q` |
| Проверка файла дела | `python tools/check_case.py cases/lab-305/case.json` |
| Сервер API (порт 8000) | `uvicorn backend.app:app --reload` |
| Интерфейс в разработке (порт 5173, `/api` → 8000) | `cd web && npm run dev` |
| Сборка интерфейса и проверка типов | `cd web && npm run build` |
| После правки `contracts/models.py` | `python -m contracts.export && (cd web && npm run gen:types)` |
| Эталонный расчёт брызг | `python tools/bpa_reference.py solve cases/lab-305/case.json --pattern pat_wall_impact` |

Тест `tests/test_contract.py::test_exported_schema_is_fresh` падает, если схемы в `contracts/generated/` устарели.

## Структура

| Каталог | Содержимое |
|---|---|
| [contracts/](contracts/) | Pydantic-модели дела, JSON Schema и типы TypeScript |
| [backend/](backend/) | FastAPI, алгоритмы экспертов, правила, ACH, слой ИИ, страж, журнал |
| [web/](web/) | React + TypeScript + Vite: 3D-сцена (Three.js), доска, шкала времени, панели |
| [cases/](cases/) | Учебные дела, материалы, эталонные примеры, истина для команды |
| [tools/](tools/) | Эталонные расчёты, проверка данных, генераторы |
| [eval/](eval/) | Наборы для оценки моделей и метрик |
| [tests/](tests/) | Тесты сервера и сквозной сценарий |
| [docs/](docs/) | Архитектура, эксперты, визуал, модели, план, защита |

*Все лица, организации и события в учебных делах вымышлены. Приложение — учебный инструмент и не заменяет экспертное заключение.*
