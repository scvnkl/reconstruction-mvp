import { test } from "node:test";
import assert from "node:assert/strict";
import { useWorkspace, viewOf } from "./workspace.ts";

const w = () => useWorkspace.getState();

test("переход между разделами не сбрасывает виды, ячейку, шкалу и прокрутку", () => {
  w().reset();
  w().setMaterialsView("board");
  w().setVersionsView("matrix");
  w().setCell("H2:H2p2");
  w().setTimelineOpen(true);
  w().saveScroll("versions", 37);
  for (const s of ["materials", "place", "report", "versions"] as const) w().setSection(s);
  assert.equal(w().section, "versions");
  assert.equal(w().materialsView, "board");
  assert.equal(w().cell, "H2:H2p2");
  assert.equal(w().timelineOpen, true);
  assert.equal(w().scroll.versions, 37);
  assert.equal(viewOf(w(), "materials"), "board");
  assert.equal(viewOf(w(), "report"), null);
});

test("другое дело — рабочее место с начала: ни ячейка, ни возврат, ни прокрутка не переносятся", () => {
  w().setSection("versions");
  w().setPlaceView("3d");
  w().setCell("H2:H2p2");
  w().saveScroll("versions", 120);
  w().setReturn({
    label: "Вернуться к проверке H2",
    route: { caseId: "lab-305", section: "versions", view: "matrix", sel: null, h: "H2", t: null, cell: "H2:H2p2" },
    scroll: 120,
    inspector: { kind: "basis", cell: "H2:H2p2" },
  });
  w().reset();
  assert.equal(w().section, "place");
  assert.equal(w().placeView, "plan");
  assert.equal(w().cell, null);
  assert.equal(w().returnTo, null);
  assert.deepEqual(w().scroll, {});
});
