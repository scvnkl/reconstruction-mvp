import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Case, CaseState } from "../types/generated";
import { absorbedSources, boardThreads, buildCards, layout, markRanges, marksBesideMaterials, neighbors, threadPath, tilt, CARD_SIZE, type BoardCard } from "./model.ts";

const c = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf8")) as Case;
const empty: CaseState = { threads: [], hypotheses: [], checks: [], clarifications: [], cardPositions: {} };

// Автонить «неизвестный ↔ Белов» считает сервер (backend/auto_threads.py); здесь — её копия из ответа API.
const autoUnknown = {
  id: "th_auto_c5fddda633",
  from: "unknown1",
  to: "belov",
  kind: "same_entity" as const,
  origin: "algorithm" as const,
  status: "proposed" as const,
  note: "Возможно, одно лицо",
  confirmedBy: null,
  confirmedAt: null,
};
const derivedLab = { ...autoUnknown, id: "th_auto_lab", from: "lr_mug_gcms", to: "src_lab_gcms", kind: "derived_from" as const, status: "confirmed" as const };

test("карточки: люди, показания, улики, результаты; источники показаний и узоров не висят отдельно", () => {
  const cards = buildCards(c, empty);
  const count = (t: string) => cards.filter((x) => x.type === t).length;
  assert.equal(count("person"), 5);
  assert.equal(count("statement"), 3);
  assert.equal(count("result"), c.patterns.length + c.samples.length);
  const alias = absorbedSources(c);
  assert.equal(alias.get("src_stmt_belov"), "stmt_belov");
  assert.equal(alias.get("src_photo_wall"), "pat_wall_impact");
  assert.equal(alias.get("src_lab_gcms"), "lr_mug_gcms");
  assert.ok(!cards.some((x) => x.id === "src_photo_wall"));
  assert.equal(cards.find((x) => x.id === "unknown1")?.status, "unknown");
  assert.equal(cards.find((x) => x.id === "belov")?.title, "Белов А. Д.");
  // Улики разложены по подколонкам 2–4, не больше шести в каждой.
  const evidenceCols = cards.filter((x) => x.type === "evidence").map((x) => x.column);
  assert.ok(evidenceCols.every((col) => col >= 2 && col <= 4));
});

test("нити: обе нити человека, автонить пунктиром, нить к поглощённому источнику не превращается в петлю", () => {
  const state = { ...empty, threads: [autoUnknown, derivedLab] };
  const cards = buildCards(c, state);
  const all = boardThreads(c, state, cards, { hideProposed: false, hideRejected: true });
  const ids = all.map((t) => t.id);
  assert.ok(ids.includes("th_mug_belov") && ids.includes("th_stand_wall") && ids.includes("th_auto_c5fddda633"));
  assert.ok(!ids.includes("th_auto_lab"), "результат и его материал — одна карточка");
  const hidden = boardThreads(c, state, cards, { hideProposed: true, hideRejected: true });
  assert.ok(!hidden.some((t) => t.status === "proposed"));
  const rejected = { ...state, threads: [{ ...autoUnknown, status: "rejected" as const }] };
  assert.ok(!boardThreads(c, rejected, cards, { hideProposed: false, hideRejected: true }).some((t) => t.id === autoUnknown.id));
  // Свою нить можно удалить, нить из дела — нет.
  const own = { ...state, threads: [{ ...autoUnknown, id: "th_user_1", origin: "human" as const, status: "confirmed" as const }] };
  const ownThreads = boardThreads(c, own, cards, { hideProposed: false, hideRejected: true });
  assert.equal(ownThreads.find((t) => t.id === "th_user_1")?.own, true);
  assert.equal(ownThreads.find((t) => t.id === "th_mug_belov")?.own, false);
});

test("соседи по нитям на 1 и 2 шага", () => {
  const t = [
    { a: "x", b: "y" },
    { a: "y", b: "z" },
    { a: "q", b: "w" },
  ];
  assert.deepEqual([...neighbors(t, "x", 1)].sort(), ["x", "y"]);
  assert.deepEqual([...neighbors(t, "x", 2)].sort(), ["x", "y", "z"]);
  assert.deepEqual([...neighbors(t, "q", 0)], ["q"]);
});

