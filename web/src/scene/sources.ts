// Какие материалы стоят за выбранным объектом: путь «метка → оригинал» не длиннее двух кликов.
import type { Case, Source } from "../types/generated";

export function sourcesFor(c: Case, id: string): Source[] {
  const ids = new Set<string>();
  const add = (s?: string | null) => s && ids.add(s);
  const pattern = c.patterns.find((p) => p.id === id);
  if (pattern) {
    add(pattern.sourceId);
    c.stains.filter((s) => s.patternId === id).forEach((s) => add(s.sourceId));
  }
  c.stains.filter((s) => s.id === id).forEach((s) => add(s.sourceId));
  const labsOf = (sampleId: string) => c.labResults.filter((r) => r.sampleId === sampleId).forEach((r) => add(r.sourceId));
  if (c.samples.some((s) => s.id === id)) labsOf(id);
  c.samples.filter((s) => s.objectId === id).forEach((s) => labsOf(s.id));
  c.labResults.filter((r) => r.id === id).forEach((r) => add(r.sourceId));
  c.observations.filter((o) => o.objectId === id || o.placeId === id || o.id === id).forEach((o) => add(o.sourceId));
  c.measures.filter((m) => m.targetId === id).forEach((m) => add(m.sourceId));
  c.statements.filter((s) => s.id === id || s.speakerId === id).forEach((s) => add(s.sourceId));
  // метка своего дела: материалы, на которых видна улика (задание 22)
  c.objects.filter((o) => o.id === id).forEach((o) => o.sourceIds.forEach(add));
  if (c.sources.some((s) => s.id === id)) add(id);
  return c.sources.filter((s) => ids.has(s.id));
}
