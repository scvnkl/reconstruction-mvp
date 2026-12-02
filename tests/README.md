# Тесты

```sh
python -m pytest -q
```

| Файл | Что проверяет |
|---|---|
| `test_bpa_reference.py` | Эталонный расчёт брызг: точное восстановление источника, дело lab-305, честность неопределённости |
| `test_contract.py` | Схема дела, обратная совместимость с v1, отклонение ошибочных данных (01) |
| `test_bpa.py`, `test_photo_stains.py` | Модуль сервера совпадает с эталоном, пятна с фото (02) |
| `test_chem.py` | Поиск по спектрам и пробы (03) |
| `test_verifier.py`, `test_ach.py` | [claims.json](../cases/lab-305/fixtures/claims.json), [hypotheses.json](../cases/lab-305/fixtures/hypotheses.json), старые [acceptance.json](../examples/acceptance.json), тест на подгонку (04) |
| `test_guard.py`, `test_agents_mock.py` | Страж и агенты с подставной моделью (05) |
| `test_api.py` | API, хранение, нити, отсутствие `truth/` в ответах (06) |
| `e2e/` | Сквозной сценарий демо в браузере (10) |
