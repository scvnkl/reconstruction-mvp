// Лента ИИ на управляемом тестовом потоке (задание 20): node tests/e2e/teletype.cjs (запускает teletype.py).
// Между браузером и сервером стоит прокси: потоковые методы детектива и экспертов отвечают заготовленным
// SSE-сценарием с настоящими паузами (этап, рассуждение, текст по кусочкам, страж, итог, ошибка, обрыв),
// всё остальное уходит на сервер как есть. Так проверяется то, чего не видно на кэше: печать по ходу,
// черновик до стража, прокрутка, ошибка с повтором, отмена прошлого запуска.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const BACKEND = process.env.NIT_E2E_BASE || "http://127.0.0.1:8000";
const OUT = path.join(__dirname, "out", "teletype");
fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FAIL"} ${msg}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- сценарии -------------------------------------------------------------------------------------
const frame = (ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
/** Текст модели кусочками по chunk знаков каждые every мс. */
function deltas(text, chunk = 16, every = 30) {
  const out = [];
  for (let i = 0; i < text.length; i += chunk) out.push({ ev: { type: "delta", kind: "answer", text: text.slice(i, i + chunk) } }, { wait: every });
  return out;
}
const queues = { detective: [], bpa: [], chem: [] };
const aborted = [];
const backend = async (p, body) => {
  const r = await fetch(BACKEND + p, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
};
const LLM = { model: "тестовый-поток", promptVersion: "test-1", cached: false, durationMs: 1200 };

function proxy(req, res) {
  const u = new URL(req.url, BACKEND);
  const pr = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  pr.on("error", (e) => {
    res.writeHead(502);
    res.end(String(e));
  });
  req.pipe(pr);
}
const readBody = (req) => new Promise((done) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => done(b ? JSON.parse(b) : {}));
});

const server = http.createServer(async (req, res) => {
  const m = /^\/api\/cases\/([^/]+)\/(detective\/propose|experts\/bpa|experts\/chem)(\/stream)?$/.exec(req.url);
  const key = m && { "detective/propose": "detective", "experts/bpa": "bpa", "experts/chem": "chem" }[m[2]];
  const script = key && req.method === "POST" ? queues[key][0] : null;
  if (!script || (!m[3] && !script.whole)) return proxy(req, res);
  queues[key].shift();
  const body = await readBody(req);
  if (m[3] && script.notFound) {
    // старый сервер без потокового метода: клиент сам переходит на обычный запрос
    queues[key].unshift({ ...script, notFound: false });
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end('{"detail":"Not Found"}');
  }
  if (!m[3]) {
    await sleep(script.delay ?? 0);
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(await script.whole(m[1], body)));
  }
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  let closed = false;
  res.on("close", () => {
    if (!res.writableEnded) {
      closed = true;
      aborted.push(script.name);
    }
  });
  for (const step of script.steps) {
    if (closed) return;
    if (step.wait) await sleep(step.wait);
    else if (step.ev) res.write(frame(step.ev));
    else if (step.result) res.write(frame({ type: "result", data: await step.result(m[1], body) }));
  }
  if (!closed) res.end();
});

