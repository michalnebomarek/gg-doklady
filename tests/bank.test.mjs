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

import { parseStatement, dateOf, splitCsv } from "../js/bank.js";

test("výpis: datum v různých zápisech", () => {
  assert.equal(dateOf("14.12.2026"), "2026-12-14");
  assert.equal(dateOf("4. 12. 26"), "2026-12-04");
  assert.equal(dateOf("2026-12-14+01:00"), "2026-12-14");
  assert.equal(dateOf("14/12/2026 10:22"), "2026-12-14");
  assert.equal(dateOf("20261214"), "2026-12-14");
});

test("výpis: camt.053 (ISO 20022)", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Acct><Id><IBAN>CZ6508000000192000145399</IBAN></Id></Acct>
<FrToDt><FrDtTm>2026-12-01T00:00:00</FrDtTm><ToDtTm>2026-12-31T23:59:59</ToDtTm></FrToDt>
<Ntry><NtryRef>111</NtryRef><Amt Ccy="CZK">5750.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-12-01</Dt></BookgDt>
 <NtryDtls><TxDtls><Refs><EndToEndId>/VS2026015/SS/KS0308</EndToEndId></Refs>
 <RltdPties><Cdtr><Nm>Testovací Shop s.r.o.</Nm></Cdtr><CdtrAcct><Id><Othr><Id>123456789/0100</Id></Othr></Id></CdtrAcct></RltdPties>
 <RmtInf><Ustrd>Faktura 2026015</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="CZK">10000</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-12-03</Dt></BookgDt>
 <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Klient &amp; spol.</Nm></Dbtr></RltdPties></TxDtls></NtryDtls></Ntry>
</Stmt></BkToCstmrStmt></Document>`;
  const st = parseStatement(xml, "vypis.xml");
  assert.equal(st.format, "xml");
  assert.equal(st.from, "2026-12-01");
  assert.equal(st.txs.length, 2);
  assert.deepEqual([st.txs[0].date, st.txs[0].amount, st.txs[0].name, st.txs[0].vs, st.txs[0].ks], ["2026-12-01", -5750, "Testovací Shop s.r.o.", "2026015", "308"]);
  assert.deepEqual([st.txs[1].amount, st.txs[1].name], [10000, "Klient & spol."]);
});

test("výpis: camt s prefixem jmenného prostoru", () => {
  const xml = `<?xml version="1.0"?><ns2:Document xmlns:ns2="x"><ns2:Ntry><ns2:Amt Ccy="CZK">99.5</ns2:Amt><ns2:CdtDbtInd>DBIT</ns2:CdtDbtInd><ns2:BookgDt><ns2:DtTm>2026-12-05T10:00:00</ns2:DtTm></ns2:BookgDt></ns2:Ntry></ns2:Document>`;
  const st = parseStatement(xml);
  assert.deepEqual([st.txs[0].date, st.txs[0].amount], ["2026-12-05", -99.5]);
});

test("výpis: Fio XML", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><AccountStatement><Info><accountId>2000000000</accountId><dateStart>2026-12-01+01:00</dateStart><dateEnd>2026-12-31+01:00</dateEnd></Info>
<TransactionList><Transaction><column_22 name="ID pohybu" id="22">2611</column_22><column_0 name="Datum" id="0">2026-12-02+01:00</column_0><column_1 name="Objem" id="1">-453.90</column_1>
<column_5 name="VS" id="5">0042</column_5><column_7 name="Uživatelská identifikace" id="7">Nákup: Testovací kavárna</column_7></Transaction></TransactionList></AccountStatement>`;
  const st = parseStatement(xml);
  assert.deepEqual([st.txs[0].id, st.txs[0].date, st.txs[0].amount, st.txs[0].vs, st.txs[0].name], ["2611", "2026-12-02", -453.9, "42", "Nákup: Testovací kavárna"]);
  assert.equal(st.from, "2026-12-01");
});

