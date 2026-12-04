// Сквозной тест по демо из docs/pitch.md. Запуск: python tests/e2e/run.py (поднимает сервер в режимах cache и off).
// Вручную: NIT_E2E_BASE=http://127.0.0.1:8000 NIT_E2E_MODE=off node tests/e2e/demo.cjs
//
// Шаги: дело → эксперт по крови и нити в сцене → показания Белова: «противоречит» → оригинал СКУД →
// матрица версий: H2 первая → физика и сверка: H1 не согласуется с уликами → перемотка 20:05 → 20:12 (фигура Лебедева) →
// призрак версии H2.
// Любой запрос не к локальному серверу обрывается и считается ошибкой: показ должен работать без сети.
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
    await page.waitForTimeout(150);
  };
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${MODE}-${name}.png`) });

  // 1. Дело
  await page.goto(`${BASE}/?case=lab-305`);
  await page.waitForSelector(".scene-root", { timeout: 15000 });
  await page.waitForTimeout(1500);
  const mode = await page.getAttribute(".scene-root", "data-mode");
  ok(WEBGL ? mode !== "plan" : mode === "plan", `сцена открылась в режиме «${mode}»`);

  // 2. Эксперт по крови → нити в сцене
  await page.click("[data-testid=desk-expert]");
  await page.click("[data-testid=expert-run]");
  await page.waitForSelector("[data-testid=angles] tbody tr", { timeout: 10000 });
  ok((await page.locator("[data-testid=angles] tbody tr").count()) === 12, "кровь: углы 12 пятен");
  await page.waitForFunction(() => Number(document.querySelector(".scene-root")?.dataset.threads) > 0, null, { timeout: 5000 });
  ok((await page.getAttribute(".scene-root", "data-threads")) === "12", "кровь: в сцене 12 нитей от пятен");
  const llmState = await page.textContent("[data-testid=llm-state]");
  ok(MODE.startsWith("off") ? /ручной режим/.test(llmState) : /ручной режим|кэш|принято|ИИ/i.test(llmState), `кровь: состояние ИИ — «${llmState.trim().slice(0, 60)}»`);
  await page.waitForTimeout(1600); // нити растут 1,5 с
  await shot("1-blood");

  // 3. Показания Белова → «противоречит» → оригинал СКУД
  await page.click("[data-testid=desk-statements]");
  await page.click("[data-testid=example-claims]");
  await page.waitForSelector("[data-claim-row]");
  await page.click("[data-testid=check-claims]");
  await page.waitForTimeout(700);
  const row = page.locator("[data-claim-row]").filter({ has: page.locator('input[value*="не возвращался"]') });
  ok((await row.count()) === 1, "показания: есть утверждение «больше не возвращался»");
  ok(/противоречит/.test(await row.locator(".claim-result").textContent()), "показания: «противоречит»");
  await row.locator("[data-chip]").first().click();
  ok(/СКУД/.test(await sheet()), "статус → оригинал СКУД (1 клик)");
  await shot("2-statement");
  await close();

  // 4. Матрица версий → H2 первая
  await page.click("[data-testid=desk-matrix]");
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
  await shot("3-matrix");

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
  await shot("3b-review");
  await page.click("[data-review=H1]");

  // 5. Перемотка: 20:05 → 20:07 → 20:12, затем версия H2
  await page.click("[data-testid=desk-timeline]");
  await page.click("[data-point=obs_belov_in_2005]");
  await close();
  ok((await page.textContent(".scene-clock")) === "20:05", "перемотка: 20:05 — вход Белова");
  await page.click("[data-testid=tl-next]");
  await page.click("[data-testid=tl-next]");
  await page.waitForTimeout(300);
  ok((await page.textContent(".scene-clock")) === "20:12", "перемотка: «следующее наблюдение» дважды → 20:12");
  ok(/Лебедев/.test(await page.textContent("[data-testid=tl-status]")), "20:12: строка состояния называет наблюдение");
  ok(/lebedev:observed:standing/.test(await page.getAttribute(".scene-root", "data-people")), "20:12: Лебедев в сцене — фигура по наблюдению");
  await page.selectOption(".scene-version select", "H2");
  await page.waitForTimeout(400);
  ok(/Версия H2/.test(await page.textContent("[data-testid=version-band]")), "версия H2 на шкале подписана");
  await shot("4-rewind");

  // Воспроизведение: несколько секунд подряд — сцена не падает (раньше через ~50 кадров React останавливал её, #185)
  await page.click("[data-testid=play-event]");
  await page.waitForTimeout(5000);
  ok((await page.$("[data-testid=crash-scene]")) === null, "событие версии H2 играет 5 с — сцена не упала");
  // остановить, если ещё играет, и запустить плеер заново
  if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");
  const t1 = await page.evaluate(() => window.nitScene?.getState().t ?? null);
  await page.click("[data-testid=tl-play]");
  await page.waitForTimeout(4000);
  const t2 = await page.evaluate(() => window.nitScene?.getState().t ?? null);
  ok((await page.$("[data-testid=crash-scene]")) === null && t2 !== t1, `плеер играет 4 с — время идёт (${t1} → ${t2}), сцена цела`);
  if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");

  ok(external.length === 0, "внешних запросов нет" + (external.length ? ": " + [...new Set(external)].join(", ") : ""));
  ok(errors.length === 0, "ошибок в консоли нет" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  await browser.close();
  console.log(failed ? `[${MODE}] провалено проверок: ${failed}` : `[${MODE}] все проверки пройдены`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`[${MODE}] тест упал:`, e.message);
  process.exit(1);
});