// --- данные сценариев -----------------------------------------------------------------------------
const WHY = [
  "капли на полу ведут от стола к стремянке, а не наоборот",
  "брызги на стене у стола — на высоте головы сидящего",
  "падение со стремянки не объясняет брызги у стола",
  "Белов вернулся в здание, по журналу СКУД — в 20:05",
  "на кружке остатки снотворного: пострадавший мог потерять сознание",
  "окно закрыто изнутри, следов проникновения нет",
];
/** Ответ детектива в том виде, как его пишет модель: со служебными полями, которых лента не должна показать. */
function detectiveAnswer(ex, mark) {
  return JSON.stringify({
    hypotheses: ex.hypotheses.map((h, i) => ({
      id: h.id,
      title: `${h.title}${mark ? ` (${mark})` : ""}`,
      category: h.category,
      predictions: h.predictions.map((p, k) => ({ id: p.id, claim: p.claim, expect: p.expect, rationale: WHY[(i * 2 + k) % WHY.length], citations: ["pat_floor_drips"] })),
    })),
    checks: ex.checks.map((c) => ({ id: c.id, label: c.label, options: c.options, expected: c.expected })),
  });
}
const detectiveResult = async (caseId) => {
  const ex = await backend(`/api/cases/${caseId}/examples/hypotheses`);
  return { hypotheses: ex.hypotheses, checks: ex.checks, proposedThreads: [], llmStatus: "ok", llm: LLM, guard: { passed: true, errors: [], retried: false } };
};
const expertFindings = (mark) => ({
  findings: [
    { text: `Источник брызг — на высоте головы сидящего человека (${mark})`, status: "computed", citations: ["pat_wall_impact"] },
    { text: "Удар нанесён, когда пострадавший сидел у стола", status: "hypothesis", citations: ["pat_wall_impact", "lab_desk"] },
  ],
  limitations: ["Траектории прямые, без учёта гравитации: высота — верхняя оценка.", "Расчёт не говорит, кто нанёс удар."],
});
const expertResult = (kind, mark) => async (caseId, body) => {
  const base = await backend(`/api/cases/${caseId}/experts/${kind}`, body);
  return { ...base, ...expertFindings(mark), proposedThreads: [], llmStatus: "ok", llm: LLM, guard: { passed: true, errors: [], retried: false } };
};
const stage = (attempt = 1) => ({ ev: { type: "stage", attempt, agent: "detective", model: LLM.model, text: `Модель ${LLM.model} пишет ответ` } });
const think = { ev: { type: "delta", kind: "think", text: "скрытое рассуждение модели: сначала посчитаю…" } };
const guardOk = { ev: { type: "guard", attempt: 1, passed: true, errors: [], text: "Страж принял ответ" } };

