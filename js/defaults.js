// Výchozí seznamy. Po připojení Google tabulky se kategorie a akce
// načítají z listu "Kategorie" a dají se tam upravovat.

export const DEFAULT_CATEGORIES = [
  { name: "admin", keywords: ["předplatné", "capcut", "figma", "claude", "google one", "poplatek", "daň", "úřad", "kolek", "pojištění"] },
  { name: "e-shop", keywords: ["shoptet", "eshop", "e-shop", "doména", "hosting", "zásilkovna", "packeta", "ppl", "balík"] },
  { name: "marketing", keywords: ["google ads", "google reklama", "reklama", "meta ads", "facebook", "instagram", "propagace", "sponzor"] },
  { name: "cestovní náklady", keywords: ["nafta", "benzín", "benzin", "shell", "orlen", "omv", "mol", "eurooil", "známka", "dálniční", "mýto", "parkování", "parking", "ubytování", "hotel", "booking", "airbnb", "jízdenka", "vlak", "letenka", "regiojet"] },
  { name: "vybavení studia a technika", keywords: ["mikrofon", "technika", "alza", "datart", "kabel", "světlo", "stativ", "nábytek", "ikea", "jysk", "rekvizit", "rámování", "rám"] },
  { name: "produkce", keywords: ["střih", "půjčení techniky", "půjčovna", "odvoz", "natáčení", "kameraman", "zvukař"] },
  { name: "grafika a identita", keywords: ["grafika", "grafické", "identita", "logo", "logotyp", "návrh"] },
  { name: "merch – vzorkování", keywords: ["vzorek", "vzorky", "vzorkování", "sample"] },
  { name: "merch – výroba", keywords: ["výroba", "bidon", "bidony", "dres", "tričko", "trika", "mikiny", "potisk", "výšivka"] },
  { name: "ostatní", keywords: [] },
];

export const FALLBACK_CATEGORY = "ostatní";

// Akce/projekty. Klíčová slova fungují stejně jako u kategorií.
export const DEFAULT_AKCE = [
  { name: "Tour", keywords: ["tour", "tdf", "francie"] },
  { name: "Giro", keywords: ["giro", "itálie", "italie"] },
  { name: "Winter Season", keywords: ["winter", "zima"] },
];
