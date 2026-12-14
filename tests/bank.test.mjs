import test from "node:test";
import assert from "node:assert/strict";
import { parseGPC, reconcile, demoGPC } from "../js/bank.js";

const doklady = [
  { id: "a", month: "2026-12", uhrada: "karta", kolik: 5750, kdy: "2026-12-01", co: "Shoptet" },
  { id: "b", month: "2026-12", uhrada: "karta", kolik: 453.9, eur: 18, kdy: "2026-12-02", co: "Claude" },
  { id: "c", month: "2026-12", uhrada: "karta", kolik: 1597, kdy: "2026-12-05", co: "Půjčení techniky" },
  { id: "d", month: "2026-12", uhrada: "pokladna", kolik: 440, kdy: "2026-12-06", co: "Známka" },
];
const prijmy = [{ id: "p", month: "2026-12", kolik: 6210, kdy: "2026-12-03", co: "YouTube" }];

test("GPC: načtení zkušebního výpisu", () => {
  const st = parseGPC(demoGPC("2026-12", doklady, prijmy));
  assert.equal(st.account, "123456789");
  const amounts = st.txs.map((t) => t.amount);
  assert.ok(amounts.includes(-5750));
  assert.ok(amounts.includes(6210));
  assert.ok(st.txs.every((t) => /^2026-12-\d\d$/.test(t.date)));
  assert.equal(st.txs.find((t) => t.amount === -5750).date, "2026-12-03"); // posunuté datum
});

test("párování s doklady, příjmy a chybějící položky", () => {
  const st = parseGPC(demoGPC("2026-12", doklady, prijmy));
  const r = reconcile(st.txs, { doklady, prijmy }, { from: "2026-12-01", to: "2026-12-31" });
  const shoptet = r.matched.find((m) => m.item.id === "a");
  assert.equal(shoptet.dateDiff, 2);
  assert.ok(r.matched.find((m) => m.item.id === "p"));
  // doklad b ve výpisu chybí, pokladna se nepáruje
  assert.deepEqual(r.missingInBank.map((d) => d.id), ["b"]);
  // výběr z bankomatu, Alza a poplatek nemají doklad
  assert.equal(r.unmatchedTx.length, 3);
});

test("ručně vyřešené platby", () => {
  const st = parseGPC(demoGPC("2026-12", doklady, prijmy));
  const fee = st.txs.find((t) => t.amount === -85);
  const r = reconcile(st.txs, { doklady, prijmy, resolved: { [fee.id]: { type: "ignore", label: "poplatek banky" } } });
  assert.equal(r.unmatchedTx.length, 2);
});

test("platba v EUR s jiným kurzem", () => {
  const txs = [{ id: "x", date: "2026-12-03", amount: -460.2, name: "ANTHROPIC" }];
  const r = reconcile(txs, { doklady });
  assert.equal(r.matched[0].item.id, "b");
  assert.equal(r.matched[0].amountDiff, 6.3);
});

test("zápůjčka a splátka", () => {
  const zapujcky = [{ id: "z", who: "Martin", kolik: 50000, kdy: "2026-12-05", splatky: [{ id: "s", kolik: 20000, kdy: "2026-12-20" }] }];
  const txs = [
    { id: "1", date: "2026-12-05", amount: 50000, name: "VKLAD" },
    { id: "2", date: "2026-12-21", amount: -20000, name: "MARTIN" },
  ];
  const r = reconcile(txs, { zapujcky });
  assert.deepEqual(r.matched.map((m) => m.kind).sort(), ["splatka", "zapujcka"]);
});
