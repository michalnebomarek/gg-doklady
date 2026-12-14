// Vymyšlená zkušební data pro režim "zkušební". Nic z toho není skutečné.
import { shiftMonth, today } from "./format.js";

export function demoData() {
  const m0 = today().slice(0, 7);
  const m1 = shiftMonth(m0, -1);
  const d = (m, day) => `${m}-${String(day).padStart(2, "0")}`;
  let id = 0;
  const doc = (month, num, co, kolik, day, uhrada, kategorie, extra = {}) => ({
    id: `demo-${++id}`,
    month,
    num,
    co,
    kolik,
    eur: null,
    kdy: d(month, day),
    uhrada,
    platil: uhrada === "pokladna" ? extra.platil || "Michal" : null,
    pozn: "",
    kategorie,
    akce: extra.akce || null,
    files: extra.noFile ? [] : [{ name: `${month}_${String(num).padStart(2, "0")}.pdf`, mime: "application/pdf" }],
    ...extra,
  });

  const doklady = [
    doc(m1, 1, "Shoptet předplatné", 5750, 2, "karta", "e-shop"),
    doc(m1, 2, "Capcut předplatné", 699, 4, "karta", "admin"),
    doc(m1, 3, "Nafta Orlen", 1840.5, 9, "pokladna", "cestovní náklady", { platil: "Martin", akce: "Winter Season" }),
    doc(m1, 4, "Ubytování Livigno", 7200, 11, "karta", "cestovní náklady", { akce: "Winter Season", eur: 288 }),
    doc(m1, 5, "Vzorky dresů", 3100, 15, "karta", "merch – vzorkování"),
    doc(m1, 6, "Parkování Praha", 180, 20, "pokladna", "cestovní náklady", { platil: "Václav" }),
    doc(m1, 7, "Mikrofon Rode", 4290, 23, "karta", "vybavení studia a technika"),
    doc(m0, 1, "Shoptet předplatné", 5750, 1, "karta", "e-shop"),
    doc(m0, 2, "Claude předplatné", 453.9, 2, "karta", "admin", { eur: 18 }),
    doc(m0, 3, "Nákup rekvizit v Jysku", 1800, 3, "pokladna", "vybavení studia a technika", { platil: "Michal" }),
    doc(m0, 4, "Půjčení techniky", 1597, 5, "karta", "produkce", { noFile: true }),
    doc(m0, 6, "Dálniční známka", 440, 6, "pokladna", "cestovní náklady", { platil: "Martin" }),
  ];

  const prijmy = [
    { id: "demo-p1", month: m1, num: 1, co: "Partnerství – zimní epizody", kolik: 45000, kdy: d(m1, 12), akce: "Winter Season", pozn: "", files: [] },
    { id: "demo-p2", month: m1, num: 2, co: "Tržby e-shop", kolik: 18320, kdy: d(m1, 28), akce: null, pozn: "", files: [] },
    { id: "demo-p3", month: m0, num: 1, co: "YouTube výplata", kolik: 6210, kdy: d(m0, 3), akce: null, pozn: "", files: [] },
  ];

  const zapujcky = [
    { id: "demo-z1", month: m1, num: 1, who: "Martin", kolik: 50000, kdy: d(m1, 5), pozn: "na výrobu merche",
      files: [{ name: `${m1}_Z01_smlouva.pdf`, mime: "application/pdf" }],
      splatky: [{ id: "s1", kolik: 20000, kdy: d(m1, 27) }] },
    { id: "demo-z2", month: m0, num: 1, who: "Václav", kolik: 30000, kdy: d(m0, 2), pozn: "", files: [], splatky: [] },
  ];

  return { doklady, prijmy, zapujcky, people: ["Michal", "Martin", "Václav"] };
}
