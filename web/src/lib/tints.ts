/** Colour accents for the elegant (night-sea) style. "moon" is the original look. */
export type ElegantTint = "moon" | "silver" | "rose" | "sage" | "ocean" | "lavender" | "amber";

export const ELEGANT_TINTS: { id: ElegantTint; name: string; color: string }[] = [
  { id: "moon", name: "Moonlight", color: "#c9b88f" },
  { id: "silver", name: "Silver", color: "#cfd6e0" },
  { id: "rose", name: "Rose", color: "#e3a6b4" },
  { id: "sage", name: "Sage", color: "#a9c4a0" },
  { id: "ocean", name: "Ocean", color: "#8ec5e0" },
  { id: "lavender", name: "Lavender", color: "#b8a6e8" },
  { id: "amber", name: "Amber", color: "#e6b366" },
];

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/** Colour grade for the water, relative to the original moonlight (which gives 1, 1, 1). */
export function waterGrade(id: ElegantTint): [number, number, number] {
  const base = hex("#c9b88f"), c = hex(ELEGANT_TINTS.find((t) => t.id === id)?.color ?? "#c9b88f");
  const lb = lum(base), lc = lum(c);
  return [0, 1, 2].map((i) => 1 + ((c[i] / lc) / (base[i] / lb) - 1) * 0.55) as [number, number, number];
}