// --- проверки в браузере ----------------------------------------------------------------------------
const tty = (page, scope = "") => page.locator(`${scope} [data-testid=teletype]`.trim());
const ttyText = async (page, scope = "") => ((await page.locator(`${scope} [data-testid=teletype-text]`.trim()).textContent()) ?? "");
const attr = (page, sel, a) => page.getAttribute(sel, a);

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const lab = await backend("/api/cases/lab-305/examples/hypotheses");
  const stairs = await backend("/api/cases/stairs-02/examples/hypotheses");

  // 1. Детектив: поток с рассуждением, печать, черновик, прокрутка, страж, итог
  const text1 = detectiveAnswer(lab);
  queues.detective.push({ name: "детектив", steps: [stage(), think, { wait: 700 }, ...deltas(text1), { wait: 200 }, guardOk, { wait: 400 }, { result: detectiveResult }] });
  await page.goto(`${BASE}/?case=lab-305&s=versions`);
  await page.click("[data-testid=propose]");
  await page.waitForSelector("[data-testid=teletype][data-status=running]");
  await sleep(300);
  ok(/обдумывает|ждёт/.test(await page.textContent("[data-testid=teletype-status]")), "детектив: до первого текста — состояние «обдумывает ответ»");
  await page.waitForFunction(() => (document.querySelector("[data-testid=teletype-text]")?.textContent ?? "").length > 40, null, { timeout: 5000 });
  const look = await page.evaluate(() => {
    const el = document.querySelector("[data-testid=teletype]");
    const cs = getComputedStyle(el);
    const body = getComputedStyle(el.querySelector(".tty-body"));
    return { bg: cs.backgroundColor, color: cs.color, font: cs.fontFamily, border: body.borderLeftStyle, page: getComputedStyle(document.body).backgroundColor,
      ink: getComputedStyle(document.body).color, theme: document.documentElement.dataset.theme ?? "" };
  });
  // Тема по умолчанию — тёмная (задание 23): лента без своей заливки, текст — цветом текста страницы в любой теме
  ok(look.bg === "rgba(0, 0, 0, 0)" && look.color === look.ink, `лента без заливки, текст цветом страницы (тема ${look.theme}: ${look.bg}, ${look.color})`);
  ok(/Golos/.test(look.font), "лента — шрифт текста, а не моноширинный");
  ok(look.border === "dashed", "пока страж не решил — пунктирная риска");
  ok(/черновик/.test(await page.textContent("[data-testid=teletype-draft]")), "текст подписан «черновик — страж ещё не проверил»");
  ok((await page.locator("[data-testid=teletype] .tty-caret").count()) === 1, "курсор — один, в конце активной строки");
  // печать группами знаков: за 1 с текст растёт много раз небольшими шагами
  const lens = [];
  for (let i = 0; i < 10; i++) {
    lens.push((await ttyText(page)).length);
    await sleep(100);
  }
  const steps = lens.slice(1).map((n, i) => n - lens[i]);
  ok(steps.filter((d) => d > 0).length >= 6 && Math.max(...steps) <= 400, `текст проявляется по ходу, шагами по ${Math.min(...steps.filter((d) => d > 0))}–${Math.max(...steps)} знаков за 0,1 с`);
  const seen = await ttyText(page);
  ok(!/[{}"]|placeId|claim|citations|pat_|lab_/.test(seen), "в ленте нет JSON, полей и идентификаторов");
  ok(!(await page.textContent("body")).includes("скрытое рассуждение"), "рассуждение модели не показывается");
  await page.screenshot({ path: path.join(OUT, "1-detektiv-pishet.png") });
  // прокрутка: человек листает вверх — лента не тянет его вниз
  await page.waitForFunction(() => {
    const b = document.querySelector("[data-testid=teletype] .tty-body");
    return b && b.scrollHeight > b.clientHeight + 40;
  }, null, { timeout: 8000 });
  await page.evaluate(() => (document.querySelector("[data-testid=teletype] .tty-body").scrollTop = 0));
  const before = (await ttyText(page)).length;
  await sleep(700);
  const kept = await page.evaluate(() => document.querySelector("[data-testid=teletype] .tty-body").scrollTop);
  ok(kept < 5 && (await ttyText(page)).length > before, `прокрутка вверх во время печати сохраняется (scrollTop ${kept}), текст при этом идёт`);
  await page.evaluate(() => {
    const b = document.querySelector("[data-testid=teletype] .tty-body");
    b.scrollTop = b.scrollHeight;
  });
  await page.waitForSelector("[data-testid=teletype][data-status=done]:not([data-typing])", { timeout: 15000 });
  ok(/страж принял ответ, версий: 3/.test(await page.textContent("[data-testid=teletype-status]")), "итог: «страж принял ответ, версий: 3»");
  ok(/принято стражем/.test(await page.textContent("[data-testid=teletype-draft]")), "после стража — «принято стражем»");
  ok((await page.locator("[data-testid=teletype] .tty-caret").count()) === 0, "курсор исчез после завершения");
  const atEnd = await page.evaluate(() => {
    const b = document.querySelector("[data-testid=teletype] .tty-body");
    return b.scrollHeight - b.scrollTop - b.clientHeight;
  });
  ok(atEnd < 30, "вернулись вниз — лента снова идёт за текстом до конца");
  ok(await page.isVisible("[data-testid=score-H2]"), "версии встали в матрицу после итога, как раньше");
  const final = await ttyText(page);
  ok(/H1\. Несчастный случай: падение со стремянки/.test(final) && /Проверить:/.test(final) && /капли на полу ведут/.test(final), "итоговый текст читается: версии, обоснования, что проверить");
  await page.locator("[data-testid=teletype]").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, "2-detektiv-itog.png") });

  // 2. Ошибка посреди ответа и «Повторить»: второй запуск не смешивается с первым
  await page.selectOption("[data-testid=case]", "stairs-02");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "stairs-02");
  await page.click("[data-testid=section-versions]");
  queues.detective.push({
    name: "обрыв",
    steps: [stage(), ...deltas(detectiveAnswer(stairs, "первый запуск").slice(0, 400)), { wait: 200 }, { ev: { type: "error", status: 500, errorId: "E-TEST", detail: "Внутренняя ошибка сервера (код E-TEST). Подробности — в журнале var/logs/nit.log." } }],
  });
  queues.detective.push({ name: "повтор", steps: [stage(), ...deltas(detectiveAnswer(stairs, "повтор"), 24, 25), guardOk, { result: detectiveResult }] });
  ok(!(await page.isVisible("[data-testid=teletype]")), "другое дело — ленты прошлого дела нет");
  await page.click("[data-testid=propose]");
  await page.waitForSelector("[data-testid=teletype][data-status=error]", { timeout: 8000 });
  const alert = await page.textContent("[data-testid=teletype] [role=alert]");
  ok(/Детектив не ответил: Внутренняя ошибка сервера \(код E-TEST\)/.test(alert), "ошибка: что случилось и код записи в журнале");
  ok(/оборвано/.test(await page.textContent("[data-testid=teletype-draft]")) && (await attr(page, "[data-testid=teletype]", "data-draft")) === "bad", "недописанный текст подписан «оборвано», риска красная");
  await page.screenshot({ path: path.join(OUT, "3-oshibka-povtorit.png") });
  await page.click("[data-testid=teletype-retry]");
  await page.waitForSelector("[data-testid=teletype][data-status=done]:not([data-typing])", { timeout: 15000 });
  const retried = await ttyText(page);
  ok(/повтор/.test(retried) && !/первый запуск/.test(retried), "«Повторить»: новый запуск с чистого листа, без текста прошлого");

  // 3. Другое дело во время ответа: запрос отменён, поздние кусочки не попадают в ленту
  await page.selectOption("[data-testid=case]", "lab-305");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "lab-305");
  await page.click("[data-testid=section-versions]");
  queues.detective.push({ name: "старое дело", steps: [stage(), ...deltas(detectiveAnswer(lab, "СТАРЫЙ ПОТОК"), 8, 150), guardOk, { result: detectiveResult }] });
  await page.click("[data-testid=propose]");
  await page.waitForFunction(() => /СТАРЫЙ/.test(document.querySelector("[data-testid=teletype-text]")?.textContent ?? ""), null, { timeout: 8000 });
  await page.selectOption("[data-testid=case]", "stairs-02");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "stairs-02");
  await page.click("[data-testid=section-versions]");
  await sleep(1500);
  ok(!/СТАРЫЙ/.test(await page.textContent("body")), "смена дела: текст старого запуска не появляется в новом деле");
  ok(aborted.includes("старое дело"), "смена дела: запрос прошлого дела отменён (сервер увидел обрыв соединения)");

  // 4. Эксперт: поток толкования. Обрыв посреди ответа и сразу «Повторить»; смена дела во время ответа
  await page.click("[data-testid=section-materials]");
  await page.selectOption("[data-testid=case]", "lab-305");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "lab-305");
  await page.click("[data-testid=section-materials]");
  await page.click("[data-testid=tool-expert]");
  const answerOf = (mark) => JSON.stringify({ ...expertFindings(mark), proposedThreads: [{ from: "pat_wall_impact", to: "lab_desk", kind: "relates", note: "брызги у стола" }] });
  // обрыв: сервер закрыл поток, итога нет
  queues.bpa.push({ name: "эксперт обрыв", steps: [stage(), { wait: 300 }, ...deltas(answerOf("ПЕРВЫЙ ЗАПУСК").slice(0, 160), 6, 60)] });
  queues.bpa.push({ name: "эксперт повтор", steps: [stage(), { wait: 300 }, ...deltas(answerOf("второй запуск"), 12, 30), { wait: 200 }, guardOk, { wait: 300 }, { result: expertResult("bpa", "второй запуск") }] });
  await page.selectOption("[data-testid=expert-target]", "pattern:pat_wall_impact");
  await page.click("[data-testid=expert-run]");
  await page.waitForFunction(() => /ПЕРВЫЙ|Источник/.test(document.querySelector(".xp-col--ai [data-testid=teletype-text]")?.textContent ?? ""), null, { timeout: 8000 });
  ok(await page.isVisible(".xp-col--ai [data-testid=teletype]"), "эксперт: лента в колонке «Толкование ИИ», пока модель пишет");
  await page.waitForSelector(".xp-col--ai [data-testid=teletype][data-status=error]", { timeout: 8000 });
  ok(/Эксперт по крови не ответил: поток оборвался до итога/.test(await page.textContent(".xp-col--ai [role=alert]")), "обрыв потока: «Эксперт по крови не ответил: поток оборвался до итога»");
  await page.click(".xp-col--ai [data-testid=teletype-retry]");
  let mixed = false;
  for (let i = 0; i < 12; i++) {
    await sleep(150);
    const t = await page.locator(".xp-col--ai [data-testid=teletype-text]").textContent().catch(() => "");
    if (/ПЕРВЫЙ/.test(t ?? "")) mixed = true;
  }
  ok(!mixed, "сразу «Повторить»: в ленте нет ни кусочка оборванного запуска");
  await page.screenshot({ path: path.join(OUT, "4-ekspert-pishet.png") });
  await page.waitForSelector("[data-testid=llm-state]", { timeout: 15000 });
  const findings = await page.textContent("[data-testid=findings]");
  ok(/второй запуск/.test(findings) && !/ПЕРВЫЙ/.test(findings), "после ленты — принятые выводы со ссылками на материалы");
  ok(/Модель тестовый-поток/.test(await page.textContent("[data-testid=llm-state]")) && /принято/.test(await page.textContent("[data-testid=llm-state]")), "состояние ИИ и решение стража видны");
  ok((await page.locator("[data-testid=angles] tbody tr").count()) === 12, "числа алгоритма — те же 12 пятен");
  await page.screenshot({ path: path.join(OUT, "5-ekspert-itog.png") });
  // другое дело, пока эксперт пишет: запрос отменён, текст прошлого дела не появляется
  queues.chem.push({ name: "эксперт старое дело", steps: [stage(), ...deltas(answerOf("СТАРОЕ ДЕЛО"), 6, 150), guardOk, { result: expertResult("chem", "СТАРОЕ ДЕЛО") }] });
  await page.selectOption("[data-testid=expert-target]", "sample:smp_mug");
  await page.click("[data-testid=expert-run]");
  await page.waitForFunction(() => (document.querySelector(".xp-col--ai [data-testid=teletype-text]")?.textContent ?? "").length > 10, null, { timeout: 8000 });
  await page.selectOption("[data-testid=case]", "stairs-02");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "stairs-02");
  await page.click("[data-testid=section-materials]");
  await page.click("[data-testid=tool-expert]");
  await sleep(1500);
  ok(!/СТАРОЕ ДЕЛО/.test(await page.textContent("body")), "смена дела во время толкования: текст прошлого дела не появляется");
  ok(aborted.includes("эксперт старое дело"), "смена дела: запрос эксперта отменён");
  await page.selectOption("[data-testid=case]", "lab-305");
  await page.waitForFunction(() => new URLSearchParams(location.search).get("case") === "lab-305");
  await page.click("[data-testid=section-materials]");
  await page.click("[data-testid=tool-expert]");

  // 5. Маршрут без потока (старый сервер): честное ожидание, затем ответ печатается целиком
  queues.chem.push({ name: "химия целиком", notFound: true, delay: 1500, whole: expertResult("chem", "целиком") });
  await page.selectOption("[data-testid=expert-target]", "sample:smp_mug");
  await page.click("[data-testid=expert-run]");
  await page.waitForSelector(".xp-col--ai [data-testid=teletype][data-status=running]");
  ok(/ждёт первые слова модели/.test(await page.textContent("[data-testid=teletype-status]")), "без потока: «ждёт первые слова модели», а не пустота");
  await page.waitForSelector("[data-testid=findings]", { timeout: 10000 });
  ok(/целиком/.test(await page.textContent("[data-testid=findings]")), "без потока: итог пришёл и показан");
  ok(errors.length === 0, `без ошибок страницы${errors.length ? `: ${errors[0]}` : ""}`);
  await page.close();

  // 6. «Уменьшить движение»: текст виден сразу, без печати и мигания
  const calm = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: "reduce" });
  queues.bpa.push({ name: "спокойно", steps: [stage(), ...deltas(answerOf("сразу"), 20, 60), guardOk, { result: expertResult("bpa", "сразу") }] });
  await calm.goto(`${BASE}/?case=lab-305&s=materials&v=expert`);
  await calm.selectOption("[data-testid=expert-target]", "pattern:pat_wall_impact");
  await calm.click("[data-testid=expert-run]");
  let typing = 0;
  for (let i = 0; i < 10; i++) {
    await sleep(120);
    if (await calm.$("[data-testid=teletype][data-typing]")) typing++;
  }
  ok(typing === 0, "уменьшенное движение: кусочки видны сразу, лента не догоняет");
  const anim = await calm.evaluate(() => [...document.querySelectorAll(".tty-caret")].map((c) => getComputedStyle(c).animationName).join(","));
  ok(!/tty-blink/.test(anim), "уменьшенное движение: курсор не мигает");
  await calm.waitForSelector("[data-testid=findings]", { timeout: 10000 });
  await browser.close();
  server.close();
  console.log(`\nЛента на тестовом потоке: ${failed ? `красный, ошибок: ${failed}` : "зелёный"}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
