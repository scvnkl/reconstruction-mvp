// Время на месте происшествия — общее для плана и 3D: кто где в момент t (по материалам, со слов, предположение),
// событие выбранной версии и где плеер замедляется. Считается один раз в разделе «Место происшествия»,
// план и сцена получают готовое: одинаковые фигуры, одинаковые подписи.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { reportError } from "../app/errors";
import { useScene } from "../state/scene";
import type { CaseView, PhysicsReport } from "../types/generated";
import { observationsNear } from "./caseGeometry.ts";
import { buildNav, type NavGrid } from "./navigation.ts";
import { assumedWalks, figuresAt, versionFigure, type Figure } from "./people.ts";
import { reenact, reenactAt, type Reenactment } from "./reenact.ts";
import type { Vec3 } from "./units.ts";
import { useShownTime } from "./useShownTime.ts";

export interface Reconstruction {
  nav: NavGrid;
  /** Люди по материалам в момент t: наблюдение, переход между наблюдениями, со слов. */
  figures: Figure[];
  /** Участники события выбранной версии в момент t (реконструкция) — одни и те же для плана и 3D. */
  actors: Figure[];
  /** Версия без разыгранного события: одна фигура по точкам версии. */
  ghost: Figure | null;
  reen: Reenactment | null;
  /** Наблюдения около t, которые в помещении не показать (проходная, коридор). */
  offscene: ReturnType<typeof observationsNear>;
  playEvent: () => void;
}

/** Начало события версии на плеере: за 2 с до первого движения. */
export function eventStart(r: { spans: [number, number][]; impactT: number }): number {
  return Math.max(0, Math.min(r.impactT, ...r.spans.map((s) => s[0])) - 2);
}

export function useReconstruction(view: CaseView): Reconstruction {
  const c = view.case;
  const nav = useMemo(() => buildNav(c), [c]);
  const bpa = useScene((s) => s.bpa);
  const t = useScene((s) => s.t);
  const hid = useScene((s) => s.selectedHypothesisId);
  const clarifications = view.state.clarifications;
  // точки происхождения брызг из расчёта эксперта: голова в момент удара и голова лежащего — там
  const origins = useMemo(() => Object.fromEntries(Object.entries(bpa).map(([k, r]) => [k, r.medianMm])) as Record<string, Vec3>, [bpa]);
  const shownT = useShownTime();
  const observed = useMemo(() => figuresAt(c, nav, shownT, clarifications, origins), [c, nav, shownT, clarifications, origins]);
  const offscene = observationsNear(c, t).filter((o) => !o.positionMm);
  const hypotheses = view.state.hypotheses;
  const hyp = hypotheses.find((h) => h.id === hid) ?? null;

  // механизм, фазы и тайминги события — из физики сервера: без плана версия на сцене не разыгрывается
  const [physics, setPhysics] = useState<PhysicsReport | null>(null);
  useEffect(() => {
    let alive = true;
    api.physics(c.id).then((r) => alive && setPhysics(r), () => alive && setPhysics(null));
    return () => {
      alive = false;
    };
  }, [c.id, hypotheses]);
  const plan = physics?.plans.find((p) => p.hypothesisId === hyp?.id) ?? null;
  // реконструкция версии не должна ронять раздел: если расчёт упал, остаются наблюдения, ошибка — в журнал
  const reen = useMemo(() => {
    if (!hyp) return null;
    try {
      return reenact(c, nav, hyp, origins, plan);
    } catch (e) {
      void reportError(e, `reenact ${hyp.id}`);
      return null;
    }
  }, [c, nav, hyp, origins, plan]);

  // Участники события версии в момент t. Считаются здесь, а не в слое 3D: план и сцена показывают одних и тех же людей
  // в одних и тех же точках. Предполагаемая фигура того же человека не нужна, когда версия показывает его самого.
  const actors = useMemo(() => (hyp && reen && shownT !== null ? reenactAt(reen, nav, shownT, hyp.title) : []), [hyp, reen, nav, shownT]);
  const ghost = useMemo(() => (hyp && !reen ? versionFigure(c, nav, hyp, shownT) : null), [c, nav, hyp, reen, shownT]);
  const figures = useMemo(
    () => (actors.length ? observed.filter((f) => !(f.kind === "assumed" && actors.some((a) => a.objectId === f.objectId))) : observed),
    [observed, actors],
  );

  // плеер замедляется до реального времени там, где кто-то движется: переходы между наблюдениями и событие версии
  const walks = useMemo(() => assumedWalks(c, nav), [c, nav]);
  useEffect(() => {
    const spans: [number, number][] = [...walks.map((w) => [w.from - 1, w.to + 1] as [number, number]), ...(reen?.spans ?? [])];
    useScene.getState().setSlowSpans(spans.sort((a, b) => a[0] - b[0]));
  }, [walks, reen]);

  // Другая версия — плеер встаёт в начало её события, камера — на место события.
  // Пересчёт той же версии (пришёл расчёт брызг, обновилась физика) плеер не трогает.
  // Пришли по адресу с версией и моментом (holdT) — момент из адреса не перебиваем.
  const shownEvent = useRef<string | null>(null);
  useEffect(() => {
    const store = useScene.getState();
    const ev = reen ? { hypothesisId: reen.hypothesisId, from: eventStart(reen), to: Math.max(...reen.spans.map((s) => s[1]), reen.impactT + 3), impactT: reen.impactT } : null;
    store.setVersionEvent(ev);
    if (ev && ev.hypothesisId !== shownEvent.current) {
      store.focusOn(reen!.view.center, reen!.view.radius, reen!.view.from);
      if (store.holdT) store.setHoldT(false);
      else {
        store.setPlaying(false);
        store.setT(ev.from);
      }
    }
    shownEvent.current = ev?.hypothesisId ?? null;
  }, [reen]);

  const playEvent = () => {
    if (!reen) return;
    const store = useScene.getState();
    // камера — на всё место события (удар, падение, куда тело попало); время — чуть раньше первого движения
    store.focusOn(reen.view.center, reen.view.radius, reen.view.from);
    store.setT(eventStart(reen));
    store.setPlaying(true);
  };

  return { nav, figures, actors, ghost, reen, offscene, playEvent };
}
