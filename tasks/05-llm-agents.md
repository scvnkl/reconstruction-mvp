# 05. Слой ИИ: адаптер, кэш, страж, контекст, агенты

**Роль:** В · **Агент:** Claude Code, старший уровень · **Срок:** 3–6 декабря · **Зависит от:** 01

## Прочитай

[AGENTS.md](../AGENTS.md), [docs/architecture.md](../docs/architecture.md) (страж, слой модели), [docs/experts.md](../docs/experts.md), [docs/board.md](../docs/board.md) (сборщик контекста), [docs/local-models.md](../docs/local-models.md), [cases/lab-305/fixtures/claims.json](../cases/lab-305/fixtures/claims.json).

## Владеешь

`backend/agents/` (`llm.py`, `cache.py`, `guard.py`, `context.py`, `audit.py`, `prompts/*.md`, `parser_agent.py`, `bpa_agent.py`, `chem_agent.py`, `detective_agent.py`), `tests/test_guard.py`, `tests/test_agents_mock.py`, `eval/run_refusal_test.py`, `eval/run_parser_eval.py`, `eval/statements_holdout.jsonl` (формат и пример), таблица в `docs/local-models.md`.

## Сделай

1. **День 1: выбор модели.** `eval/run_refusal_test.py` прогоняет [eval/refusal_prompts.md](../eval/refusal_prompts.md) на кандидатах и считает отказы, валидный JSON и время. Заполни таблицу в `docs/local-models.md` и запиши решение.
2. **`llm.py`:** `complete_json(system, user, schema) -> dict`.
   - Провайдеры: `ollama` (родной `/api/chat`, `format` = схема, `temperature 0`, `seed`), `openai_compat` и `off`.
   - Режимы `live`, `cache`, `off` (переменные окружения из architecture.md).
   - Тайм-аут и недоступность возвращают явную ошибку `LlmUnavailable`, а не пустой ответ.
3. **`cache.py`:** ключ — sha256 от модели, версии промпта, системного и пользовательского текста и схемы. Файлы — `var/cache/llm/`. Скрипт прогрева кэша для демо-сценария.
4. **`guard.py`** — все проверки из таблицы architecture.md, каждая отдельной функцией с тестом:
   - схема;
   - ссылки;
   - дословные цитаты;
   - оговорки («около», «примерно», «кажется», «возможно», «наверное», «вроде»);
   - **числа:** извлечение без ID; разрешённый набор из входа и результатов алгоритмов; переводы мм↔м, с↔«ЧЧ:ММ» через `startClock`, доли↔проценты; округления до 0–2 знаков; десятичная запятая;
   - статусы;
   - рамки роли (имена людей у химика и эксперта по крови);
   - конкуренция версий.

   Один повтор с ошибками стража в промпте, затем — безопасный ответ: только результат алгоритма.
5. **`context.py`:** `build_context(case, state, focus_ids, depth, budget_chars)` по псевдокоду из docs/board.md. Неподтверждённые нити от ИИ не входят. Детективу всегда добавляются все противоречия и результаты экспертов.
6. **`audit.py`:** запись каждого запуска в `var/<caseId>/runs.jsonl`: время, агент, модель, версия промпта, хэш входа, из кэша или нет, ответ, решение стража, длительность.
7. **Агенты** (промпт в `prompts/<имя>.md`, версия в первой строке, два примера не из демо-дела):
   - `parse_statement(case, statement_id) -> Draft`. Модель возвращает `ClaimDraft` с временем строками; сервер переводит в секунды через `clock_to_t`. Незаданный конец интервала → в UI «нужно уточнить».
   - `explain_bpa(case, bpa_result, context) -> ExpertResponse`, `explain_chem(...)`.
   - `propose_hypotheses(case, context) -> {hypotheses, checks, proposedThreads}`. Версии получают `origin: "ai"`, нити — `status: "proposed"`.
8. **Оценка.**
   - `eval/run_parser_eval.py` (M4) на `eval/statements_holdout.jsonl`. 20 фраз пишет человек вне команды, ты задаёшь только формат и 2 примера. Итог: верно / «уточните» / уверенные ошибки.
   - Сводка по журналу для M5: отклонено стражем до повтора и после.

## Приёмка

- Тесты стража с подставными ответами модели покрывают каждое правило: и пропуск, и отклонение.
- На живой модели разбор трёх показаний lab-305 после уточнений даёт утверждения C01–C06 из `claims.json`. Расхождения записаны в отчёт.
- Фрагменты из `expectedUnresolved` попадают в `unresolved`.
- В принятых ответах нет ни одного числа вне разрешённого набора.
- При `LLM_MODE=off` и при выключенной Ollama все эндпоинты отвечают понятным состоянием «ручной режим» без ошибки 500.
- `M4` и `M5` записаны в [docs/evaluation.md](../docs/evaluation.md).
