// Люди и пути в сцене: node --test src/scene/people.test.ts. На обоих учебных делах — код не подогнан под одно.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildNav, findPath, floorAt, heightAt, isFree, pathLength, STEP_UP_MM } from "./navigation.ts";
import { assumedWalks, figuresAt, poseFromHead, versionFigure, WALK_MM_S } from "./people.ts";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../../../cases/${p}`, import.meta.url), "utf-8"));
const lab = read("lab-305/case.json");
const stairs = read("stairs-02/case.json");
const labNav = buildNav(lab);
const stairsNav = buildNav(stairs);

/** Уточнения из учебного примера: то, что пользователь принял по показаниям. */
const clarified = (p: string) =>
  read(p)
    .tests.filter((x: { statementId: string | null }) => x.statementId)
    .map((x: { id: string; statementId: string; quote: string; claim: unknown }) => ({ id: x.id, statementId: x.statementId, quote: x.quote, claim: x.claim, note: null }));

test("пол: ступени и площадка — на своей высоте, мебель — препятствие", () => {
  assert.equal(floorAt(stairs, 700, 1600), 150);   // первая ступень
  assert.equal(floorAt(stairs, 700, 5000), 1500);  // верхняя площадка
  assert.equal(floorAt(stairs, 2000, 1000), 0);    // пол у двери
  assert.equal(isFree(labNav, 350, 1650), false);   // рабочий стол
  assert.equal(isFree(labNav, 3000, 2000), true);   // середина лаборатории
  assert.equal(isFree(labNav, 3600, 1300), false);  // упавшая коробка на полу
});

test("путь обходит мебель и не пересекает стол", () => {
  const p = findPath(labNav, [700, 0, 1700], [4200, 0, 950]);
  assert.ok(p && p.length >= 2);
  for (let k = 0; k <= 50; k++) {
    const d = pathLength(p!) * (k / 50);
    // точка на пути свободна
    let left = d;
    for (let i = 1; i < p!.length; i++) {
      const seg = Math.hypot(p![i][0] - p![i - 1][0], p![i][2] - p![i - 1][2]);
      if (left <= seg) {
        const f = seg ? left / seg : 0;
        const x = p![i - 1][0] + (p![i][0] - p![i - 1][0]) * f;
        const z = p![i - 1][2] + (p![i][2] - p![i - 1][2]) * f;
        assert.ok(isFree(labNav, x, z), `точка ${Math.round(x)}, ${Math.round(z)} внутри мебели`);
        break;
      }
      left -= seg;
    }
  }
});

test("с площадки вниз — только по лестнице: перепад между соседними точками не больше шага", () => {
  const p = findPath(stairsNav, [1400, 1500, 5250], [700, 0, 1600]);
  assert.ok(p);
  const total = pathLength(p!);
  assert.ok(total > 3000, `путь ${Math.round(total)} мм — должен идти по маршу`);
  let prev = heightAt(stairsNav, p![0][0], p![0][2]);
  for (let i = 1; i < p!.length; i++) {
    const [a, b] = [p![i - 1], p![i]];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 50);
    for (let k = 1; k <= n; k++) {
      const h = heightAt(stairsNav, a[0] + ((b[0] - a[0]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n);
      assert.ok(Math.abs(h - prev) <= STEP_UP_MM, `скачок высоты ${Math.round(h - prev)} мм`);
      prev = h;
    }
  }
});

test("лаборатория: наблюдение у стола, переход — предположение, у стремянки лежит", () => {
  const at = (t: number) => figuresAt(lab, labNav, t);
  assert.deepEqual(at(7920).map((f) => [f.objectId, f.kind, f.pose]), [["lebedev", "observed", "standing"]]);
  // между наблюдениями стоит на последнем известном месте, а идёт со скоростью шага — перед следующим наблюдением
  const mid = at(10000);
  assert.equal(mid.length, 1);
  assert.equal(mid[0].kind, "assumed");
  assert.equal(mid[0].walking, false);
  assert.match(mid[0].note, /место неизвестно/);
  const w = assumedWalks(lab, labNav).find((x) => x.objectId === "lebedev")!;
  assert.ok(w.to - w.from < 10, `переход ${Math.round(w.to - w.from)} с — это шаги, а не час`);
  assert.ok(pathLength(w.route) / (w.to - w.from) >= WALK_MM_S * 0.9);
  const walking = at((w.from + w.to) / 2)[0];
  assert.equal(walking.walking, true);
  assert.match(walking.note, /путь и время неизвестны/);
  const end = at(12000)[0];
  assert.equal(end.pose, "lying");
  assert.equal(end.kind, "observed");
  // лежит рядом со стремянкой (не дальше 1,5 м от зоны) и не внутри мебели
  assert.ok(Math.hypot(end.positionMm[0] - 4200, end.positionMm[2] - 950) < 1500);
  assert.ok(isFree(labNav, end.positionMm[0], end.positionMm[2]));
  // Белов ни разу не наблюдался в комнате: без показаний и версии его в сцене нет
  assert.ok(!at(7500).some((f) => f.objectId === "belov"));
  assert.deepEqual(figuresAt(lab, labNav, null), []);
});

test("показания дают фигуру «со слов» с именем говорящего", () => {
  const f = figuresAt(lab, labNav, 1800, clarified("lab-305/fixtures/claims.json"));
  assert.equal(f.length, 1);
  assert.equal(f[0].objectId, "belov");
  assert.equal(f[0].kind, "stated");
  assert.match(f[0].note, /^Белов А\. Д\.: лаборатория 305 \(где именно — не сказано\), 18:30/);
  // Сомова: Лебедев у стремянки около 21:10 — поза берётся из наблюдения в той же зоне
  const s = figuresAt(lab, labNav, 11400, clarified("lab-305/fixtures/claims.json")).find((x) => x.objectId === "lebedev" && x.kind === "stated");
  assert.equal(s?.pose, "lying");
});

test("лестница: Громов спускается по маршу и лежит у нижних ступеней", () => {
  const w = assumedWalks(stairs, stairsNav).find((x) => x.objectId === "gromov")!;
  const walk = figuresAt(stairs, stairsNav, (w.from + w.to) / 2).find((f) => f.objectId === "gromov")!;
  assert.equal(walk.walking, true);
  assert.equal(walk.kind, "assumed");
  assert.ok(walk.positionMm[1] > 150 && walk.positionMm[1] < 1500, `высота ${walk.positionMm[1]} — на ступенях`);
  const down = figuresAt(stairs, stairsNav, 3300).find((f) => f.objectId === "gromov")!;
  assert.equal(down.pose, "lying");
  assert.equal(down.positionMm[1], 0);
  // голова у первой ступени: от таза на 850 мм по направлению heading
  const head = [down.positionMm[0] + Math.sin(down.heading) * 850, down.positionMm[2] + Math.cos(down.heading) * 850];
  assert.ok(Math.hypot(head[0] - 700, head[1] - 1500) < 500, `голова в ${head.map(Math.round)}`);
  // Ким стоит на площадке, двое не стоят в одной точке
  const both = figuresAt(stairs, stairsNav, 3000);
  assert.equal(both.length, 2);
  assert.ok(Math.hypot(both[0].positionMm[0] - both[1].positionMm[0], both[0].positionMm[2] - both[1].positionMm[2]) >= 450);
});

test("призрак версии: поза по высоте головы над полом", () => {
  assert.equal(poseFromHead([0, 500]), "lying");
  assert.equal(poseFromHead([900, 1400]), "sitting");
  assert.equal(poseFromHead([1500, 1800]), "standing");
  assert.equal(poseFromHead([1900, 2300], 750), "sitting");
  const hyps = read("lab-305/fixtures/hypotheses.json").hypotheses;
  const h2 = versionFigure(lab, labNav, hyps.find((h: { id: string }) => h.id === "H2"), null)!;
  assert.equal(h2.kind, "version");
  assert.equal(h2.pose, "sitting");
  assert.ok(h2.positionMm[1] > 300, "сидит на стуле, а не на полу");
  assert.ok(h2.route && h2.route.length >= 2, "путь к стремянке");
  const h1 = versionFigure(lab, labNav, hyps.find((h: { id: string }) => h.id === "H1"), null)!;
  assert.equal(h1.pose, "lying");
  // «толкнули на пролёте»: лежит на ступенях пролёта, таз в комнате и не в воздухе над полом
  const s2 = read("stairs-02/fixtures/hypotheses.json").hypotheses.find((h: { id: string }) => h.id === "H2");
  const g2 = versionFigure(stairs, stairsNav, s2, null)!;
  assert.equal(g2.pose, "lying");
  assert.ok(isFree(stairsNav, g2.positionMm[0], g2.positionMm[2]), `таз в ${g2.positionMm.map(Math.round)}`);
  assert.ok(g2.positionMm[1] > 0, "на ступени, а не на полу");
});