test("výpis: CSV (středník, úvodní řádky, české částky, uvozovky)", () => {
  const csv = `"Výpis z účtu";"2000000000/2010"
"Období";"01.12.2026 - 31.12.2026"

"ID pohybu";"Datum";"Objem";"Měna";"Protiúčet";"Kód banky";"KS";"VS";"SS";"Uživatelská identifikace";"Zpráva pro příjemce";"Název protiúčtu"
"1";"01.12.2026";"-5 750,00";"CZK";"123";"0100";"0308";"2026015";"";"";"faktura; prosinec";"Testovací Shop"
"2";"03.12.2026";"10 000,00";"CZK";"";"";"";"";"";"";"";"Klient"
`;
  const st = parseStatement(csv, "vypis.csv");
  assert.equal(st.account, "2000000000/2010");
  assert.equal(st.txs.length, 2);
  assert.deepEqual([st.txs[0].date, st.txs[0].amount, st.txs[0].vs, st.txs[0].name, st.txs[0].note], ["2026-12-01", -5750, "2026015", "Testovací Shop", "faktura; prosinec"]);
  assert.equal(st.txs[1].amount, 10000);
});

test("výpis: CSV s čárkou a zvlášť debet / kredit", () => {
  const csv = "Booking date,Counterparty,Debit,Credit,Message\n2026-12-04,Test Café,120.50,,coffee\n2026-12-05,Client,,2000.00,\n";
  const st = parseStatement(csv);
  assert.deepEqual(st.txs.map((t) => [t.date, t.amount, t.name]), [["2026-12-04", -120.5, "Test Café"], ["2026-12-05", 2000, "Client"]]);
});

test("výpis: GPC pořád funguje přes parseStatement", () => {
  const g = demoGPC("2026-12", doklady, [], []);
  assert.equal(parseStatement(g).format, "gpc");
  assert.ok(parseStatement(g).txs.length > 0);
});

test("výpis: CSV rozdělení s uvozovkami", () => {
  assert.deepEqual(splitCsv('a;"b;c";"d ""e"""\n', ";"), [["a", "b;c", 'd "e"']]);
});

import { matchExpected, parseMT940 } from "../js/bank.js";

test("výpis: MT940", () => {
  const mt = [":20:STMT2612", ":25:CZ1206000000000123456789", ":28C:12/1", ":60F:C261201CZK100000,00",
    ":61:2612011201D5750,00NTRFNONREF//1111", ":86:?20Platba faktury?21VS2026015?30 0100?31123456789?32Testovací Shop s.r.o.",
    ":61:2612031203C10000,00NTRFNONREF//2222", ":86:Prichozi platba VS:2026101 Klient spol",
    ":62F:C261231CZK104250,00", "-"].join("\r\n");
  const st = parseStatement(mt, "vypis.sta");
  assert.equal(st.format, "mt940");
  assert.equal(st.txs.length, 2);
  assert.deepEqual([st.txs[0].date, st.txs[0].amount, st.txs[0].vs, st.txs[0].name, st.txs[0].id], ["2026-12-01", -5750, "2026015", "Testovací Shop s.r.o.", "1111"]);
  assert.deepEqual([st.txs[1].amount, st.txs[1].vs], [10000, "2026101"]);
  assert.equal(parseMT940(mt).account, "CZ1206000000000123456789");
});

test("očekávané příjmy: párování s výpisem", () => {
  const txs = [
    { id: "1", date: "2026-12-10", amount: 10000, vs: "2026101" },
    { id: "2", date: "2026-12-11", amount: 5000, vs: "" },
    { id: "3", date: "2026-12-12", amount: 5000, vs: "999" },
    { id: "4", date: "2026-12-12", amount: 7000, vs: "" },
    { id: "5", date: "2026-12-13", amount: 7000, vs: "" },
    { id: "6", date: "2026-12-14", amount: -10000, vs: "2026101" },
  ];
  const exp = [
    { id: "a", kolik: 10000, vs: "2026101", splatnost: "2026-12-20", vystaveno: "2026-12-01" },
    { id: "b", kolik: 5000, vs: "2026102", splatnost: "2026-12-20" }, // VS nesedí u 3, u 2 VS chybí -> jediný kandidát 2
    { id: "c", kolik: 7000, splatnost: "2026-12-20" }, // dva kandidáti bez VS -> nepárovat
    { id: "d", kolik: 10000, vs: "2026101", splatnost: "2026-12-30", vystaveno: "2026-12-12" }, // platba z 10. už použitá
  ];
  const m = matchExpected(txs, exp);
  assert.deepEqual(m.map((x) => [x.exp.id, x.tx.id]), [["a", "1"], ["b", "2"]]);
});

