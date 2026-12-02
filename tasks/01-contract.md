# 01. Контракт данных и каркас проекта

**Роль:** В · **Агент:** Claude Code, старший уровень · **Срок:** 3 декабря, до обеда. Все остальные задания ждут это.

## Прочитай

[AGENTS.md](../AGENTS.md), [PROJECT.md](../PROJECT.md) (разделы «Контракт данных v2», «Утверждения и правила проверки», «API»), [cases/lab-305/case.json](../cases/lab-305/case.json), [examples/workshop.json](../examples/workshop.json), [cases/lab-305/fixtures/](../cases/lab-305/fixtures), [docs/architecture.md](../docs/architecture.md) (раздел «Раскладка кода»).

## Владеешь

`contracts/`, `pyproject.toml`, `.env.example`, `backend/__init__.py`, `backend/app.py` (только каркас), `backend/config.py`, `web/` (только каркас: package.json, vite, tsconfig, `src/main.tsx`, `src/api/client.ts`), `tests/test_contract.py`, раздел «Команды» в `AGENTS.md` и `README.md`.

## Сделай

1. **`contracts/models.py`, Pydantic v2.** Модель `Case` со всеми разделами из PROJECT.md. Обратная совместимость с v1: `schemaVersion: 1` читается, новые поля по умолчанию пустые, у `objects.kind` значение по умолчанию `item`.
2. **Валидация** (то же, что делает `tools/check_case.py`, но строго и с понятными сообщениями):
   - уникальные ID во всех разделах;
   - ссылки только внутри дела;
   - иерархия мест без циклов, соседние `rectMm` не пересекаются;
   - размеры > 0, допуски ≥ 0, время целое ≥ 0 или `null` и не больше `durationS`, `from ≤ to`;
   - базис поверхности ортонормирован и `right = up × normal`;
   - пятно лежит на своей поверхности, ширина ≤ длины;
   - `reliabilityWeight` в (0, 1];
   - у нити от ИИ статус `confirmed` только вместе с `confirmedBy`.
3. **`Claim`** — размеченное объединение по `kind` для 9 видов. Поля — из таблицы в PROJECT.md. Для черновика разбора допускается `ClaimDraft`: времена строками «ЧЧ:ММ[:СС]» и `null` у неуказанного конца интервала.
4. **Остальные модели:**
   - `Result {status, reason, sourceIds, details}`;
   - `Draft {claims: [{claim, quote}], unresolved: [{quote, reason}]}`;
   - `Hypothesis {id, title, category, origin, predictions: [{id, claim, expect, rationale?, citations?}]}`;
   - `Check {id, label, options, outcomes}`;
   - `Thread`;
   - `Finding {text, status: fact|computed|hypothesis|unknown, citations}`;
   - `ExpertResponse` по образцу из [docs/experts.md](../docs/experts.md);
   - `CaseView {case, state}`, где state — нити, принятые версии и уточнения.
5. **Утилиты времени:** `clock_to_t(case, "19:40") -> 6000` и обратно. Ошибка, если время вне сцены.
6. **Экспорт.** `python -m contracts.export` пишет `contracts/generated/case.schema.json` и схемы ответов. Типы TypeScript генерируются из схемы, например `json-schema-to-typescript` в скрипте `npm run gen:types`, в `web/src/types/generated.ts`.
7. **Каркас сервера:** FastAPI с `GET /api/health`, `GET /api/cases` и `GET /api/cases/{id}` (CaseView). Каталог `truth/` не читать. Настройки — из окружения (`.env.example` по таблице в architecture.md).
8. **Каркас интерфейса:** Vite + React + TypeScript. Зависимости из architecture.md: three, @react-three/fiber, @react-three/drei, @xyflow/react, zustand. Единый API-клиент `src/api/client.ts`. Страница показывает название дела и число улик.
9. **`pyproject.toml`:** fastapi, uvicorn, pydantic, numpy, opencv-python-headless, httpx, pytest. Команды установки, запуска, тестов и сборки — в README и AGENTS.md.
10. **Зафиксируй сигнатуры** для других заданий: создай модули с заглушками `NotImplementedError` и docstring.
    - `backend/experts/bpa.py`: `solve_origin(case, pattern_id) -> BpaResult`, `drip_direction(case, pattern_id) -> DripResult`
    - `backend/experts/chem.py`: `match_spectrum(case, sample_id) -> ChemMatch`, `presumptive(case, sample_id, test) -> PresumptiveResult`
    - `backend/rules/verifier.py`: `check_claim(case, claim, ctx) -> Result`
    - `backend/rules/ach.py`: `build_matrix(case, hypotheses, ctx) -> AchMatrix`
    - `backend/rules/next_checks.py`: `rank_checks(hypotheses, checks) -> list[RankedCheck]`
    - `backend/agents/parser_agent.py`: `parse_statement(case, statement_id) -> Draft`, и так же для остальных агентов

## Приёмка

- `lab-305/case.json` и `examples/workshop.json` загружаются без правки значений.
- Все утверждения из `cases/lab-305/fixtures/claims.json` и `examples/acceptance.json`, а также версии из `hypotheses.json` проходят схему.
- Отрицательная высота, ссылка на несуществующий ID, пересекающиеся соседние зоны, левый базис поверхности и пятно не на поверхности отклоняются (тесты на изменённых копиях).
- `npm run build` в `web/` проходит, TypeScript читает тот же пример.
- `uvicorn backend.app:app` отдаёт дело. В ответе нет ничего из `truth/`.
- `python -m pytest -q` зелёный, включая `tests/test_bpa_reference.py`.
