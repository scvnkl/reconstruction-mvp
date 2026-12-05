// Сквозная проверка «Материалы и метки своего дела» (задание 22). Запуск: python tests/e2e/materials.py
// Вручную: NIT_E2E_BASE=… NIT_FILES=папка-с-файлами node tests/e2e/materials.cjs
//
// 1. Показательное дело: нет загрузки и «Поставить метку»; API отвечает 403.
// 2. Своё дело (Г-образная комната): загрузка трёх файлов и одного негодного, повтор того же фото.
// 3. Карточка фото: дата съёмки из EXIF, файл, SHA-256 совпадает с посчитанным здесь; правка подписи.
// 4. Метка: щелчок в вырезанном углу отклонён, щелчок на полу — точка, форма, метка №1 со ссылками на фото.
// 5. Автонить «улика видна на этом материале» на схеме связей; перенос метки щелчком.
// 6. Та же метка в 3D; в реестре «3 материала, 1 метка улики».
// 7. Удаление материала снимает ссылку метки; удаление метки; после перезагрузки всё на месте.
const { chromium } = require("playwright");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.NIT_E2E_BASE || "http://127.0.0.1:8000";
const OUT = process.env.NIT_E2E_OUT || path.join(__dirname, "out", "materials");
const FILES = process.env.NIT_FILES;
const file = (name) => path.join(FILES, name);

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FAIL"} ${msg}`);
  if (!cond) failed++;
};

/** Точка внутри многоугольника (как на сервере). */
function inside(poly, x, z) {
  let hit = false;
  for (let i = 0; i < poly.length; i++) {
    const [px, pz] = poly[i];
    const [qx, qz] = poly[(i + 1) % poly.length];
    if (pz > z !== qz > z && x < px + ((z - pz) * (qx - px)) / (qz - pz)) hit = !hit;
  }
  return hit;
}

/** Миллиметры плана → точка экрана (та же матрица SVG, что у щелчка). */
const planPoint = (page, x, z) =>
  page.evaluate(([x, z]) => {
    const svg = document.querySelector("[data-testid=plan-placing] svg.siteplan");
    const p = new DOMPoint(x, z).matrixTransform(svg.getScreenCTM());
    return { x: p.x, y: p.y };
  }, [x, z]);

