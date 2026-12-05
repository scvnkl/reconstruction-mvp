// Сквозная проверка задания 23. Запуск: python tests/e2e/scene_edit.py
// Вручную: NIT_E2E_BASE=… NIT_FILES=папка-с-komnata.nitscan node tests/e2e/scene_edit.cjs
//
// 1. Тема: по умолчанию тёмная, переключение на светлую сохраняется после перезагрузки.
// 2. Стандарт региона в шапке: США — футы на плане, форма отчёта NIJ; Китай — форма 现场勘验笔录; обратно РФ.
// 3. Метки улик: на стене — наклейка, на полу и на мебели — треугольник (lab-305).
// 4. Показательное дело: мебель выбирается, но не переставляется; PATCH отвечает 403.
// 5. Своё дело из скана: сдвиг кнопкой, поворот, перетаскивание в соседа — отказ с причиной, предмет на месте;
//    «Вернуть как в скане».
// 6. Сценарий на lab-305: стул подвинули (цель щелчком по плану), кружку бросили на стол → расчёт, проверки,
//    «Показать» на плане и в 3D, сохранение и удаление.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.NIT_E2E_BASE || "http://127.0.0.1:8000";
const OUT = process.env.NIT_E2E_OUT || path.join(__dirname, "out", "scene_edit");
const FILES = process.env.NIT_FILES;

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FAIL"} ${msg}`);
  if (!cond) failed++;
};
const pickRegion = async (page, r) => {
  await page.click("[data-testid=region]");
  await page.click(`[data-testid=region-list] [data-region="${r}"]`);
};

/** Миллиметры плана → точка экрана (та же матрица SVG, что у щелчка). */
const planPoint = (page, x, z) =>
  page.evaluate(([x, z]) => {
    const svg = document.querySelector("[data-testid=place-plan] svg.siteplan");
    const p = new DOMPoint(x, z).matrixTransform(svg.getScreenCTM());
    return [p.x, p.y];
  }, [x, z]);

