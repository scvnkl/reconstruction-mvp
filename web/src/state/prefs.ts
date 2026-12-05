// Настройки человека: тема и региональный стандарт. Один переключатель в шапке — и тема, метки улик, единицы и форма
// отчёта меняются везде. Хранятся в браузере (localStorage); без него — значения по умолчанию: тёмная тема, РФ.
import { create } from "zustand";
import type { ReportOptions } from "../types/generated";

export type Theme = "dark" | "light";
export type Region = NonNullable<ReportOptions["standard"]>;

export const THEME_KEY = "nit.theme";
export const REGION_KEY = "nit.region";
const REGIONS: Region[] = ["ru", "us", "eu", "cn"];

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* приватное окно или запрет хранилища: настройка живёт до перезагрузки */
  }
}

export const initialTheme = (): Theme => (read(THEME_KEY) === "light" ? "light" : "dark");
export const initialRegion = (): Region => {
  const r = read(REGION_KEY) as Region | null;
  return r && REGIONS.includes(r) ? r : "ru";
};

export function applyTheme(theme: Theme): void {
  if (typeof document !== "undefined") document.documentElement.dataset.theme = theme;
}

interface PrefsStore {
  theme: Theme;
  region: Region;
  setTheme: (t: Theme) => void;
  setRegion: (r: Region) => void;
}

export const usePrefs = create<PrefsStore>((set) => ({
  theme: initialTheme(),
  region: initialRegion(),
  setTheme: (theme) => {
    write(THEME_KEY, theme);
    applyTheme(theme);
    set({ theme });
  },
  setRegion: (region) => {
    write(REGION_KEY, region);
    set({ region });
  },
}));
