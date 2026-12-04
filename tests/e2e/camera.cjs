// Сквозная проверка «План → 3D» и «Показать в 3D / на плане» (задание 20). Запуск: python tests/e2e/camera.py
// Вручную: NIT_E2E_BASE=http://127.0.0.1:8000 node tests/e2e/camera.cjs
//
// 1. lab-305: первый кадр 3D — вид сверху, углы пола там же, где стены плана; выбранная метка там же; потом наклон
//    к обзору, объектив обычный; выбор, версия и момент на месте. Обратно — облёт и подъём в тот же кадр сверху,
//    затем план; передумали посреди выхода — камера возвращается.
// 2. stairs-02: «Показать в 3D» у метки на плане — камера подходит к улике; «Показать на плане» в 3D — метка пульсирует.
// 3. lab-305: «Показать в 3D» из карточки у брызг на стене; повторный выбор и мышь прерывают подвод камеры.
// 4. Быстрые повторные переключения и уход из раздела посреди перехода — ничего не залипает.
// 5. Событие версии на плане: пауза, перемотка, переход в 3D — те же участники.
// 6. Матрица → сцена → возврат.
// 7. «Уменьшить движение»: сразу целевой кадр, без смешения и наклона. 8. Без WebGL: план и объяснение.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.NIT_E2E_BASE || "http://127.0.0.1:8000";
const OUT = process.env.NIT_E2E_OUT || path.join(__dirname, "out", "camera");
const GL = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const NO_GL = ["--disable-webgl", "--disable-webgl2", "--disable-3d-apis"];

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FAIL"} ${msg}`);
  if (!cond) failed++;
};

async function newPage(browser, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, ...opts });
  const page = await context.newPage();
  page.errors = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/GPU stall|GL Driver|THREE\.Clock|WebGL/.test(m.text())) page.errors.push(m.text());
  });
  page.on("pageerror", (e) => page.errors.push("pageerror: " + e.message));
  return page;
}

const url = (page) => new URLSearchParams(new URL(page.url()).search);
const stageBox = (page) => page.locator("[data-testid=place-stage]").boundingBox();
const shot = async (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), clip: await stageBox(page) });
const phase = (page) => page.evaluate(() => window.nitEntry?.getState().entry?.phase ?? null);
const cam = (page, fn, arg) => page.evaluate(([fn, arg]) => (window.nitCamera ? window.nitCamera[fn](arg) : null), [fn, arg]);
const settled = (page, ms = 9000) =>
  page.waitForFunction(
    () => {
      const st = window.nitStage?.getState();
      const e = window.nitEntry?.getState().entry;
      return st && !st.target && !st.blend && (!e || e.phase === "done") && window.nitCamera && !window.nitCamera.flying();
    },
    null,
    { timeout: ms },
  );

/** Открыть дело на плане и дать сцене тихо загрузиться (она монтируется через 1,2 с). */
async function openPlan(page, q) {
  await page.goto(`${BASE}/?${q}`);
  await page.waitForSelector("[data-testid=place-plan] .plan-tag", { timeout: 20000 });
  await page.waitForTimeout(2600);
}

/** Где на экране точка пола (м): доли поля раздела. */
async function onStage(page, p) {
  const [x, y] = await cam(page, "project", p);
  return [(x + 1) / 2, (1 - y) / 2];
}

/** Стены плана: доли поля раздела. */
const wallsFrame = (page) =>
  page.evaluate(() => {
    const s = document.querySelector("[data-testid=place-stage]").getBoundingClientRect();
    const r = document.querySelector("[data-testid=place-plan] .siteplan-walls").getBoundingClientRect();
    return { x: (r.left - s.left) / s.width, y: (r.top - s.top) / s.height, w: r.width / s.width, h: r.height / s.height };
  });

/** Центр метки в поле раздела, px. */
async function tagAt(page, sel) {
  const b = await page.locator(sel).first().boundingBox();
  const s = await stageBox(page);
  return b ? [b.x + b.width / 2 - s.x, b.y + b.height / 2 - s.y] : null;
}

/** Не начинать наклон: первый кадр сверху остаётся на экране (только для проверки совпадения с планом). */
const holdTop = (page) =>
  page.evaluate(() => {
    const st = window.nitEntry;
    window.__nitSet = st.setState;
    st.setState = (p, r) => {
      const next = typeof p === "function" ? p(st.getState()) : p;
      if (next?.entry?.phase === "go") {
        window.__nitHeld = next;
        return;
      }
      return window.__nitSet(p, r);
    };
  });