async function uploadAll(page, names) {
  const before = await page.locator("[data-testid=upload-row]").count();
  await page.setInputFiles("[data-testid=upload-input]", names.map(file));
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-testid=upload-row][data-status="done"], [data-testid=upload-row][data-status="error"]').length >= n,
    names.length,
    { timeout: 20000 },
  );
  return before;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/GPU stall|GL Driver|THREE\.Clock|WebGL|status of 4\d\d/.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  // 1. показательное дело не меняется
  await page.goto(`${BASE}/?case=lab-305&s=materials`);
  await page.waitForSelector(".inv-table.sources", { timeout: 20000 });
  ok((await page.locator("[data-testid=upload]").count()) === 0, "в показательном деле нет загрузки материалов");
  await page.click("[data-testid=section-place]");
  ok((await page.locator("[data-testid=tool-mark]").count()) === 0, "в показательном деле нет «Поставить метку»");
  const demo = await page.request.post(`${BASE}/api/cases/lab-305/sources?name=a.pdf`, { data: Buffer.from("%PDF-1.4"), headers: { "content-type": "application/octet-stream" } });
  ok(demo.status() === 403, `API не добавляет материал в показательное дело: ${demo.status()}`);

  // 2. своё дело и загрузка
  const made = await page.request.post(`${BASE}/api/cases/import-scan?title=${encodeURIComponent("Г-образная комната")}`, {
    data: fs.readFileSync(file("ugol.nitscan")),
    headers: { "content-type": "application/octet-stream" },
  });
  const caseId = (await made.json()).case.id;
  ok(made.status() === 201, `своё дело создано: ${caseId}`);
  await page.goto(`${BASE}/?case=${caseId}&s=materials`);
  await page.waitForSelector("[data-testid=upload]", { timeout: 20000 });
  ok(/Меток пока нет/.test((await page.locator(".inv-empty").textContent()) || ""), "пустая опись улик подсказывает поставить метку");
  await uploadAll(page, ["IMG_2041.JPG", "IMG_2042.JPG", "protokol.pdf", "setup.exe"]);
  const states = await page.locator("[data-testid=upload-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-status")));
  ok(states.filter((s) => s === "done").length === 3 && states.filter((s) => s === "error").length === 1, `загружено 3 из 4: ${states.join(", ")}`);
  ok(/не принимается/.test((await page.locator('[data-testid=upload-row][data-status="error"]').textContent()) || ""), "негодный файл объяснён");
  ok((await page.locator(".inv-table.sources tbody tr").count()) === 3, "в описи три материала");
  await uploadAll(page, ["IMG_2041.JPG"]);
  ok(/уже есть в деле/.test((await page.locator('[data-testid=upload-row][data-status="error"]').first().textContent()) || ""), "повтор того же фото отклонён");
  ok((await page.locator(".inv-table.sources tbody tr").count()) === 3, "повтор не добавил материал");
  await page.screenshot({ path: path.join(OUT, "1-zagruzka.png") });

  // 3. карточка фото
  await page.locator(".inv-table.sources .inv-name", { hasText: "IMG 2041" }).click();
  await page.waitForSelector("[data-testid=source-sha]");
  const sha = crypto.createHash("sha256").update(fs.readFileSync(file("IMG_2041.JPG"))).digest("hex");
  ok(((await page.locator("[data-testid=source-sha]").textContent()) || "").trim() === sha, "SHA-256 в карточке совпадает с посчитанным");
  const facts = (await page.locator("[data-testid=source-sheet] .ins-facts").textContent()) || "";
  ok(/04\.12\.2026, 21:37:05, UTC\+3/.test(facts), "дата съёмки из EXIF с поясом");
  ok(/IMG_2041\.JPG/.test(facts), "имя файла как его загрузили");
  ok(await page.locator("[data-testid=source-sheet] img.sheet-img").isVisible(), "фото видно в карточке");
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, "2-kartochka.png") });
  await page.click("[data-testid=source-change]");
  await page.fill("[data-testid=source-label]", "Общий вид от двери");
  await page.click("[data-testid=source-save]");
  await page.waitForSelector("[data-testid=source-change]");
  ok((await page.locator(".inv-table.sources .inv-name", { hasText: "Общий вид от двери" }).count()) === 1, "подпись материала поправлена");

  // 4. метка на плане
  const c = (await (await page.request.get(`${BASE}/api/cases/${caseId}`)).json()).case;
  const poly = c.floorMm;
  ok(Array.isArray(poly) && poly.length === 6, "у комнаты контур пола из 6 углов");
  const W = c.roomMm.width;
  const D = c.roomMm.depth;
  const corners = [[300, 300], [W - 300, 300], [300, D - 300], [W - 300, D - 300]];
  const out = corners.find(([x, z]) => !inside(poly, x, z));
  const inn = corners.find(([x, z]) => inside(poly, x, z));
  await page.click("[data-testid=inv-new-mark]");
  await page.waitForSelector("[data-testid=plan-placing]", { timeout: 10000 });
  await page.waitForTimeout(600);
  let p = await planPoint(page, out[0], out[1]);
  await page.mouse.click(p.x, p.y);
  ok(/вне комнаты/.test((await page.locator("[data-testid=placing-error]").textContent().catch(() => "")) || ""), "щелчок в вырезанном углу отклонён");
  p = await planPoint(page, inn[0], inn[1]);
  await page.mouse.click(p.x, p.y);
  // точка щелчка доходит до полей формы эффектом React: ждём его, а не читаем поле сразу
  await page
    .waitForFunction(() => document.querySelector("[data-testid=mark-x]")?.value, null, { timeout: 5000 })
    .catch(() => {});
  ok((await page.locator("[data-testid=plan-draft]").count()) === 1, "на плане черновая метка");
  const x = (await page.inputValue("[data-testid=mark-x]")).replace(",", ".");
  ok(Math.abs(Number(x) * 1000 - inn[0]) <= 20, `координата щелчка в форме: ${x} м (ожидалось ${inn[0] / 1000})`);
  await page.fill("[data-testid=mark-label]", "Нож кухонный");
  const srcs = c.sources.map((s) => s.id);
  await page.check(`[data-testid=mark-src-${srcs[0]}]`);
  await page.check(`[data-testid=mark-src-${srcs[2]}]`);
  await page.fill("[data-testid=mark-note]", "лезвие в бурых пятнах");
  await page.screenshot({ path: path.join(OUT, "3-metka-forma.png") });
  await page.click("[data-testid=mark-save]");
  await page.waitForSelector("[data-testid=mark-edit]", { timeout: 10000 });
  ok((await page.locator("[data-testid=place-plan] .plan-tag[data-marker]").count()) === 1, "на плане метка №1");
  ok(/Материалы \(2\)/.test((await page.locator("[data-testid=inspector]").textContent()) || ""), "у метки два материала");
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, "4-metka.png") });

  // 5. автонить и перенос
  const view = await (await page.request.get(`${BASE}/api/cases/${caseId}`)).json();
  const auto = view.state.threads.filter((t) => t.origin === "algorithm" && t.kind === "derived_from" && t.status === "confirmed");
  ok(auto.length === 2, `автонити «улика видна на материале»: ${auto.length}`);
  const markId = view.case.objects[0].id;
  const before = view.case.objects[0].pointMm;
  await page.click("[data-testid=mark-move]");
  await page.waitForSelector("[data-testid=placing-bar]");
  p = await planPoint(page, 1000, 1000);
  await page.mouse.click(p.x, p.y);
  await page.waitForFunction(() => !document.querySelector("[data-testid=placing-bar]"), null, { timeout: 10000 });
  const moved = (await (await page.request.get(`${BASE}/api/cases/${caseId}`)).json()).case.objects[0].pointMm;
  ok(Math.abs(moved[0] - 1000) <= 20 && Math.abs(moved[2] - 1000) <= 20 && moved[1] === before[1], `метка перенесена: ${before} → ${moved}`);
  await page.click("[data-testid=section-materials]");
  await page.click("[data-testid=view-board]");
  await page.waitForTimeout(1500);
  ok((await page.locator(".react-flow__edge").count()) >= 2, "на схеме связей метка соединена с материалами");
  await page.screenshot({ path: path.join(OUT, "5-shema.png") });

  // 6. та же метка в 3D и в реестре
  await page.click("[data-testid=section-place]");
  await page.click("[data-testid=view-3d]");
  await page
    .waitForFunction(() => {
      const e = window.nitEntry?.getState().entry;
      return (!e || e.phase === "done") && window.nitCamera && !window.nitCamera.flying();
    }, null, { timeout: 15000 })
    .catch(() => {});
  await page.waitForTimeout(800);
  ok((await page.locator(`.scene-tag [data-marker="${markId}"]`).count()) === 1, "метка видна в 3D");
  await page.screenshot({ path: path.join(OUT, "6-3d.png") });
  await page.click("[data-testid=view-plan]");
  await page.goto(`${BASE}/`);
  await page.waitForSelector(".own-cases .case-row", { timeout: 20000 });
  const row = ((await page.locator(".own-cases .case-row").first().locator(".case-facts").textContent()) || "").trim();
  ok(row === "3 материала, 1 метка улики", `в реестре: «${row}»`);
  await page.goto(`${BASE}/?case=${caseId}&s=materials`);
  await page.waitForSelector("[data-testid=upload]", { timeout: 20000 });

  // 7. удаление
  await page.locator(".inv-table.sources .inv-name", { hasText: "protokol" }).click();
  await page.click("[data-testid=source-delete]");
  await page.click("[data-testid=source-delete-yes]");
  await page.waitForFunction(() => document.querySelectorAll(".inv-table.sources tbody tr").length === 2, null, { timeout: 10000 });
  const left = (await (await page.request.get(`${BASE}/api/cases/${caseId}`)).json()).case.objects[0].sourceIds;
  ok(left.length === 1 && left[0] === srcs[0], `ссылка метки на удалённый материал снята: ${left}`);
  await page.locator(".inv-name", { hasText: "Нож кухонный" }).click();
  await page.click("[data-testid=mark-delete]");
  await page.click("[data-testid=mark-delete-yes]");
  await page.waitForSelector(".inv-empty", { timeout: 10000 });
  ok(true, "метка удалена, опись улик снова пуста");
  await page.reload();
  await page.waitForSelector("[data-testid=upload]", { timeout: 20000 });
  ok((await page.locator(".inv-table.sources tbody tr").count()) === 2, "после перезагрузки два материала");
  ok((await page.locator(".inv-empty").count()) === 1, "после перезагрузки меток нет");
  const del = await page.request.delete(`${BASE}/api/cases/${caseId}/marks/${markId}`);
  ok(del.status() === 404, `удалённой метки больше нет: ${del.status()}`);

  ok(errors.length === 0, `ошибок в консоли нет${errors.length ? ": " + errors.join(" | ").slice(0, 300) : ""}`);
  await browser.close();
  console.log(failed ? `\nНе пройдено: ${failed}` : "\nВсе проверки пройдены");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
