// Сквозной тест по демо из docs/pitch.md и маршрутам рабочего места. Запуск: python tests/e2e/run.py
// (поднимает сервер в режимах cache и off). Вручную: NIT_E2E_BASE=http://127.0.0.1:8000 NIT_E2E_MODE=off node tests/e2e/demo.cjs
//
// Маршрут А: номер на плане реестра → дело с той же уликой → тот же номер в 3D → материал улики.
// Демо: экспертиза брызг и нити в сцене → показания Белова «противоречит» → оригинал СКУД → матрица версий: H2 первая →
// физика и сверка: H1 не согласуется с уликами.
// Маршрут Б: оценка H2 → «На чём основано» → «Посмотреть на плане» → «Открыть в сцене» → «Вернуться к проверке H2»
// (кнопкой и кнопкой «Назад» браузера). Затем перемотка 20:05 → 20:12, событие версии H2, воспроизведение,
// слои, отчёт и смена дела. Любой запрос не к локальному серверу обрывается и считается ошибкой: показ работает без сети.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.NIT_E2E_BASE || "http://127.0.0.1:8000";
const MODE = process.env.NIT_E2E_MODE || "off";
const OUT = process.env.NIT_E2E_OUT || path.join(__dirname, "out");
const WEBGL = process.env.NIT_E2E_WEBGL !== "0";

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FAIL"} [${MODE}] ${msg}`);
  if (!cond) failed++;
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const args = WEBGL
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
    : ["--disable-webgl", "--disable-webgl2", "--disable-3d-apis"];
  const browser = await chromium.launch({ args });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  const external = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/GPU stall|GL Driver|THREE\.Clock/.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const origin = new URL(BASE).origin;
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    external.push(url);
    return route.abort();
  });
  const sheet = () => page.textContent("[data-testid=source-sheet] h3");
  const close = async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  };
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${MODE}-${name}.png`) });
  const url = () => decodeURIComponent(new URL(page.url()).search);
  const section = () => page.getAttribute(".ws", "data-section");
  const inspector = () => page.locator("[data-testid=inspector]");
  const scrollOf = (s) => page.evaluate((s) => document.querySelector(`[data-section-scroll="${s}"]`)?.scrollTop ?? -1, s);
  const go = async (s) => {
    await page.click(`[data-testid=section-${s}]`);
    await page.waitForTimeout(400);
  };

  // 1. Маршрут А: реестр → номер на плане → дело с той же уликой
  await page.goto(`${BASE}/`);
  const mugTag = page.locator('.site .plan-tag[data-marker="mug"]').first();
  await mugTag.waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200); // план рисуется
  const mugNo = (await mugTag.textContent()).trim();
  await shot("0-registry");
  await mugTag.click();
  await page.waitForSelector("[data-testid=inspector] h3", { timeout: 10000 });
  await page.waitForTimeout(600);
  ok(/case=lab-305/.test(url()) && /sel=mug/.test(url()), `маршрут А: дело открылось с уликой в адресе (${url()})`);
  ok(/кружка/.test(await inspector().locator("h3").textContent()), "маршрут А: в панели — кружка пострадавшего");
  ok((await page.getAttribute(".place-plan .plan-tag[data-on]", "data-marker")) === "mug", "маршрут А: на плане дела выбрана та же метка");

  // с WebGL сцена грузится в фоне, пока виден план; без WebGL — только по «3D» (там она откатится на план)
  await page.click("[data-testid=view-3d]");
  await page.waitForSelector(".scene-root", { state: "attached", timeout: 15000 });
  await page.waitForTimeout(WEBGL ? 2500 : 1200);
  const mode = await page.getAttribute(".scene-root", "data-mode");
  ok(WEBGL ? mode !== "plan" : mode === "plan", `сцена открылась в режиме «${mode}»`);
  ok(/v=3d/.test(url()) && /sel=mug/.test(url()), "маршрут А: 3D сохраняет выбор в адресе");
  if (WEBGL) {
    const tag3d = page.locator('.scene-tag button[aria-pressed="true"]');
    ok((await tag3d.count()) === 1 && (await tag3d.getAttribute("data-marker")) === "mug" && (await tag3d.textContent()).trim() === mugNo,
      `маршрут А: в 3D выбрана та же улика с тем же номером ${mugNo}`);
  }
  await shot("1-mug-3d");
  await inspector().locator(".ins-sources [data-chip]").first().click();
  await page.waitForTimeout(500);
  ok(/кружк/i.test(await sheet()), `маршрут А: материал улики — «${(await sheet()).trim()}»`);
  ok(/кружка/.test(await page.textContent("[data-testid=inspector-back]")), "маршрут А: из материала — назад к улике");
  await close();
  ok((await inspector().count()) === 0, "Esc закрывает контекстную панель");

  // 2. Материалы дела › Экспертизы: брызги → нити в сцене
  await go("materials");
  ok((await page.locator("[data-testid=materials-list] [data-row]").count()) >= 8, "материалы: список улик с номерами");
  await page.locator('[data-row="mug"] .inv-name').click();
  await page.waitForTimeout(300);
  await close();
  ok(await page.evaluate(() => !!document.activeElement?.closest('[data-row="mug"]')), "Esc возвращает фокус к строке, откуда открыли панель");
  await page.click("[data-testid=tool-expert]");
  await page.click("[data-testid=expert-run]");
  await page.waitForSelector("[data-testid=angles] tbody tr", { timeout: 10000 });
  ok((await page.locator("[data-testid=angles] tbody tr").count()) === 12, "кровь: углы 12 пятен");
  await page.waitForFunction(() => Number(document.querySelector(".scene-root")?.dataset.threads) > 0, null, { timeout: 5000 });
  ok((await page.getAttribute(".scene-root", "data-threads")) === "12", "кровь: в сцене 12 нитей от пятен");
  // толкование идёт лентой; принятые выводы и состояние ИИ встают, когда лента допечатана
  await page.waitForSelector("[data-testid=llm-state]", { timeout: 10000 });
  const llmState = await page.textContent("[data-testid=llm-state]");
  ok(MODE.startsWith("off") ? /ручной режим/.test(llmState) : /ручной режим|кэш|принято|ИИ/i.test(llmState), `кровь: состояние ИИ — «${llmState.trim().slice(0, 60)}»`);
  await shot("2-blood");

  // 3. Материалы дела › Показания Белова → «противоречит» → оригинал СКУД
  await page.click("[data-testid=tool-statements]");
  await page.click("[data-testid=example-claims]");
  await page.waitForSelector("[data-claim-row]");
  await page.click("[data-testid=check-claims]");
  await page.waitForTimeout(700);
  const row = page.locator("[data-claim-row]").filter({ has: page.locator('input[value*="не возвращался"]') });
  ok((await row.count()) === 1, "показания: есть утверждение «больше не возвращался»");
  ok(/противоречит/.test(await row.locator(".claim-result").textContent()), "показания: «противоречит»");
  await row.locator("[data-chip]").first().click();
  ok(/СКУД/.test(await sheet()), "статус → оригинал СКУД (1 клик)");
  await shot("3-statement");
  await close();
  ok(await page.evaluate(() => !!document.activeElement?.closest("[data-claim-row]")), "Esc возвращает фокус к утверждению");
  await page.click("[data-testid=view-list]");
  ok((await page.locator("[data-testid=materials-statements] [data-claim-row]").count()) > 0, "показания не теряются при переключении на список");

  // 4. Версии: H2 первая
  await go("versions");
  await page.click("[data-testid=propose]");
  await page.waitForTimeout(800);
  if (MODE.startsWith("off")) ok(/ручной режим/.test(await page.textContent(".ach")), "детектив без ИИ: «ручной режим»");
  const tape = await page.$("[data-testid=teletype-text]");
  ok(!tape || !/[{}]|"\w+"\s*:/.test(await tape.textContent()), "лента детектива — текст, без JSON");
  await page.click("[data-testid=example-hypotheses]");
  await page.waitForSelector("[data-testid=score-H2]");
  await page.waitForTimeout(500);
  ok(/наименее/.test(await page.textContent("[data-testid=score-H2]")), "матрица: H2 — наименее опровергнутая");
  ok(/3 · 2,5/.test(await page.textContent("[data-testid=score-H1]")), "матрица: несчастный случай — 3 несовместимости");

  // 4б. Физика события и сверка версии с уликами: алгоритм говорит, где криминалист не прав; ИИ — отдельно, по кнопке
  ok(/физически не согласуется/.test(await page.textContent("[data-phys=H1]")), "физика: падение со стремянки физически не согласуется");
  ok(/не согласуется с уликами/.test(await page.textContent("[data-review=H1]")), "сверка: H1 не согласуется с уликами");
  const h2 = await page.textContent("[data-review=H2]");
  ok(/согласуется с уликами/.test(h2) && !/не согласуется/.test(h2), "сверка: H2 согласуется с уликами");
  await page.click("[data-review=H1]");
  const card = await page.textContent("[data-testid=review-detail]");
  ok(/полез на стремянку/.test(card) && /высота головы/.test(card), "сверка H1: слова криминалиста и где он не прав (высота головы)");
  await page.click("[data-testid=review-ask]");
  await page.waitForSelector("[data-testid=review-ai] .xp-llm, [data-testid=review-ai] .rev-meta", { timeout: 8000 });
  const ai = await page.textContent("[data-testid=review-ai]");
  ok(MODE.startsWith("off") ? /ручной режим/.test(ai) : /не согласуется с уликами|недоступен|отклонил/.test(ai),
    "сверка: ИИ не мягче алгоритма (без модели — «ручной режим»)");
  await shot("4-review");
  await close();

  // 5. Маршрут Б: на каком материале основана оценка H2 → объект на месте происшествия → назад к проверке
  const cell = page.locator('[data-cell-id="H2:H2p2"]');
  await cell.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const el = document.querySelector('[data-section-scroll="versions"]');
    if (el) el.scrollTop += 37;
  });
  ok(/Показать основание/.test(await cell.getAttribute("aria-label")), "маршрут Б: ячейка подписана «Показать основание»");
  await cell.click();
  await page.waitForTimeout(500);
  const basis = await page.textContent("[data-testid=cell-detail]");
  ok(/На чём основано/.test(basis), "маршрут Б: панель показывает, на чём основана оценка");
  ok(/cell=H2:H2p2/.test(url()), "маршрут Б: ячейка в адресе");
  await shot("5-basis");
  await page.click("[data-testid=cell-detail] [data-testid=show-on-plan]");
  await page.waitForTimeout(500);
  ok((await page.locator("[data-testid=plan-fragment]").count()) === 1 && (await cell.isVisible()), "маршрут Б: фрагмент плана в панели, матрица видна");
  const scroll0 = await scrollOf("versions"); // где была матрица, когда ушли в сцену
  await page.click("[data-testid=plan-fragment] [data-testid=open-in-scene]");
  await page.waitForTimeout(WEBGL ? 2500 : 1200);
  ok((await section()) === "place" && /v=3d/.test(url()) && /h=H2/.test(url()) && !/cell=/.test(url()), `маршрут Б: сцена с объектом и версией H2 (${url()})`);
  ok(/Вернуться к проверке H2/.test(await page.textContent("[data-testid=return-back]")), "маршрут Б: кнопка «Вернуться к проверке H2»");
  await shot("6-scene-from-matrix");
  await page.click("[data-testid=return-back]");
  await page.waitForTimeout(700);
  ok((await section()) === "versions" && /cell=H2:H2p2/.test(url()), "возврат: раздел «Версии» и та же ячейка");
  ok((await cell.getAttribute("aria-pressed")) === "true" && (await inspector().getAttribute("data-kind")) === "basis", "возврат: ячейка выбрана, панель снова показывает основание");
  ok(Math.abs((await scrollOf("versions")) - scroll0) <= 2, `возврат: та же прокрутка матрицы (${scroll0})`);
  await page.click("[data-testid=cell-detail] [data-testid=open-in-scene]");
  await page.waitForTimeout(1000);
  ok((await section()) === "place", "маршрут Б: «Открыть в сцене» прямо из основания");
  await page.goBack();
  await page.waitForTimeout(700);
  ok((await section()) === "versions" && (await cell.getAttribute("aria-pressed")) === "true" && (await inspector().getAttribute("data-kind")) === "basis",
    "«Назад» браузера возвращает к той же проверке");
  ok(Math.abs((await scrollOf("versions")) - scroll0) <= 2 && (await page.locator("[data-testid=return-back]").count()) === 0, "«Назад» браузера: та же прокрутка, кнопка возврата убрана");
  await close();

  // 6. Место происшествия: перемотка 20:05 → 20:12, событие версии H2, воспроизведение
  await go("place");
  await page.click("[data-testid=view-plan]");
  if ((await page.getAttribute("[data-testid=timeline-toggle]", "aria-expanded")) !== "true") await page.click("[data-testid=timeline-toggle]");
  await page.click("[data-point=obs_belov_in_2005]");
  await close();
  ok((await page.textContent(".scene-clock")) === "20:05", "перемотка: 20:05 — вход Белова");
  await page.click("[data-testid=tl-next]");
  await page.click("[data-testid=tl-next]");
  await page.waitForTimeout(300);
  ok((await page.textContent(".scene-clock")) === "20:12", "перемотка: «следующее наблюдение» дважды → 20:12");
  ok(/Лебедев/.test(await page.textContent("[data-testid=tl-status]")), "20:12: строка состояния называет наблюдение");
  ok(/Наблюдение|Со слов/.test(await page.textContent("[data-testid=now]")), "20:12: над плеером — откуда известно (наблюдение)");
  ok(/lebedev:observed:standing/.test(await page.getAttribute(".scene-root", "data-people")), "20:12: Лебедев в сцене — фигура по наблюдению");
  await page.selectOption("[data-testid=version-select]", "H2");
  await page.waitForTimeout(400);
  ok(/Версия H2/.test(await page.textContent("[data-testid=version-band]")), "версия H2 на шкале подписана");
  await shot("7-rewind");

  // Воспроизведение: несколько секунд подряд — сцена не падает (раньше через ~50 кадров React останавливал её, #185)
  await page.click("[data-testid=view-3d]");
  await page.click("[data-testid=play-event]");
  const eventShown = await page
    .waitForFunction(() => document.querySelector("[data-testid=now]")?.dataset.kind === "version", null, { timeout: 4000 })
    .then(() => true, () => false);
  ok(eventShown && /Событие версии H2/.test(await page.textContent("[data-testid=now]")), "событие версии подписано: «Событие версии H2», не наблюдение");
  await page.waitForTimeout(4000);
  ok((await page.$("[data-testid=crash-scene]")) === null, "событие версии H2 играет 5 с — сцена не упала");
  if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");
  const t1 = await page.evaluate(() => window.nitScene?.getState().t ?? null);
  await page.click("[data-testid=tl-play]");
  await page.waitForTimeout(4000);
  const t2 = await page.evaluate(() => window.nitScene?.getState().t ?? null);
  ok((await page.$("[data-testid=crash-scene]")) === null && t2 !== t1, `плеер играет 4 с — время идёт (${t1} → ${t2}), сцена цела`);
  if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");

  // 7. Слои: нити, связи, люди и режим сцены — в одном месте
  await page.click("[data-testid=layers]");
  await page.locator("[data-testid=layers-mode]").waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
  ok((await page.locator("[data-testid=load-bpa]").isVisible()) && /комнат|скан|план/.test(await page.textContent("[data-testid=layers-mode]")), "«Слои»: нити брызг и режим сцены");
  await close();
  ok(!(await page.locator("[data-testid=load-bpa]").isVisible()) && (await page.getAttribute("[data-testid=layers]", "aria-expanded")) === "false", "«Слои» закрываются по Esc");

  // 8. Отчёт: ссылка на материал открывает его рядом, чтение продолжается с того же места
  await go("report");
  const ref = page.locator('[data-testid=report-doc] .ref-link[data-ref^="src_"]').nth(2);
  await ref.waitFor({ timeout: 15000 }).catch(() => {});
  if ((await ref.count()) > 0) {
    await ref.scrollIntoViewIfNeeded();
    const before = await scrollOf("report");
    await ref.click();
    await page.waitForTimeout(400);
    ok((await page.locator("[data-testid=source-sheet]").count()) === 1 && Math.abs((await scrollOf("report")) - before) <= 2, "отчёт: материал открыт в панели, место чтения то же");
    await close();
    ok(await page.evaluate(() => document.activeElement?.classList.contains("ref-link")), "отчёт: после Esc фокус на той же ссылке");
  } else ok(false, "отчёт: нет ссылок на материалы");

  // 9. Другое дело — с чистого листа; там тоже играет плеер
  await page.selectOption("[data-testid=case]", "stairs-02");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "stairs-02", null, { timeout: 8000 });
  await page.waitForTimeout(1200);
  ok(url() === "?case=stairs-02", `другое дело: адрес без прошлого выбора (${url()})`);
  ok((await inspector().count()) === 0 && (await section()) === "place" && (await page.locator("[data-testid=return-back]").count()) === 0,
    "другое дело: панель закрыта, раздел — место происшествия, возврата нет");
  ok((await page.evaluate(() => window.nitScene?.getState().selectedId ?? null)) === null, "другое дело: выбор из прошлого дела не перенесён");
  const s1 = await page.evaluate(() => window.nitScene?.getState().t ?? null);
  await page.click("[data-testid=tl-play]");
  await page.waitForTimeout(2500);
  const s2 = await page.evaluate(() => window.nitScene?.getState().t ?? null);
  ok(s2 !== s1 && (await page.$("[data-testid=crash-scene]")) === null, "лестница: плеер играет, сцена цела");
  if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");
  await page.goBack();
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "lab-305", null, { timeout: 8000 });
  await page.waitForTimeout(1200);
  ok((await section()) === "report", "«Назад» браузера возвращает в прошлое дело и раздел");

  ok(external.length === 0, "внешних запросов нет" + (external.length ? ": " + [...new Set(external)].join(", ") : ""));
  ok(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  await browser.close();
  console.log(failed ? `[${MODE}] провалено проверок: ${failed}` : `[${MODE}] все проверки пройдены`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`[${MODE}] тест упал:`, e.message);
  process.exit(1);
});
