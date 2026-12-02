import { msg } from "gt-react";

/** Stored by id, so a later palette change recolors existing marks. */
export const THREAD_COLORS = {
  red: { label: msg("Red"), hex: "#ef4444" },
  orange: { label: msg("Orange"), hex: "#f97316" },
  yellow: { label: msg("Yellow"), hex: "#eab308" },
  green: { label: msg("Green"), hex: "#22c55e" },
  blue: { label: msg("Blue"), hex: "#3b82f6" },
  purple: { label: msg("Purple"), hex: "#a855f7" },
  pink: { label: msg("Pink"), hex: "#ec4899" },
  gray: { label: msg("Gray"), hex: "#71717a" },
} as const;

export type ThreadColorId = keyof typeof THREAD_COLORS;

export const THREAD_COLOR_IDS = Object.keys(THREAD_COLORS) as ReadonlyArray<ThreadColorId>;

export function isThreadColorId(value: unknown): value is ThreadColorId {
  return typeof value === "string" && Object.hasOwn(THREAD_COLORS, value);
}

/** A background-image layer, so the row's own hover, selected and active colors stay under it. */
export function threadColorTint(color: ThreadColorId): string {
  const tint = `color-mix(in srgb, ${THREAD_COLORS[color].hex} 18%, transparent)`;
  return `linear-gradient(${tint}, ${tint})`;
}

const swatchCache = new Map<ThreadColorId, string>();

/** A dot for menu items; native menus take only images. Undefined where no canvas exists. */
export function threadColorSwatch(color: ThreadColorId): string | undefined {
  const cached = swatchCache.get(color);
  if (cached !== undefined) return cached;
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  if (context === null) return undefined;
  context.fillStyle = THREAD_COLORS[color].hex;
  context.beginPath();
  context.arc(16, 16, 12, 0, Math.PI * 2);
  context.fill();
  const url = canvas.toDataURL("image/png");
  swatchCache.set(color, url);
  return url;
}
