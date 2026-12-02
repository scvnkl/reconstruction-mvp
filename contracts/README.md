# Контракт данных

Pydantic-модели дела, утверждений, результатов, версий, нитей и ответов экспертов. Экспорт JSON Schema и типов TypeScript — в `generated/`. Создаёт [задание 01](../tasks/01-contract.md).

Смысл полей, единицы и правила проверки — в [PROJECT.md](../PROJECT.md). Пример дела — [cases/lab-305/case.json](../cases/lab-305/case.json). Формат v1 ([examples/workshop.json](../examples/workshop.json)) должен читаться без изменений.

Изменения контракта согласуются с интегратором (роль В) до правки потребителей.

## Что внутри

| Файл | Что |
|---|---|
| `models.py` | Модели Pydantic v2: `Case` и разделы, `Claim` (9 видов, по `kind`), `ClaimDraft`, `Result`, `Draft`, `Hypothesis`, `Check`, `Thread`, `Finding`, `ExpertResponse`, результаты алгоритмов (`BpaResult`, `DripResult`, `ChemMatch`, `PresumptiveResult`, `AchMatrix`, `RankedCheck`), `CaseState`, `CaseView` |
| `timeutil.py` | `clock_to_t`, `t_to_clock`, `claim_from_draft` (черновик со строками времени → утверждение в секундах; `NeedsClarification`, если время не названо) |
| `io.py` | `load_case(path)` — чтение и строгая проверка дела; `truth/` не читает |
| `export.py` | `python -m contracts.export` → `generated/*.schema.json` |
| `generated/` | `case.schema.json` (формат файла дела), схемы ответов API, `bundle.schema.json` (источник типов для `web/src/types/generated.ts`) |

**Строгость.** Неизвестные поля — ошибка (опечатка `widhtMm` не пройдёт молча). Ключи, начинающиеся с `_`, — комментарии и игнорируются. Перекрёстные проверки дела (уникальные ID, ссылки, зоны, базис поверхностей, пятна на поверхности, время в сцене, подтверждение нитей ИИ) — в `case_errors()`; все ошибки выводятся одним списком.

**v1.** `schemaVersion: 1` читается: новые разделы пустые, `objects.kind` = `item`, `reliabilityWeight` = 1, `reviewed` по умолчанию `false`.

**Ответы сервера.** В схемах ответов все поля обязательны: сервер всегда отдаёт значения по умолчанию, поэтому в TypeScript не нужно проверять `undefined`.
