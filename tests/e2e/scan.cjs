// Сквозная проверка «Своё дело из скана» (задание 21). Запуск: python tests/e2e/scan.py
// Вручную: NIT_E2E_BASE=… NIT_SCAN_RECT=комната.nitscan NIT_SCAN_L=угол.nitscan node tests/e2e/scan.cjs
//
// 1. Реестр: своих дел нет, у показательных нет кнопки «Удалить дело»; API не удаляет показательное дело (403).
// 2. Не тот файл — понятная ошибка, дело не создаётся.
// 3. Прямоугольная комната: итог импорта, своё дело в реестре, схема без меток, план с мебелью под углом, 3D.
// 4. Г-образная комната: контур пола на плане, 3D без ошибок.
// 5. Удаление своего дела в два нажатия; после перезагрузки его нет.
const { chromium } = require("playwright");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BASE = process.env.NIT_E2E_BASE || "http://127.0.0.1:8000";
const OUT = process.env.NIT_E2E_OUT || path.join(__dirname, "out", "scan");
const RECT = process.env.NIT_SCAN_RECT;
const L = process.env.NIT_SCAN_L;
const GL = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FAIL"} ${msg}`);
  if (!cond) failed++;
};

async function upload(page, title, file) {
  await page.fill("[data-testid=new-case-title]", title);
  await page.setInputFiles("[data-testid=new-case-file]", file);
  await page.click("[data-testid=new-case-submit]");
  await page.waitForSelector("[data-testid=new-case-done], .newcase-error", { timeout: 30000 });
}