test("раскладка колонками без наложений", () => {
  const cards = buildCards(c, empty);
  const pos = layout(cards);
  for (const p of cards)
    for (const q of cards) {
      if (p.id >= q.id) continue;
      const a = pos[p.id], b = pos[q.id];
      const sp = CARD_SIZE[p.type], sq = CARD_SIZE[q.type];
      const overlap = a.x < b.x + sq.w && b.x < a.x + sp.w && a.y < b.y + sq.h && b.y < a.y + sp.h;
      assert.ok(!overlap, `${p.id} и ${q.id} накладываются`);
    }
  assert.ok(pos.lebedev.x < pos.stmt_belov.x && pos.stmt_belov.x < pos.mug.x && pos.mug.x < pos["res__pat_wall_impact"].x);
});

test("связанные нитью карточки встают в колонке рядом", () => {
  const cards = buildCards(c, empty);
  const persons = cards.filter((x) => x.type === "person").map((x) => x.id);
  assert.deepEqual(persons, ["lebedev", "belov", "osipov", "somova", "unknown1"]);
  const pos = layout(cards, [{ a: "unknown1", b: "belov" }, { a: "stand", b: "pat_wall_impact" }]);
  const below = (id: string) => cards.filter((x) => x.type === "person" && pos[x.id].y > pos.belov.y).sort((p, q) => pos[p.id].y - pos[q.id].y)[0].id;
  assert.equal(below("belov"), "unknown1");
  // штатив и брызги в одной подколонке, одна под другой
  assert.equal(pos.stand.x, pos.pat_wall_impact.x);
  assert.ok(pos.pat_wall_impact.y > pos.stand.y && pos.pat_wall_impact.y - pos.stand.y < 260);
});

test("нить провисает: середина кривой ниже середины отрезка", () => {
  const p = threadPath(0, 0, 400, 0);
  assert.ok(p.midY > 0 && p.sag > 0);
  assert.ok(p.d.startsWith("M 0 0 Q 200"));
  const long = threadPath(0, 0, 4000, 0);
  assert.equal(long.sag, 150);
  // вертикальная нить отводится вбок, середина кривой — правее булавок
  const vertical = threadPath(100, 0, 100, 300);
  assert.ok(vertical.aside > 0 && vertical.midX > 150);
});

test("наклон карточки детерминирован и небольшой", () => {
  assert.equal(tilt("mug"), tilt("mug"));
  for (const id of ["a", "mug", "stmt_belov", "res__smp_mug"]) assert.ok(Math.abs(tilt(id)) <= 2.4);
});

test("подчёркивание противоречий: пересекающиеся фрагменты сливаются", () => {
  const text = "В 19:40 я ушёл из института и больше не возвращался.";
  assert.deepEqual(markRanges(text, ["я ушёл из института", "ушёл", "нет такого"]), [[8, 27]]);
});

test("своё дело, только метки и материалы: метки слева, материалы справа в порядке меток", () => {
  const card = (id: string, glyph: "item" | "photo" | "document"): BoardCard => ({
    id, type: "evidence", column: 2, title: id, kicker: glyph, glyph, status: "fact", statusLabel: "факт",
  });
  const cards = [card("mark_01", "item"), card("mark_02", "item"), card("src_01", "photo"), card("src_02", "photo"), card("src_03", "document"), card("src_04", "photo")];
  assert.ok(marksBesideMaterials(cards));
  const pos = layout(cards, [{ a: "mark_01", b: "src_03" }, { a: "mark_02", b: "src_02" }]);
  assert.equal(pos.mark_01.x, pos.mark_02.x);
  for (const s of ["src_01", "src_02", "src_03", "src_04"]) assert.ok(pos[s].x > pos.mark_01.x, `${s} правее меток`);
  // материал первой метки — наверху колонки материалов, материал второй — следом
  const order = ["src_01", "src_02", "src_03", "src_04"].sort((p, q) => pos[p].y - pos[q].y);
  assert.deepEqual(order.slice(0, 2), ["src_03", "src_02"]);
  // показательное дело так не раскладывается: там есть люди, показания, результаты
  assert.ok(!marksBesideMaterials(buildCards(c, empty)));
  // одни материалы без меток — тоже прежняя раскладка
  assert.ok(!marksBesideMaterials(cards.filter((x) => x.glyph !== "item")));
});
