# Сквозной сценарий и отказы

Нужны собранный интерфейс (`cd web && npm run build`), Node 20+ и Playwright с Chromium (`npx playwright install chromium`, если его ещё нет).

| Команда | Что проверяет |
|---|---|
| `python tests/e2e/run.py` | Демо из [docs/pitch.md](../../docs/pitch.md) в режимах `LLM_MODE=cache` и `off`: дело → эксперт по крови и 12 нитей в сцене → показания Белова: «противоречит» → оригинал СКУД → матрица: H2 первая → физика и сверка: H1 «не согласуется с уликами», ИИ не мягче алгоритма → перемотка 20:05 → 20:12 и версия H2. Внешних запросов и ошибок в консоли нет |
| `python tests/e2e/run.py --no-webgl` | То же без WebGL: сцена переходит на план |
| `python tests/e2e/resilience.py` | Без сети, без Ollama, облачный детектив недоступен, битый файл скана, пустой `asset`, файл нулевой длины, наблюдение `t: null` |

Каждый прогон поднимает `python -m backend` на свободном порту и чистой копии `var/`. Режим `cache` берёт ответы из `var/cache/llm`: прогрейте их заранее командой `python tools/warm_cache.py`. Скриншоты сохраняются в `tests/e2e/out/` (в git не попадают). Отвечает [задание 10](../../tasks/10-integration-demo.md), результаты — [docs/demo-readiness.md](../../docs/demo-readiness.md).
