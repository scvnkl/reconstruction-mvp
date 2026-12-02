// Проверка на этапе сборки: эталонные файлы дел читаются сгенерированными типами.
// Каждое поле JSON должно существовать в типе Case (ключи «_…» — комментарии, пропускаются).
// Если tsc ругается здесь — контракт и данные разошлись: python -m contracts.export && npm run gen:types.
import type { Case } from "./generated";
import lab305 from "../../../cases/lab-305/case.json";
import workshop from "../../../examples/workshop.json";

type AllKeys<T> = T extends unknown ? keyof T : never;
type Prop<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;
type DataKeys<R> = Exclude<keyof R, `_${string}`>;

/** true, если все поля Raw (рекурсивно) есть в типе T. */
export type FieldsExist<Raw, T> = [Raw] extends [null]
  ? true
  : Raw extends readonly (infer R)[]
    ? NonNullable<T> extends readonly (infer U)[]
      ? FieldsExist<R, U>
      : false
    : Raw extends object
      ? Exclude<DataKeys<Raw>, AllKeys<NonNullable<T>>> extends never
        ? false extends { [K in DataKeys<Raw>]: FieldsExist<Raw[K], Prop<NonNullable<T>, K>> }[DataKeys<Raw>]
          ? false
          : true
        : false
      : true;

export const lab305Fits: FieldsExist<typeof lab305, Case> = true;
export const workshopFits: FieldsExist<typeof workshop, Case> = true;
