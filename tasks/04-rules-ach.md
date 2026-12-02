# 04. Проверка утверждений, матрица версий, «что проверить дальше»

**Роль:** Б · **Агент:** Codex, старший уровень · **Срок:** 4–5 декабря · **Зависит от:** 01. Задания 02 и 03 подключаются через контекст проверки, до их готовности используй заглушки.

## Прочитай

[AGENTS.md](../AGENTS.md), [PROJECT.md](../PROJECT.md) (разделы «Утверждения и правила проверки» и «Версии и матрица ACH»), [cases/lab-305/fixtures/claims.json](../cases/lab-305/fixtures/claims.json), [cases/lab-305/fixtures/hypotheses.json](../cases/lab-305/fixtures/hypotheses.json), [examples/acceptance.json](../examples/acceptance.json).

## Владеешь

`backend/rules/` (`places.py`, `verifier.py`, `thresholds.py`, `ach.py`, `next_checks.py`), `tests/test_verifier.py`, `tests/test_ach.py`.

## Сделай

1. **`places.py`:** `relation(case, obs_place, claim_place) -> "inside" | "coarser" | "disjoint"` и `centroid(place)`. Места без `parentId` — корни. Корни не пересекаются между собой.
2. **`thresholds.py`:** все пороги из таблицы PROJECT.md с комментарием «почему такое число»:
   - сходство 0,85 / 0,5;
   - углы 30° / 90°;
   - R ≥ 0,7;
   - перцентили 5 / 95.
3. **`verifier.py`:** `check_claim(case, claim, ctx) -> Result` для 9 видов строго по таблице PROJECT.md.
   - `ctx` даёт `bpa(pattern_id)`, `drip(pattern_id)`, `substance_score(sample_id, substance_id)`, `presumptive(sample_id, test)`. По умолчанию — модули заданий 02 и 03. В тестах можно подставить `tools/bpa_reference.py`.
   - `reason` — короткое объяснение по-русски. Например: «В 20:05 Белов зафиксирован на проходной (СКУД), а проходная не входит в зону „вне здания“». Или: «Отдельные моменты не доказывают, что объект был там всё время».
   - `details` — машинные подробности: зазор `gapMm`, угол, сходство.
4. **`ach.py`:** `build_matrix(case, hypotheses, ctx) -> AchMatrix`.
   - Ячейки `C / I / ?`; `clearance_available` считается как `supported`.
   - Вес ячейки `I` — минимум `reliabilityWeight` по `sourceIds` результата (1,0, если ссылок нет).
   - Счёт = сумма весов. Ранжирование по счёту, затем по числу `I`.
   - Метки: «наименее опровергнутая» для первой версии; «улики не различают версии», если у первых двух одинаковый счёт.
5. **`next_checks.py`:** `rank_checks(hypotheses, checks)`. Диагностичность — число пар версий, у которых оба исхода не `null` и различаются. Сортировка по убыванию, при равенстве — по порядку в списке.
6. **Тесты.**
   - Все 16 примеров `examples/acceptance.json` на `examples/workshop.json`. Копия дела на каждый тест, `replace`/`append` — по JSON Pointer.
   - Все 10 примеров `claims.json`.
   - Ожидания `hypotheses.json`: ячейки, счёт, ранжирование, порядок проверок.
   - **Тест на подгонку:** программно переименуй все ID в деле и примерах, сдвинь комнату на 1000 мм по X (вместе со всеми координатами). Результаты не должны измениться.

## Приёмка

- Все тесты выше зелёные.
- В коде нет ID, названий мест, времени и ответов демо-дела.
- Пример реального `Result` для C03 и матрицы для `hypotheses.json` приложен в отчёт интегратору.
