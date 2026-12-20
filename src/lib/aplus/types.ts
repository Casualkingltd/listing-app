// A+ content (Amazon "Product Description" banners and Brand Story) for one product on one
// Amazon account. The copy is written by the AI and edited by the seller; the pictures are
// drawn by the app (render.ts) from the product's own photos, or from lifestyle pictures an
// image AI makes from them.

export const ICONS = [
  "leaf", "shield", "arrows", "award", "drop", "feather", "heart", "star", "check", "sun", "moon",
  "snowflake", "thermo", "wash", "ruler", "box", "sparkle", "hand", "layers", "clock", "home", "bolt",
] as const;
export type Icon = (typeof ICONS)[number];

export const MODULE_KEYS = ["hero", "features", "closeups", "audience", "closing"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export const MODULE_INFO: Record<ModuleKey, { label: string; what: string; items: number }> = {
  hero: { label: "Header banner", what: "Big product name, a short promise and a photo, like the top of the example.", items: 0 },
  features: { label: "Feature icons", what: "Four icons with short labels on a colour background.", items: 4 },
  closeups: { label: "Features close-up", what: "The product with three round close-ups, each with a title and one line.", items: 3 },
  audience: { label: "Who it is for", what: "Three photos with one label each (e.g. Babies / Adults / Seniors).", items: 3 },
  closing: { label: "Closing banner", what: "A lifestyle photo with one last line, like the example's Experience banner.", items: 0 },
};

export type Theme = { primary: string; secondary: string; accent: string };

export type Item = {
  title: string;
  text: string;
  icon: Icon;
  /** Photo file name for this item (close-up or audience panel); null = pick from the product photos. */
  photo: string | null;
  /** What an image AI should draw for this panel (audience panels). */
  scene: string;
};

export type Module = {
  key: ModuleKey;
  on: boolean;
  script: string;
  headline: string;
  tagline: string;
  items: Item[];
  photo: string | null;
  scene: string;
  alt: string;
  /** The drawn 970 x 600 picture. */
  image: string | null;
  /** What the picture was made from, so Gemini only remakes a banner that changed. */
  sig?: string;
  /** Why the picture could not be made last time; cleared once it is made. */
  problem?: string | null;
};

export type BrandStory = {
  on: boolean;
  title: string;
  description: string;
  about_title: string;
  slogan: string;
  better_title: string;
  better: string[];
  qa: { q: string; a: string }[];
  /** Brand logo, uploaded by the seller. */
  logo: string | null;
  photo: string | null;
  scene: string;
  /** Drawn pictures: background (desktop 1464 x 625, mobile 463 x 625), logo card 315 x 145, facts card 362 x 453. */
  images: { desktop: string | null; mobile: string | null; logo: string | null; better: string | null };
  sig?: string;
  /** Why the picture could not be made last time; cleared once it is made. */
  problem?: string | null;
};

/** Who makes the pictures: Gemini designs each whole banner; the templates are drawn by ListFlow itself. */
export type Engine = "gemini" | "templates";

export type AplusDoc = {
  /** null = Gemini when a Gemini key is set, else the templates. */
  engine: Engine | null;
  /** The seller's design notes for Gemini (style, mood, layout wishes). */
  style: string;
  theme: Theme;
  modules: Module[];
  brand: BrandStory;
  /** Pictures made by the image AI for this product (file names), offered with the product photos. */
  made: string[];
  notes: string[];
};

/** What Amazon holds for one content document. */
export type AmazonSide = {
  key: string | null;
  status: string | null;
  asins: string[];
  messages: string[];
  checked_at: string | null;
  submitted_at: string | null;
  /** Picture file name → upload id, so unchanged pictures are not sent twice. */
  uploads: Record<string, string>;
  /** Amazon's catalog did not have some ASINs yet (just published): ListFlow sends again by itself until `until`. */
  retry?: { asins: string[]; missing: string[]; next: string; until: string; tries: number } | null;
};

export const emptyAmazon = (): AmazonSide => ({ key: null, status: null, asins: [], messages: [], checked_at: null, submitted_at: null, uploads: {} });

export const DEFAULT_THEME: Theme = { primary: "#5b2bbf", secondary: "#1f4fb4", accent: "#f5b800" };

const blankItem = (icon: Icon = "check"): Item => ({ title: "", text: "", icon, photo: null, scene: "" });

export function blankDoc(): AplusDoc {
  return {
    engine: null,
    style: "",
    theme: { ...DEFAULT_THEME },
    modules: MODULE_KEYS.map((key) => ({
      key, on: true, script: "", headline: "", tagline: "", photo: null, scene: "", alt: "", image: null,
      items: Array.from({ length: MODULE_INFO[key].items }, () => blankItem()),
    })),
    brand: {
      on: false, title: "", description: "", about_title: "", slogan: "", better_title: "", better: ["", "", ""],
      qa: [{ q: "", a: "" }, { q: "", a: "" }, { q: "", a: "" }], logo: null, photo: null, scene: "",
      images: { desktop: null, mobile: null, logo: null, better: null },
    },
    made: [],
    notes: [],
  };
}

/** Text limits Amazon and the pictures allow; shared by the AI prompt, the form and the checks. */
export const LIMITS = {
  script: 28,
  headline: 26,
  tagline: 48,
  itemTitle: 22,
  itemText: 70,
  alt: 100,
  bsTitle: 30,
  bsDescription: 135,
  bsSlogan: 450,
  bsQuestion: 70,
  bsAnswer: 200,
  betterLine: 40,
};
