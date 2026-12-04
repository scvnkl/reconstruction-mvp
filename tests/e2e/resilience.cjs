// Интерфейс на испорченной копии дела (см. resilience.py): битый скан, пустой asset, t = null, без сети.
const { chromium } = require("playwright");
const BASE = process.env.NIT_E2E_BASE;
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "OK  " : "FAIL"} [ui] ${msg}`); if (!cond) failed++; };

(async () => {
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const crashes = [];
  page.on("pageerror", (e) => crashes.push(e.message));
  const origin = new URL(BASE).origin;
  await page.route("**/*", (r) => (r.request().url().startsWith(origin) || /^(data|blob):/.test(r.request().url()) ? r.continue() : r.abort()));
  await page.goto(`${BASE}/?case=lab-305`);
  await page.waitForSelector(".scene-root", { state: "attached", timeout: 15000 });
  await page.waitForFunction(() => document.querySelector(".scene-root")?.dataset.mode !== "mesh", null, { timeout: 15000 }).catch(() => {});
  const mode = await page.getAttribute(".scene-root", "data-mode");
  const reason = (await page.getAttribute("[data-testid=scene-mode]", "title")) || "";
  ok(mode === "primitives", `битый скан: сцена перешла на «${mode}»`);
  ok(/скан|меш|mesh|файл|загруз/i.test(reason), `причина видна в подсказке режима: «${reason.slice(0, 80)}»`);
  await page.screenshot({ path: "tests/e2e/out/resilience-scene.png" });

  await page.click("[data-testid=timeline-toggle]");
  await page.waitForTimeout(400);
  ok((await page.locator(".tracks-point").count()) === 6, "t = null: на шкале 6 точек, наблюдение без времени не рисуется");
  await page.click("[data-testid=tl-next]");
  ok((await page.textContent(".scene-clock")) === "19:40", "плеер шагает по наблюдениям со временем");

  await page.click("[data-testid=section-materials]");
  await page.click("[data-testid=tool-expert]");
  await page.click("[data-testid=expert-run]");
  await page.waitForSelector("[data-testid=angles] tbody tr");
  await page.waitForSelector("[data-testid=llm-state]");
  ok(/недоступна/.test(await page.textContent("[data-testid=llm-state]")), "эксперт без Ollama: «модель недоступна», числа есть");
  await page.click(".xp .panel-bar [data-chip]");
  await page.waitForSelector("[data-testid=source-sheet]");
  await page.waitForTimeout(500);
  ok(await page.locator("[data-testid=asset-broken]").count() === 1, "пустой файл фото: вместо сломанной картинки — пояснение");
  await page.screenshot({ path: "tests/e2e/out/resilience-asset.png" });
  await page.keyboard.press("Escape");

  await page.click("[data-testid=tool-statements]");
  await page.click("[data-testid=example-claims]");
  await page.click("[data-testid=check-claims]");
  await page.waitForTimeout(700);
  const row = page.locator("[data-claim-row]").filter({ has: page.locator('input[value*="не возвращался"]') });
  await row.locator("[data-chip]").first().click();
  ok(/Файла оригинала в учебном деле нет/.test(await page.textContent("[data-testid=source-sheet]")), "asset = \"\": карточка СКУД без ссылки на файл");
  // R3F сообщает через reportError даже ошибку, которую уже поймала граница сцены (SceneBoundary):
  // это не падение, режим откатился выше. Остальные необработанные ошибки — провал.
  const real = crashes.filter((m) => !/^Could not load .*broken\.glb/.test(m));
  ok(real.length === 0, "интерфейс не упал" + (real.length ? ": " + real.join(" | ") : ""));
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("тест упал:", e.message); process.exit(1); });
