// Региональные стандарты в интерфейсе: как подписан регион, какие таблички улик и в каких единицах длины.
// Те же правила для отчёта — на сервере (backend/regions.py); источники — docs/regional-standards.md.
import type { Region } from "../state/prefs.ts";

export interface RegionInfo {
  short: string;
  name: string;
  /** Форма отчёта: как называется в стране. */
  form: string;
  /** Подпись таблички на полу и на опоре, на стене и на боку мебели. */
  tent: string;
  sticker: string;
  /** Вид таблички в сцене: ru — наклейка со стрелкой, cn — домик с угловой шкалой, us и eu — наклейка со шкалой. */
  style: "ru" | "us" | "eu" | "cn";
  imperial: boolean;
}

export const REGION_INFO: Record<Region, RegionInfo> = {
  ru: { short: "РФ", name: "Россия", form: "протокол осмотра (УПК РФ)", tent: "треугольная табличка", sticker: "наклейка-указатель со стрелкой", style: "ru", imperial: false },
  us: { short: "США", name: "США", form: "Crime Scene Report (NIJ)", tent: "маркер-домик (tent)", sticker: "самоклеящийся маркер", style: "us", imperial: true },
  eu: { short: "ЕС", name: "Европейский союз", form: "отчёт по ENFSI, ISO/IEC 17020", tent: "маркер-домик", sticker: "самоклеящийся маркер со шкалой", style: "eu", imperial: false },
  cn: { short: "Китай", name: "Китай", form: "现场勘验笔录", tent: "табличка «人» с угловой шкалой", sticker: "наклейка с номером", style: "cn", imperial: false },
};

export const REGION_ORDER: Region[] = ["ru", "us", "eu", "cn"];

const comma = (x: number, d: number) => x.toFixed(d).replace(".", ",");

/** Длина для подписи: метры с запятой; в США — футы и дюймы (4′ 1″). */
export function formatLength(mm: number, region: Region, digits = 2): string {
  if (REGION_INFO[region].imperial) {
    const inches = Math.round(Math.abs(mm) / 25.4);
    const ft = Math.floor(inches / 12);
    return `${mm < 0 ? "−" : ""}${ft}′ ${inches % 12}″`;
  }
  return `${comma(mm / 1000, digits)} м`;
}

/** Шаг масштабной линейки плана: 1 м или 3 фута (0,9144 м). */
export const scaleStepMm = (region: Region): number => (REGION_INFO[region].imperial ? 914.4 : 1000);
export const scaleStepLabel = (region: Region): string => (REGION_INFO[region].imperial ? "3 фута" : "1 м");