test("výpis: CSV z Monety (vymyšlená data)", () => {
  const head = '"Číslo účtu";"IBAN";"Číslo protiúčtu";"Banka protiúčtu";"Název účtu příjemce";"Splatnost";"Odesláno";"Částka";"Měna";"Variabilní Symbol";"Specifický Symbol";"Konstantní Symbol";"Zpráva pro příjemce";"Poznámka pro mě";"Název kategorie";"Typ transakce";"Název trvalého příkazu";"Popis platby";"Popis platby 2";"Popis platby 3";"Bankovní reference";"Číslo karty";"Platební metoda"';
  const r1 = '"111111111";"CZ0000000000000111111111";"";"";"";"03.12.2026";"02.12.2026";"-120,50";"CZK";"";"";"";"";"";"Jídlo";"Použití platební karty";"";"TESTOVACI KAVARNA PRAHA";"";"";"REF1";"1234********5678";"Karta"';
  const r2 = '"111111111";"CZ0000000000000111111111";"222222";"0100";"Testovací Klient s.r.o.";"05.12.2026";"";"10000,00";"CZK";"2026101";"";"";"faktura 2026101";"";"";"Příchozí platba";"";"";"";"";"REF2";"";""';
  const st = parseStatement("﻿" + [head, r1, r2].join("\r\n") + "\r\n", "export.csv");
  assert.equal(st.txs.length, 2);
  assert.deepEqual([st.txs[0].date, st.txs[0].amount, st.txs[0].name], ["2026-12-02", -120.5, "TESTOVACI KAVARNA PRAHA"]);
  assert.deepEqual([st.txs[1].date, st.txs[1].amount, st.txs[1].name, st.txs[1].vs], ["2026-12-05", 10000, "Testovací Klient s.r.o.", "2026101"]);
});

test("platba označená „nezapisovat“ se spáruje s dokladem, když existuje", () => {
  const txs = [{ id: "t1", date: "2026-12-14", amount: -3239.97, vs: "2606006", name: "OKAMŽITÁ ÚHRADA" }, { id: "t2", date: "2026-12-14", amount: -50, name: "x" }];
  const doklady = [{ id: "d3", uhrada: "karta", kolik: 3239.97, kdy: "2026-12-15", co: "Tapety", num: 3 }];
  const resolved = { t1: { type: "ignore", label: "bez dokladu" }, t2: { type: "ignore", label: "nezapisovat" } };
  const r = reconcile(txs, { doklady, resolved });
  const m = r.matched.find((x) => x.tx.id === "t1");
  assert.equal(m.kind, "doklad");
  assert.equal(m.dateDiff, -1); // nabídne datum podle banky
  assert.equal(r.matched.find((x) => x.tx.id === "t2").kind, "ignore");
  assert.equal(r.missingInBank.length, 0);
  assert.equal(r.unmatchedTx.length, 0);
});

test("vyrovnání z účtu se spáruje s platbou ve výpisu", async () => {
  const { reconcile } = await import("../js/bank.js");
  const txs = [{ id: "t1", amount: -3000, date: "2026-12-20", name: "Martin" }];
  const r = reconcile(txs, { vyrovnani: [{ id: "v-1", who: "Martin", kolik: 3000, kdy: "2026-12-20", ucet: true }] });
  assert.equal(r.unmatchedTx.length, 0);
  assert.equal(r.missingInBank.length, 0);
  const r2 = reconcile(txs, { vyrovnani: [{ id: "v-1", who: "Martin", kolik: 3000, kdy: "2026-12-20", ucet: false }] });
  assert.equal(r2.unmatchedTx.length, 1);
});