async function to3d(page) {
  await page.click("[data-testid=view-3d]");
  await page
    .waitForFunction(() => {
      const e = window.nitEntry?.getState().entry;
      return (!e || e.phase === "done") && window.nitCamera && !window.nitCamera.flying();
    }, null, { timeout: 15000 })
    .catch(() => {});
  await page.waitForTimeout(800);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: GL });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/GPU stall|GL Driver|THREE\.Clock|WebGL|status of 4\d\d/.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  // 1. реестр до импорта
  await page.goto(BASE + "/");
  await page.waitForSelector("[data-testid=new-case]", { timeout: 20000 });
  ok(await page.locator(".own-empty").isVisible(), "своих дел пока нет — так и написано");
  ok((await page.locator("[data-testid=case-delete]").count()) === 0, "у показательных дел нет кнопки «Удалить дело»");
  const del = await page.request.delete(`${BASE}/api/cases/lab-305`);
  ok(del.status() === 403, `API не удаляет показательное дело: ${del.status()}`);
  ok((await page.locator("[data-testid=new-case-submit]").isDisabled()), "без названия и файла кнопка «Создать дело» недоступна");

  // 2. не тот файл
  const junk = path.join(os.tmpdir(), `nit-e2e-${process.pid}.json`);
  fs.writeFileSync(junk, '{"hello": "world"}');
  await upload(page, "Проба", junk);
  const err = (await page.locator(".newcase-error").textContent().catch(() => "")) || "";
  ok(/Дело не создано/.test(err), `не тот файл объяснён: ${err.trim().slice(0, 90)}`);
  ok((await page.locator(".own-cases .case-row").count()) === 0, "дело из негодного файла не появилось");
  fs.unlinkSync(junk);

  // 3. прямоугольная комната
  await upload(page, "Квартира на Первомайской, 12", RECT);
  const done = (await page.locator("[data-testid=new-case-done]").textContent()) || "";
  ok(/4 стены/.test(done) && /9 предметов/.test(done) && /цвет определён у 7/.test(done), `итог импорта: ${done.slice(0, 110)}`);
  ok(/тумба/.test(done), "в «Проверьте в деле» — тумба, в которой сканер не уверен");
  const row = page.locator(".own-cases .case-row").first();
  const rowText = (await row.textContent()) || "";
  ok(/Своё дело/.test(rowText) && /материалов пока нет/.test(rowText), "своё дело в реестре: «Своё дело», материалов пока нет");
  ok((await page.locator("[data-testid=case-delete]").count()) === 1, "у своего дела есть «Удалить дело»");
  await row.hover();
  await page.waitForTimeout(600);
  ok(/Меток пока нет/.test((await page.locator(".site-hint").textContent()) || ""), "схема своего дела без меток объясняет, что делать");
  ok((await page.locator(".leads").count()) === 0, "у дела без материалов нет подсказок «с чего начать»");
  ok(await page.locator(".site").evaluate((el) => getComputedStyle(el).position === "sticky"), "схема держится в поле зрения при прокрутке");
  await page.screenshot({ path: path.join(OUT, "1-reestr.png") });

  await page.click("[data-testid=new-case-open]");
  await page.waitForSelector("[data-testid=place-plan] .siteplan-walls", { timeout: 20000 });
  const caseId = new URL(page.url()).searchParams.get("case") || "";
  ok(/^own-[0-9a-f]{8}$/.test(caseId), `открыто своё дело ${caseId}`);
  const furn = await page.locator("[data-testid=place-plan] .siteplan-furniture > *").count();
  const turned = await page.locator("[data-testid=place-plan] .siteplan-furniture [transform*=rotate]").count();
  ok(furn >= 9 && turned >= 1, `на плане ${furn} предметов, под углом ${turned} (диван 30°)`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "2-plan.png") });
  await to3d(page);
  ok(await page.locator("canvas").first().isVisible(), "3D комнаты из скана открылось");
  await page.screenshot({ path: path.join(OUT, "3-3d.png") });

  // 4. Г-образная комната
  await page.goto(BASE + "/");
  await page.waitForSelector("[data-testid=new-case]", { timeout: 20000 });
  await upload(page, "Г-образная комната", L);
  const doneL = (await page.locator("[data-testid=new-case-done]").textContent()) || "";
  ok(/6 стен/.test(doneL), `Г-образная комната: ${doneL.slice(0, 80)}`);
  await page.click("[data-testid=new-case-open]");
  await page.waitForSelector("[data-testid=place-plan] .siteplan-walls", { timeout: 20000 });
  const outline = await page.locator("[data-testid=place-plan] polygon.siteplan-walls").getAttribute("points");
  ok(outline && outline.trim().split(/\s+/).length === 6, `контур пола на плане — 6 углов: ${outline}`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, "4-plan-l.png") });
  await to3d(page);
  await page.screenshot({ path: path.join(OUT, "5-3d-l.png") });

  // 5. удаление
  await page.goto(BASE + "/");
  const ownRows = page.locator(".own-cases .case-row");
  const demoRows = page.locator(".cases > .case-list .case-row");
  await ownRows.nth(1).waitFor({ timeout: 20000 });
  const before = await ownRows.count();
  const button = page.locator("[data-testid=case-delete]").first();
  const deletedId = await ownRows.first().getAttribute("data-open-case");
  await button.click();
  ok(/Удалить насовсем/.test((await button.textContent()) || ""), "первое нажатие спрашивает «Удалить насовсем?»");
  await button.click();
  await page.waitForFunction((n) => document.querySelectorAll(".own-cases .case-row").length === n - 1, before, { timeout: 10000 }).catch(() => {});
  ok((await page.locator(".own-cases .case-row").count()) === before - 1, "второе нажатие удаляет дело");
  await page.reload();
  // Форма импорта видна сразу, а строки дел появляются после загрузки.
  await demoRows.nth(1).waitFor({ timeout: 20000 });
  await ownRows.first().waitFor({ timeout: 20000 });
  const removed = page.locator(`[data-open-case="${deletedId}"]`);
  ok((await ownRows.count()) === before - 1 && (await removed.count()) === 0, "после перезагрузки удалённого дела нет");
  ok((await demoRows.count()) === 2, "показательные дела на месте");

  ok(errors.length === 0, `ошибок в консоли нет${errors.length ? ": " + errors.join(" | ").slice(0, 300) : ""}`);
  await browser.close();
  console.log(failed ? `\nНе пройдено: ${failed}` : "\nВсе проверки пройдены");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