const caseOf = (page, id) => page.evaluate(async (id) => (await fetch(`/api/cases/${id}`)).json(), id);
const centre = (f) => [(f.minMm[0] + f.maxMm[0]) / 2, (f.minMm[2] + f.maxMm[2]) / 2];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // 403 и 422 — ожидаемые ответы проверок ниже
  page.on("console", (m) => m.type() === "error" && !/40[34]|422/.test(m.text()) && errors.push(m.text()));
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

  // 1. тема
  await page.goto(`${BASE}/`);
  await page.waitForSelector("[data-testid=theme]");
  ok((await page.getAttribute("html", "data-theme")) === "dark", "тема по умолчанию — тёмная");
  await page.click("[data-testid=theme]");
  ok((await page.getAttribute("html", "data-theme")) === "light", "переключатель делает тему светлой");
  await page.reload();
  await page.waitForSelector("[data-testid=theme]");
  ok((await page.getAttribute("html", "data-theme")) === "light", "светлая тема сохраняется после перезагрузки");
  await shot("1-light");
  await page.click("[data-testid=theme]");

  // 2–3. регион и метки
  await page.goto(`${BASE}/?case=lab-305&s=place&v=plan`);
  await page.waitForSelector("[data-testid=place-plan] .plan-tag[data-marker]", { timeout: 20000 });
  const shape = (id) => page.getAttribute(`[data-testid=place-plan] .plan-tag[data-marker="${id}"]`, "data-shape");
  ok((await shape("pat_wall_impact")) === "sticker", "брызги на стене — наклейка");
  ok((await shape("pat_floor_drips")) === "tent" && (await shape("mug")) === "tent", "капли на полу и кружка на мойке — треугольник");
  // переключатель стандарта: свой список с флагами (в пунктах <select> картинок не бывает)
  await page.click("[data-testid=region]");
  await page.waitForSelector("[data-testid=region-list]");
  const flags = await page.$$eval("[data-testid=region-list] [role=option]", (els) => els.map((e) => `${e.dataset.region}:${e.querySelector("svg.flag")?.dataset.flag ?? "-"}`));
  ok(flags.join(" ") === "ru:ru us:us eu:eu cn:cn", `у каждого региона в списке свой флаг (${flags.join(" ")})`);
  ok((await page.getAttribute("[data-testid=region-list] [data-region=ru]", "aria-selected")) === "true" && (await page.getAttribute("[data-testid=region] svg.flag", "data-flag")) === "ru", "выбран РФ: флаг России на кнопке и галочка в списке");
  await page.keyboard.press("Escape");
  ok((await page.locator("[data-testid=region-list]").count()) === 0 && (await page.evaluate(() => document.activeElement?.dataset.testid)) === "region", "Esc закрывает список, фокус на кнопке");
  // клавиатура: ↓ открывает, ↓ ↓ — к ЕС, Enter выбирает
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  ok((await page.getAttribute("[data-testid=region]", "data-region")) === "eu" && (await page.getAttribute("[data-testid=region] svg.flag", "data-flag")) === "eu", "с клавиатуры выбран ЕС, на кнопке флаг ЕС");
  await pickRegion(page, "us");
  await page.waitForTimeout(300);
  const dims = await page.locator("[data-testid=place-plan] .siteplan-dims text").allTextContents();
  ok(dims.some((t) => /′/.test(t)), `США: размеры плана в футах (${dims.join(", ")})`);
  ok(/3 фута/.test(await page.locator("[data-testid=place-plan] .siteplan-scale text").textContent()), "США: линейка 3 фута");
  ok(/самоклеящийся/.test(await page.locator("[data-testid=plan-legend]").textContent()), "США: в легенде — самоклеящийся маркер");
  await shot("2-us-plan");
  await page.goto(`${BASE}/?case=lab-305&s=report`);
  await page.waitForSelector("[data-testid=report-form]", { timeout: 20000 });
  ok(/Crime Scene Report/.test(await page.locator("[data-testid=report-form]").textContent()), "США: форма отчёта NIJ");
  await pickRegion(page, "cn");
  await page.waitForFunction(() => /现场勘验笔录/.test(document.querySelector("[data-testid=report-form]")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
  ok(/现场勘验笔录/.test(await page.locator("[data-testid=report-form]").textContent()), "Китай: форма 现场勘验笔录");
  const md = await page.evaluate(async () => (await fetch("/api/cases/lab-305/report?standard=cn")).text());
  ok(/年/.test(md) && /物证/.test(md), "Китай: дата 年月日 и таблички 物证 в отчёте");
  await pickRegion(page, "ru");

  // 4. показательное дело: мебель не переставляется
  await page.goto(`${BASE}/?case=lab-305&s=place&v=plan`);
  await page.waitForSelector("[data-testid=place-plan] rect[data-furniture=chair]", { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.click("[data-testid=place-plan] rect[data-furniture=chair]", { force: true });
  await page.waitForSelector("[data-testid=inspector][data-kind=object]");
  ok((await page.locator("[data-testid=furniture-readonly]").count()) === 1 && (await page.locator("[data-testid=furniture-edit]").count()) === 0, "показательное дело: мебель выбирается, правки нет");
  const code = await page.evaluate(async () => (await fetch("/api/cases/lab-305/furniture/chair", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: '{"yawDeg":10}' })).status);
  ok(code === 403, `показательное дело: PATCH мебели — ${code}`);

  // 5. своё дело
  const made = await page.evaluate(async (bytes) => {
    const r = await fetch("/api/cases/import-scan?title=" + encodeURIComponent("Комната для перестановки"), {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Uint8Array(bytes),
    });
    return (await r.json()).case;
  }, [...fs.readFileSync(path.join(FILES, "komnata.nitscan"))]);
  ok(!!made?.id, `своё дело из скана: ${made?.id}`);
  const own = (await caseOf(page, made.id)).case;
  const chair = own.furniture.find((f) => f.model === "chair");
  const other = own.furniture
    .filter((f) => f.id !== chair.id && !["door", "window"].includes(f.model) && f.minMm[1] < 50)
    .sort((a, b) => (b.maxMm[0] - b.minMm[0]) * (b.maxMm[2] - b.minMm[2]) - (a.maxMm[0] - a.minMm[0]) * (a.maxMm[2] - a.minMm[2]))[0];
  await page.goto(`${BASE}/?case=${own.id}&s=place&v=plan`);
  await page.waitForSelector(`[data-testid=place-plan] rect[data-furniture="${chair.id}"]`, { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.click(`[data-testid=place-plan] rect[data-furniture="${chair.id}"]`, { force: true });
  await page.waitForSelector("[data-testid=furniture-edit]");
  const [x0, z0] = centre(chair);
  const get = async () => (await caseOf(page, own.id)).case.furniture.find((f) => f.id === chair.id);
  let pick = null;
  for (const [btn, dx, dz] of [["fe-left", -100, 0], ["fe-right", 100, 0], ["fe-up", 0, -100], ["fe-down", 0, 100]]) {
    await page.click(`[data-testid=${btn}]`);
    await page.waitForTimeout(500);
    const f = await get();
    const [x, z] = centre(f);
    if (Math.abs(x - (x0 + dx)) < 2 && Math.abs(z - (z0 + dz)) < 2) {
      pick = btn;
      break;
    }
  }
  ok(pick !== null, `сдвиг кнопкой на 10 см (${pick ?? "все направления отклонены"})`);
  await page.click("[data-testid=fe-ccw]");
  await page.waitForTimeout(500);
  ok(((await get()).yawDeg ?? 0) === 15, "поворот на 15°");
  ok(!!(await get()).scanPose, "исходное положение из скана запомнено");
  const before = centre(await get());
  const a = await planPoint(page, ...before);
  const b = await planPoint(page, ...centre(other));
  await page.mouse.move(a[0], a[1]);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8);
  await page.mouse.up();
  await page.waitForSelector("[data-testid=fe-error]", { timeout: 5000 }).catch(() => {});
  const err = await page.locator("[data-testid=fe-error]").textContent().catch(() => "");
  ok(new RegExp(`«${other.label}»`).test(err), `перетаскивание в «${other.label}» отклонено: ${err}`);
  ok(JSON.stringify(centre(await get())) === JSON.stringify(before), "после отказа предмет на прежнем месте");
  await shot("3-refused");
  await page.click("[data-testid=fe-reset]");
  await page.waitForTimeout(600);
  const back = await get();
  ok(JSON.stringify(back.minMm) === JSON.stringify(chair.minMm) && !back.scanPose, "«Вернуть как в скане»");

  // 6. сценарий на lab-305
  await page.goto(`${BASE}/?case=lab-305&s=place&v=plan`);
  await page.waitForSelector("[data-testid=place-plan] .plan-tag[data-marker]", { timeout: 20000 });
  await page.waitForTimeout(1200);
  await page.click("[data-testid=tool-scenario]");
  await page.waitForSelector("[data-testid=scenario-panel]");
  await page.selectOption("[data-testid=scenario-add-object]", "chair");
  await page.selectOption("[data-testid=scenario-add-kind]", "move");
  await page.click("[data-testid=scenario-add-step]");
  ok((await page.locator("[data-testid=scenario-run]").isDisabled()), "без цели шаг не считается");
  await page.click("[data-testid=step-pick]");
  await page.waitForSelector("[data-testid=placing-bar]");
  const p = await planPoint(page, 2200, 1900);
  await page.mouse.click(p[0], p[1]);
  await page.selectOption("[data-testid=scenario-add-object]", "mug");
  await page.selectOption("[data-testid=scenario-add-kind]", "throw");
  await page.click("[data-testid=scenario-add-step]");
  await page.selectOption('[data-step="s2"] [data-testid=step-target]', "lab_bench");
  await page.fill('[data-step="s2"] [data-testid=step-time]', "18:00:05");
  await page.locator('[data-step="s2"] [data-testid=step-time]').blur();
  await page.click("[data-testid=scenario-run]");
  await page.waitForSelector("[data-testid=scenario-result]", { timeout: 10000 });
  ok((await page.getAttribute("[data-testid=scenario-result]", "data-verdict")) === "consistent", "стул подвинули, кружку бросили на стол — согласуется с физикой");
  const checks = await page.locator("[data-testid=step-result] li[data-check]").evaluateAll((els) => els.map((e) => `${e.dataset.check}:${e.dataset.status}`));
  ok(checks.includes("force:supported") && checks.includes("speed:supported"), `проверки сервера: ${checks.join(" ")}`);
  await page.click("[data-testid=scenario-show]");
  await page.waitForTimeout(1500);
  ok((await page.locator("[data-testid=plan-sim] [data-sim]").count()) === 2 && (await page.locator("[data-testid=tl-sim]").count()) === 1, "на плане — путь и предметы сценария, на шкале — его окно");
  await shot("4-scenario-plan");
  await page.waitForTimeout(5500);
  ok((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "false", "плеер остановился в конце сценария");
  await page.click("[data-testid=scenario-save]");
  await page.waitForSelector("[data-testid=scenario-saved] li");
  ok((await caseOf(page, "lab-305")).state.scenarios.length === 1, "сценарий сохранён в состоянии дела");
  await page.click("[data-testid=view-3d]");
  await page.waitForTimeout(3000);
  await page.click("[data-testid=scenario-show]");
  await page.waitForTimeout(2000);
  await shot("5-scenario-3d");
  await page.click("[data-testid=scenario-delete]");
  await page.waitForTimeout(500);
  ok((await caseOf(page, "lab-305")).state.scenarios.length === 0, "сценарий удалён");

  ok(errors.length === 0, `ошибок в консоли нет${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
  console.log(failed ? `\n${failed} проверок не прошли` : "\nВсе проверки прошли");
  process.exit(failed ? 1 : 0);
})();
