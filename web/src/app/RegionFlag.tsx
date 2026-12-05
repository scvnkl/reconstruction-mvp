// Флаг региона для переключателя стандарта: маленький SVG, геометрия — в flags.ts.
import type { Region } from "../state/prefs.ts";
import { FLAG_COLORS, FLAG_H, FLAG_W, US_CANTON, US_STRIPE, cnStars, euStars, toPoints, usStars } from "./flags.ts";

function Body({ region }: { region: Region }) {
  switch (region) {
    case "ru": {
      const c = FLAG_COLORS.ru;
      const h = FLAG_H / 3;
      return (
        <>
          <rect width={FLAG_W} height={h} fill={c.white} />
          <rect y={h} width={FLAG_W} height={h} fill={c.blue} />
          <rect y={2 * h} width={FLAG_W} height={h} fill={c.red} />
        </>
      );
    }
    case "us": {
      const c = FLAG_COLORS.us;
      return (
        <>
          <rect width={FLAG_W} height={FLAG_H} fill={c.white} />
          {Array.from({ length: 7 }, (_, i) => (
            <rect key={i} y={2 * i * US_STRIPE} width={FLAG_W} height={US_STRIPE} fill={c.red} />
          ))}
          <rect width={US_CANTON[0]} height={US_CANTON[1]} fill={c.blue} />
          {usStars().map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r={0.38} fill={c.white} />
          ))}
        </>
      );
    }
    case "eu": {
      const c = FLAG_COLORS.eu;
      return (
        <>
          <rect width={FLAG_W} height={FLAG_H} fill={c.blue} />
          {euStars().map((s, i) => (
            <polygon key={i} points={toPoints(s)} fill={c.yellow} />
          ))}
        </>
      );
    }
    case "cn": {
      const c = FLAG_COLORS.cn;
      return (
        <>
          <rect width={FLAG_W} height={FLAG_H} fill={c.red} />
          {cnStars().map((s, i) => (
            <polygon key={i} points={toPoints(s)} fill={c.yellow} />
          ))}
        </>
      );
    }
  }
}

/** Флаг 21×14 пикселей; подпись — рядом текстом, поэтому для чтения с экрана флаг скрыт. */
export function RegionFlag({ region }: { region: Region }) {
  return (
    <svg className="flag" viewBox={`0 0 ${FLAG_W} ${FLAG_H}`} aria-hidden="true" focusable="false" data-flag={region}>
      <Body region={region} />
    </svg>
  );
}