const releaseTop = (page) =>
  page.evaluate(() => {
    window.nitEntry.setState = window.__nitSet;
    if (window.__nitHeld) window.nitEntry.setState(window.__nitHeld);
  });

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: GL });
  const rooms = { "lab-305": [6, 4], "stairs-02": [2.8, 6] };

  // 1. lab-305: кадр сверху совпадает с планом, затем наклон к обзору
  {
    const page = await newPage(browser);
    await openPlan(page, "case=lab-305&sel=mug&h=H2&t=720");
    const before = url(page);
    const plan = await wallsFrame(page);
    const planTag = await tagAt(page, '[data-testid=place-plan] .plan-tag[data-marker="mug"]');
    await shot(page, "1-plan");
    await holdTop(page);
    const t0 = Date.now();
    await page.click("[data-testid=view-3d]");
    // план виден, пока сцена не нарисовала первый кадр
    const planWhileCut = await page.evaluate(() => !document.querySelector("[data-testid=place-plan]").hidden);
    await page.waitForFunction(() => new URLSearchParams(location.search).get("v") === "3d", null, { timeout: 15000 });
    await page.waitForTimeout(400);
    ok(planWhileCut, "план остаётся на экране, пока первый кадр 3D не готов");
    const [w, d] = rooms["lab-305"];
    const a = await onStage(page, [0, 0, 0]);
    const b = await onStage(page, [w, 0, d]);
    const err = Math.max(Math.abs(a[0] - plan.x), Math.abs(a[1] - plan.y), Math.abs(b[0] - plan.x - plan.w), Math.abs(b[1] - plan.y - plan.h));
    ok(err < 0.006, `первый кадр сверху: углы пола там же, где стены плана (расхождение ${(err * 100).toFixed(2)} % поля)`);
    ok(a[0] < b[0] && a[1] < b[1], "ориентация как на плане: x вправо, z вниз, без поворота");
    const fov = await cam(page, "fov");
    ok(fov < 20, `длинный объектив сверху: ${fov.toFixed(1)}° — верх стен почти не раздут перспективой`);
    const tag3d = await tagAt(page, '.scene-tag button[aria-pressed="true"]');
    const dTag = tag3d && Math.hypot(tag3d[0] - planTag[0], tag3d[1] - planTag[1]);
    ok(dTag !== null && dTag < 14, `выбранная метка в 3D там же, где на плане (${dTag?.toFixed(1)} px), и подсвечена`);
    await shot(page, "2-sverhu");
    await releaseTop(page);
    await page.waitForFunction(() => window.nitCamera?.flying(), null, { timeout: 3000 }).catch(() => {});
    ok((await cam(page, "kind")) === "tilt", "после смешения камера наклоняется (не перелёт по прямой)");
    await page.waitForTimeout(900);
    await shot(page, "3-naklon");
    await settled(page);
    const fov2 = await cam(page, "fov");
    ok(Math.abs(fov2 - 45) < 0.01, `в конце обычный объектив: ${fov2.toFixed(2)}°`);
    const after = url(page);
    ok(["sel", "h", "t"].every((k) => after.get(k) === before.get(k)), `выбор, версия и момент на месте (${after.toString()})`);
    ok(Date.now() - t0 < 8000, `переход занял ${((Date.now() - t0) / 1000).toFixed(1)} с`);
    await shot(page, "4-obzor");

    // «3D → План» — в обратном порядке: облёт и подъём в кадр сверху, совпадающий с планом, затем план проявляется
    await page.click("[data-testid=view-plan]");
    await page.waitForFunction(() => window.nitCamera?.kind() === "untilt", null, { timeout: 4000 }).catch(() => {});
    const during = await page.evaluate(() => {
      const plan = document.querySelector("[data-testid=place-plan]");
      return { blend: document.querySelector("[data-testid=place-stage]").dataset.blend ?? null, opacity: getComputedStyle(plan).opacity, kind: window.nitCamera?.kind() };
    });
    ok(during.kind === "untilt" && during.blend === "prePlan" && during.opacity === "0", `обратно: камера выравнивается под план, план пока прозрачен (${JSON.stringify(during)})`);
    await page.waitForTimeout(700);
    await shot(page, "4b-obratno");
    await page.waitForFunction(() => new URLSearchParams(location.search).get("v") !== "3d", null, { timeout: 8000 });
    await settled(page);
    const plan2 = await wallsFrame(page);
    const a2 = await onStage(page, [0, 0, 0]);
    const b2 = await onStage(page, [w, 0, d]);
    const err2 = Math.max(Math.abs(a2[0] - plan2.x), Math.abs(a2[1] - plan2.y), Math.abs(b2[0] - plan2.x - plan2.w), Math.abs(b2[1] - plan2.y - plan2.h));
    ok(err2 < 0.006, `обратно: последний кадр 3D сверху совпадает с планом (расхождение ${(err2 * 100).toFixed(2)} % поля)`);
    const shownBack = await page.evaluate(() => ({ plan: !document.querySelector("[data-testid=place-plan]").hidden, three: !!document.querySelector(".place-3d[data-shown]") }));
    ok(shownBack.plan && !shownBack.three, "обратно: на экране план, сцена скрыта");
    const back = url(page);
    ok(["sel", "h", "t"].every((k) => back.get(k) === before.get(k)), `обратно: выбор, версия и момент на месте (${back.toString()})`);

    // передумали посреди выхода — камера возвращается туда, где была
    await page.click("[data-testid=view-3d]");
    await settled(page);
    const probe2 = await onStage(page, [3, 0, 2]);
    await page.click("[data-testid=view-plan]");
    await page.waitForFunction(() => window.nitCamera?.kind() === "untilt", null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(300);
    await page.click("[data-testid=view-3d]");
    await settled(page);
    const probe3 = await onStage(page, [3, 0, 2]);
    const drift = Math.hypot(probe3[0] - probe2[0], probe3[1] - probe2[1]);
    ok(url(page).get("v") === "3d" && Math.abs((await cam(page, "fov")) - 45) < 0.01 && drift < 0.01, `передумали посреди выхода: камера вернулась на место (сдвиг ${(drift * 100).toFixed(2)} % поля)`);
    ok(await page.evaluate(() => document.querySelector("[data-testid=place-plan]").hidden), "передумали: план снова скрыт");
    ok(page.errors.length === 0, `нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await page.context().close();
  }

  // 2. stairs-02: «Показать в 3D» у метки на плане, «Показать на плане» у метки в 3D
  {
    const page = await newPage(browser);
    await openPlan(page, "case=stairs-02");
    const plan = await wallsFrame(page);
    await holdTop(page);
    await page.click("[data-testid=view-3d]");
    await page.waitForFunction(() => new URLSearchParams(location.search).get("v") === "3d", null, { timeout: 15000 });
    await page.waitForTimeout(400);
    const [w, d] = rooms["stairs-02"];
    const a = await onStage(page, [0, 0, 0]);
    const b = await onStage(page, [w, 0, d]);
    const err = Math.max(Math.abs(a[0] - plan.x), Math.abs(a[1] - plan.y), Math.abs(b[0] - plan.x - plan.w), Math.abs(b[1] - plan.y - plan.h));
    ok(err < 0.006, `stairs-02: кадр сверху совпадает с планом (расхождение ${(err * 100).toFixed(2)} %)`);
    await releaseTop(page);
    await settled(page);
    await page.click("[data-testid=view-plan]");
    await settled(page);
    await page.click('[data-testid=place-plan] .plan-tag[data-marker="pat_step_wall"]');
    await page.waitForSelector("[data-testid=tag-show-3d]", { timeout: 5000 });
    await page.click("[data-testid=tag-show-3d]");
    await page.waitForFunction(() => window.nitCamera?.flying(), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(700);
    await shot(page, "5-lestnica-podvod");
    await settled(page);
    const s = await stageBox(page);
    const t = await tagAt(page, '.scene-tag button[aria-pressed="true"]');
    ok(url(page).get("sel") === "pat_step_wall" && url(page).get("v") === "3d", "«Показать в 3D» у метки: 3D, выбор тот же");
    ok(t && Math.abs(t[0] / s.width - 0.5) < 0.3 && Math.abs(t[1] / s.height - 0.5) < 0.3, `камера подошла к улике: метка у центра кадра (${t?.map((v) => Math.round(v))})`);
    await shot(page, "6-lestnica-ulika");
    await page.click("[data-testid=tag-show-plan]");
    await page.waitForFunction(() => new URLSearchParams(location.search).get("v") !== "3d", null, { timeout: 5000 });
    ok((await page.getAttribute("[data-testid=place-plan] .plan-tag[data-on]", "data-marker")) === "pat_step_wall", "«Показать на плане»: на плане выбрана та же метка");
    ok((await page.locator("[data-testid=place-plan] .plan-tag[data-ping]").count()) === 1, "«Показать на плане»: метка пульсирует");
    ok(page.errors.length === 0, `stairs-02: нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await page.context().close();
  }

  // 3. lab-305: «Показать в 3D» из карточки; повторный выбор и мышь прерывают подвод камеры
  {
    const page = await newPage(browser);
    await openPlan(page, "case=lab-305");
    await page.click('[data-testid=place-plan] .plan-tag[data-marker="pat_wall_impact"]');
    await page.waitForSelector("[data-testid=inspector] [data-testid=show-in-3d]", { timeout: 5000 });
    await page.click("[data-testid=inspector] [data-testid=show-in-3d]");
    await settled(page);
    const s = await stageBox(page);
    const t = await tagAt(page, '.scene-tag button[aria-pressed="true"]');
    ok(t && Math.abs(t[0] / s.width - 0.5) < 0.3 && Math.abs(t[1] / s.height - 0.5) < 0.35, `карточка → 3D: брызги на стене в кадре (${t?.map((v) => Math.round(v))})`);
    await shot(page, "7-stena");
    ok((await page.locator("[data-testid=inspector] [data-testid=show-on-plan]").count()) === 1, "в 3D у карточки — «Показать на плане»");

    // повторный выбор посреди подвода: камера идёт к новой улике
    await page.click("[data-testid=inspector] [data-testid=show-on-plan]");
    await settled(page);
    await page.click('[data-testid=place-plan] .plan-tag[data-marker="mug"]');
    await page.click("[data-testid=tag-show-3d]");
    await page.waitForFunction(() => window.nitCamera?.flying() && window.nitCamera.kind() === "tilt", null, { timeout: 8000 });
    await page.waitForTimeout(500);
    await page.locator('.scene-tag button[data-marker="ladder"]').click({ force: true });
    // новый перелёт начинается в ближайшем кадре сцены; на медленном рендере кадр бывает дольше 150 мс
    await page.waitForFunction(() => window.nitCamera?.kind() === "arc", null, { timeout: 3000 }).catch(() => {});
    const re = { sel: url(page).get("sel"), kind: await cam(page, "kind") };
    ok(re.sel === "ladder" && re.kind === "arc", `повторный выбор прерывает подвод: камера идёт к стремянке (${JSON.stringify(re)})`);
    await settled(page);

    // мышь прерывает наклон там, где он есть
    await page.click("[data-testid=view-plan]");
    await settled(page);
    await page.click("[data-testid=view-3d]");
    await page.waitForFunction(() => window.nitCamera?.flying() && window.nitCamera.kind() === "tilt", null, { timeout: 8000 });
    await page.waitForTimeout(400);
    const c = await page.locator(".place-3d canvas").boundingBox();
    await page.mouse.move(c.x + c.width * 0.5, c.y + c.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width * 0.5 + 60, c.y + c.height * 0.5 + 10, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    ok(!(await cam(page, "flying")), "мышь прерывает наклон, камера остаётся у человека");
    // уход из раздела прерывает подвод
    await page.click("[data-testid=view-plan]");
    await settled(page);
    await page.click('[data-testid=place-plan] .plan-tag[data-marker="mug"]');
    await page.click("[data-testid=tag-show-3d]");
    await page.waitForFunction(() => window.nitCamera?.flying(), null, { timeout: 8000 });
    await page.click("[data-testid=section-materials]");
    await page.waitForTimeout(300);
    ok(!(await cam(page, "flying")), "уход из раздела прерывает подвод камеры");
    ok(page.errors.length === 0, `lab-305, карточка: нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await page.context().close();
  }

  // 4. Быстрые повторные переключения и уход из раздела посреди перехода
  {
    const page = await newPage(browser);
    await openPlan(page, "case=lab-305&sel=mug");
    for (const v of ["3d", "plan", "3d", "plan", "3d"]) {
      await page.click(`[data-testid=view-${v}]`);
      await page.waitForTimeout(90);
    }
    await settled(page, 12000).catch(() => {});
    const st = await page.evaluate(() => ({ stage: window.nitStage.getState(), e: window.nitEntry.getState().entry?.phase ?? null }));
    ok(url(page).get("v") === "3d" && !st.stage.target && !st.stage.blend && (st.e === null || st.e === "done"), `5 быстрых переключений: итог «3D», переход не залип (${JSON.stringify({ target: st.stage.target, blend: st.stage.blend, entry: st.e })})`);
    ok(Math.abs((await cam(page, "fov")) - 45) < 0.01 && url(page).get("sel") === "mug", "после серии переключений объектив обычный, выбор на месте");
    const shown = await page.evaluate(() => ({ plan: !document.querySelector("[data-testid=place-plan]").hidden, three: !!document.querySelector(".place-3d[data-shown]") }));
    ok(!shown.plan && shown.three, "видна только сцена, план скрыт");

    await page.click("[data-testid=view-plan]");
    await settled(page);
    await page.click("[data-testid=view-3d]");
    await page.waitForTimeout(60);
    await page.click("[data-testid=section-materials]");
    await page.waitForTimeout(1500);
    const left = await page.evaluate(() => ({ s: document.querySelector(".ws")?.dataset.section, stage: window.nitStage.getState(), e: window.nitEntry.getState().entry?.phase ?? null }));
    ok(left.s === "materials" && !left.stage.target && !left.stage.blend && left.e !== "cut" && left.e !== "ready", `уход из раздела посреди перехода: остались в материалах, переход отменён (${JSON.stringify({ entry: left.e })})`);
    await page.click("[data-testid=section-place]");
    await page.waitForTimeout(500);
    ok(url(page).get("v") !== "3d" && !(await page.evaluate(() => document.querySelector("[data-testid=place-plan]").hidden)), "вернулись — на месте план, как его оставили");
    await page.click("[data-testid=view-3d]");
    await settled(page);
    ok(url(page).get("v") === "3d" && Math.abs((await cam(page, "fov")) - 45) < 0.01, "после отмены переход в 3D снова работает");
    ok(page.errors.length === 0, `переключения: нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await page.context().close();
  }

  // 5. Событие версии на плане: пауза, перемотка, переход в 3D
  {
    const page = await newPage(browser);
    // версии H1 и H2 — учебный пример детектива (на чистом сервере их ещё нет)
    await page.goto(`${BASE}/?case=lab-305&s=versions`);
    await page.waitForSelector("[data-testid=score-H2], [data-testid=example-hypotheses]", { timeout: 20000 });
    if ((await page.locator("[data-testid=score-H2]").count()) === 0) {
      await page.click("[data-testid=example-hypotheses]");
      await page.waitForSelector("[data-testid=score-H2]", { timeout: 10000 });
    }
    await openPlan(page, "case=lab-305");
    await page.selectOption("[data-testid=version-select]", "H2");
    await page.waitForSelector("[data-testid=play-event]", { timeout: 5000 });
    await page.click("[data-testid=play-event]");
    await page.waitForFunction(() => document.querySelector("[data-testid=now]")?.dataset.kind === "version", null, { timeout: 6000 });
    await page.waitForTimeout(900);
    if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");
    const tPause = await page.evaluate(() => window.nitScene.getState().t);
    await page.waitForTimeout(600);
    ok((await page.evaluate(() => window.nitScene.getState().t)) === tPause, "пауза: время стоит");
    const people = () => page.$$eval("[data-testid=place-plan] [data-figure]", (els) => els.map((e) => `${e.dataset.figure}:${e.dataset.kind}`));
    const onPlan = await people();
    ok(onPlan.some((p) => p.endsWith(":version")), `на плане участники события версии: ${onPlan.join(", ")}`);
    await shot(page, "8-sobytie-plan");
    await page.click("[data-testid=tl-prev]");
    await page.waitForTimeout(300);
    const tBack = await page.evaluate(() => window.nitScene.getState().t);
    ok(tBack < tPause, `перемотка назад: ${tPause} → ${tBack} с`);
    await page.click("[data-testid=play-event]");
    await page.waitForFunction(() => document.querySelector("[data-testid=now]")?.dataset.kind === "version", null, { timeout: 6000 });
    await page.waitForTimeout(700);
    if ((await page.getAttribute("[data-testid=tl-play]", "aria-pressed")) === "true") await page.click("[data-testid=tl-play]");
    const t2 = await page.evaluate(() => window.nitScene.getState().t);
    const planIds = (await people()).map((p) => p.split(":")[0]).sort();
    await page.click("[data-testid=view-3d]");
    await settled(page);
    const in3d = (await page.getAttribute(".scene-root", "data-people")).split(" ").filter(Boolean).map((p) => p.split(":")[0]).sort();
    ok((await page.evaluate(() => window.nitScene.getState().t)) === t2, "переход в 3D не двигает момент");
    ok(JSON.stringify(planIds) === JSON.stringify(in3d), `в 3D те же участники, что на плане: ${in3d.join(", ")}`);
    await shot(page, "9-sobytie-3d");
    ok(page.errors.length === 0, `событие версии: нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await page.context().close();
  }

  // 6. Матрица → сцена → возврат
  {
    const page = await newPage(browser);
    await page.goto(`${BASE}/?case=lab-305&s=versions`);
    const cell = page.locator('[data-cell-id="H2:H2p2"]');
    await cell.waitFor({ timeout: 10000 });
    await cell.click();
    await page.click("[data-testid=cell-detail] [data-testid=open-in-scene]");
    await page.waitForFunction(() => new URLSearchParams(location.search).get("v") === "3d", null, { timeout: 8000 });
    await settled(page);
    ok(/Вернуться к проверке H2/.test(await page.textContent("[data-testid=return-back]")), "матрица → сцена: кнопка «Вернуться к проверке H2»");
    ok(Math.abs((await cam(page, "fov")) - 45) < 0.01, "сцена из матрицы: обычный объектив");
    await page.click("[data-testid=return-back]");
    await page.waitForTimeout(600);
    ok(url(page).get("s") === "versions" && url(page).get("cell") === "H2:H2p2", "возврат: та же ячейка матрицы");
    ok(page.errors.length === 0, `матрица: нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await page.context().close();
  }

  // 7. «Уменьшить движение»: сразу целевой кадр
  {
    const page = await newPage(browser, { reducedMotion: "reduce" });
    await openPlan(page, "case=lab-305");
    await page.evaluate(() => {
      window.__blends = 0;
      window.nitStage.subscribe((s) => s.blend && window.__blends++);
    });
    await page.click('[data-testid=place-plan] .plan-tag[data-marker="mug"]');
    await page.click("[data-testid=tag-show-3d]");
    await page.waitForFunction(() => new URLSearchParams(location.search).get("v") === "3d", null, { timeout: 3000 });
    await page.waitForTimeout(500);
    ok((await page.evaluate(() => window.__blends)) === 0 && !(await cam(page, "flying")), "уменьшить движение: ни смешения, ни наклона");
    const s = await stageBox(page);
    const t = await tagAt(page, '.scene-tag button[aria-pressed="true"]');
    ok(t && Math.abs(t[0] / s.width - 0.5) < 0.3 && Math.abs(t[1] / s.height - 0.5) < 0.3 && Math.abs((await cam(page, "fov")) - 45) < 0.01, "уменьшить движение: сразу кадр на улику");
    await page.context().close();
  }
  await browser.close();

  // 8. Без WebGL: план и объяснение
  {
    const nogl = await chromium.launch({ args: NO_GL });
    const page = await newPage(nogl);
    await openPlan(page, "case=lab-305");
    await page.click('[data-testid=place-plan] .plan-tag[data-marker="mug"]');
    await page.waitForSelector("[data-testid=inspector] h3", { timeout: 5000 });
    ok((await page.locator("[data-testid=tag-show-3d]").count()) === 0 && (await page.locator("[data-testid=inspector] [data-testid=show-in-3d]").count()) === 0, "без WebGL: «Показать в 3D» не предлагается");
    ok(/Объёмная сцена недоступна/.test((await page.textContent("[data-testid=no-3d]")) ?? ""), "без WebGL: в карточке объяснение, улика на плане");
    ok((await page.getAttribute("[data-testid=place-plan] .plan-tag[data-on]", "data-marker")) === "mug", "без WebGL: улика выбрана на плане");
    await page.click("[data-testid=view-3d]");
    await page.waitForSelector("[data-testid=scene-fallback]", { timeout: 8000 });
    ok(true, "без WebGL: вид «3D» — план сверху с пояснением");
    ok(page.errors.length === 0, `без WebGL: нет ошибок в консоли${page.errors.length ? ": " + page.errors.join(" | ") : ""}`);
    await nogl.close();
  }

  console.log(failed ? `\nПроверка камеры: ошибок ${failed}` : "\nПроверка камеры: зелёный");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
