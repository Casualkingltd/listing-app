import type { Icon } from "./types";

// Simple line icons on a 48 x 48 grid, drawn with the stroke the caller sets.
export const ICON_SVG: Record<Icon, string> = {
  leaf: `<path d="M10 38 C10 20 22 10 40 9 C40 27 30 38 10 38 Z"/><path d="M10 38 L28 20"/>`,
  shield: `<path d="M24 6 L38 12 V22 C38 32 32 38 24 42 C16 38 10 32 10 22 V12 Z"/><path d="M18 24 L22 28 L30 19"/>`,
  arrows: `<path d="M24 6 V42 M6 24 H42"/><path d="M19 11 L24 6 L29 11 M19 37 L24 42 L29 37 M11 19 L6 24 L11 29 M37 19 L42 24 L37 29"/>`,
  award: `<circle cx="24" cy="18" r="11"/><path d="M17 27 L13 42 L24 37 L35 42 L31 27"/><path d="M20 18 L23 21 L28 15"/>`,
  drop: `<path d="M24 6 C24 6 12 20 12 29 A12 12 0 0 0 36 29 C36 20 24 6 24 6 Z"/><path d="M18 30 A6 6 0 0 0 24 36"/>`,
  feather: `<path d="M38 10 C22 10 12 22 12 38"/><path d="M38 10 C38 27 28 34 15 34"/><path d="M20 27 H31 M25 20 H35"/><path d="M12 38 L8 42"/>`,
  heart: `<path d="M24 40 C10 30 6 23 6 17 A9 9 0 0 1 24 13 A9 9 0 0 1 42 17 C42 23 38 30 24 40 Z"/>`,
  star: `<path d="M24 6 L29 18 L42 19 L32 28 L35 41 L24 34 L13 41 L16 28 L6 19 L19 18 Z"/>`,
  check: `<circle cx="24" cy="24" r="17"/><path d="M16 24 L22 30 L33 18"/>`,
  sun: `<circle cx="24" cy="24" r="8"/><path d="M24 6 V11 M24 37 V42 M6 24 H11 M37 24 H42 M11 11 L15 15 M33 33 L37 37 M11 37 L15 33 M33 15 L37 11"/>`,
  moon: `<path d="M31 7 A17 17 0 1 0 41 31 A13 13 0 0 1 31 7 Z"/><path d="M36 12 L37 15 L40 16 L37 17 L36 20 L35 17 L32 16 L35 15 Z"/>`,
  snowflake: `<path d="M24 6 V42 M8.4 15 L39.6 33 M8.4 33 L39.6 15"/><path d="M19 9 L24 13 L29 9 M19 39 L24 35 L29 39"/>`,
  thermo: `<path d="M20 9 A4 4 0 0 1 28 9 V28 A8 8 0 1 1 20 28 Z"/><path d="M24 17 V33"/>`,
  wash: `<path d="M8 14 H40 L36 40 H12 Z"/><path d="M9 20 C14 25 18 16 24 20 C30 25 34 16 39 20"/>`,
  ruler: `<rect x="6" y="17" width="36" height="14" rx="2"/><path d="M12 17 V23 M18 17 V25 M24 17 V23 M30 17 V25 M36 17 V23"/>`,
  box: `<path d="M8 16 L24 8 L40 16 V34 L24 42 L8 34 Z"/><path d="M8 16 L24 24 L40 16 M24 24 V42"/>`,
  sparkle: `<path d="M24 6 L27 21 L42 24 L27 27 L24 42 L21 27 L6 24 L21 21 Z"/><path d="M38 6 V12 M35 9 H41"/>`,
  hand: `<path d="M16 26 V14 A3 3 0 0 1 22 14 V23 M22 12 A3 3 0 0 1 28 12 V23 M28 14 A3 3 0 0 1 34 14 V25 M34 20 A3 3 0 0 1 40 20 V30 C40 38 34 42 28 42 H24 C18 42 14 38 12 33 L9 26 A3 3 0 0 1 15 24 L16 26"/>`,
  layers: `<path d="M24 8 L42 17 L24 26 L6 17 Z"/><path d="M6 24 L24 33 L42 24 M6 31 L24 40 L42 31"/>`,
  clock: `<circle cx="24" cy="24" r="17"/><path d="M24 14 V24 L31 29"/>`,
  home: `<path d="M7 22 L24 8 L41 22"/><path d="M12 19 V40 H36 V19"/><path d="M20 40 V29 H28 V40"/>`,
  bolt: `<path d="M27 5 L11 27 H23 L20 43 L37 20 H25 Z"/>`,
};
