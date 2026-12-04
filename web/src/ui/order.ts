// Порядок версий на экране — по номеру: H1, H2, …, H10. Так версия стоит на одном месте в матрице, в списке сцены
// и в отчёте, кто бы её ни предложил и как бы её ни оценил счёт.

const key = (id: string): [string, number, string] => {
  const m = /^(\D*)(\d+)(.*)$/.exec(id);
  return m ? [m[1], Number(m[2]), m[3]] : [id, Number.POSITIVE_INFINITY, ""];
};

export function compareVersionIds(a: string, b: string): number {
  const [pa, na, ra] = key(a);
  const [pb, nb, rb] = key(b);
  return pa.localeCompare(pb) || na - nb || ra.localeCompare(rb);
}

export const byVersionId = (ids: readonly string[]): string[] => [...ids].sort(compareVersionIds);

export const sortVersions = <T extends { id: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => compareVersionIds(a.id, b.id));
