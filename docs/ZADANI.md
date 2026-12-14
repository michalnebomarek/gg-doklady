# gg doklady – podklady pro aplikaci na účetní doklady

> Tohle je shrnutí toho podstatného. Hlavní zadání nadiktuje Michal. Kde se jeho diktát liší od tohohle souboru, platí diktát.
> Body označené **[OVĚŘIT]** jsou předpoklady. Než podle nich začneš stavět, zeptej se na ně.

---

## 0. BEZPEČNOST A DATA – NEJVYŠŠÍ PRIORITA

Tohle pravidlo má přednost před vším ostatním v tomhle souboru i před pohodlím při vývoji.

1. **Data z aplikace jdou jen mezi zařízením uživatele a jeho Google Diskem / Google Sheets.** Nikam jinam: žádný vlastní server, žádná databáze třetí strany, žádné externí AI/OCR API (ani Claude API), žádná analytika, žádné sledování chyb (Sentry apod.), žádné CDN s daty, žádné e-maily ani webhooky.
2. **Claude (Claude Code) se přenosu dat neúčastní a data nijak nevyužívá.** Jen napíše aplikaci. Při vývoji:
   - nečte skutečné doklady, skutečnou tabulku ani obsah Disku a nepracuje s nimi,
   - pracuje jen s vymyšlenými testovacími daty a testovací složkou/tabulkou,
   - nevkládá přihlašovací údaje, tokeny ani ID skutečných složek do kódu. Ty si Michal nastaví sám v konfiguraci.
3. **Architektura bez prostředníka:** aplikace běží celá v prohlížeči nebo telefonu (statická PWA). Komunikuje přímo s Google API pomocí OAuth tokenu přihlášeného uživatele. Hosting jen servíruje kód aplikace a žádná data přes něj nejdou. Pokud by se někde backend ukázal jako nezbytný, Claude Code se **nejdřív zeptá** a vysvětlí proč.
4. **Čtení dokladů (OCR), pokud vůbec, jen přímo v zařízení** (např. Tesseract.js běžící lokálně v prohlížeči). Žádné posílání fotek ven. Ruční vyplnění musí vždy fungovat i bez OCR.
5. **Žádné externí zdroje za běhu:** písma, knihovny i ikony jsou zabalené přímo v aplikaci (self-hosted). Žádné Google Fonts, CDN skripty ani trackovací pixely.
6. **Oprávnění Google co nejužší.** Pozor: scope `drive.file` vidí jen soubory, které aplikace sama vytvořila nebo které uživatel vybral přes Google Picker. Na stávající složky a tabulku je tedy potřeba buď Picker (doporučeno), nebo širší scope. Claude Code navrhne řešení a zeptá se.
7. **Lokálně v zařízení jen to nejnutnější** (rozpracovaný doklad, než se nahraje). Po úspěšném nahrání se lokální kopie smaže. Odhlášení smaže všechno lokální.
8. **Nic na Disku se nemaže ani nepřepisuje.** Aplikace jen přidává nové soubory a řádky.
9. Tajné údaje (OAuth Client ID apod.) jen v konfiguraci, kterou vyplní Michal, nikdy v gitu.

## 1. Kdo a proč

- **Uživatel:** Michal Marek, grupeto guys (cyklistický pořad + merch e-shop).
- **Firma:** MMTV Cycling s.r.o., IČO 29505682, **neplátce DPH**.
- **Účel:** rychle vyfotit nebo nahrát doklad, přiřadit mu číslo, zapsat ho do účetní tabulky a uložit soubor do správné složky na Google Disku. Doklady pak přebírá účetní.
- **Vstupy dokladů:**
  - fotoaparát přímo v aplikaci (mobil),
  - soubor z telefonu / ze sdílení (PWA „share target“: v mailu nebo v souborech dám „sdílet → gg doklady“),
  - příloha z Gmailu: ideálně **Google Workspace add-on pro Gmail** (běží v Googlu, data neopouštějí Google), který přílohu uloží do správné složky a zapíše řádek. **[OVĚŘIT]** rozsah, může být až v další fázi.

## 2. Jak to funguje dnes (aplikace to má následovat)

### Tabulka „MMTV Cycling – Účetnictví“ (Google Sheets)
- **Master sheet** je přehled pro nás: souhrny po měsících, ručně dělené skupiny nákladů, příjmy, zisk. **Aplikace ho nemění.** Vzorce na měsíční listy se do něj doplňují ručně.
- **Vyrovnání** (kdo co platil ze svého). **Aplikace ho nemění.**
- **Měsíční listy** (`Září 26`, `Říjen 26`, `Listopad 26`…) jsou pro účetní a **sem aplikace zapisuje**. Aktuální podoba listu (vzor = `Listopad 26`):

| sloupec | hlavička | obsah |
|---|---|---|
| A | `fa` | **číslo dokladu** v rámci měsíce (1, 2, 3…), stejné číslo nese soubor na Disku |
| B | `Co` | krátký popis („Shoptet předplatné“, „Nákup rekvizit v Jysku“) |
| C | `Kolik` | částka v Kč (náklady jako kladná čísla) |
| D | `EUR` | částka v cizí měně, pokud byla, jinak `-` |
| E | `Kdo` | způsob úhrady: **`firemní karta`** nebo **`pokladna`** |
| F | `Kdy` | datum platby |
| G | (bez hlavičky) | volitelná poznámka |
| H | `Kategorie` | **nový sloupec**: kategorie nákladu (viz kap. 3a), plní aplikace automaticky. **[OVĚŘIT]**, jestli účetní nevadí sloupec navíc |

- Pod položkami je řádek **`Celkem`** se součtem sloupce C a vedle odkaz **`Účtenky` → `link`** na složku měsíce na Disku.
- Řádky se znaménkem `+` ve sloupci A (zápůjčky, záporná čísla) píše Michal ručně. Aplikace je nečísluje, nemění a do čísel dokladů nepočítá.

### Složky na Disku
```
<složka měsíce>/            ← odkaz je v měsíčním listu u „Účtenky“
├── Karta/                  ← doklady placené firemní kartou
│   ├── 1.pdf
│   ├── 2.pdf
│   └── 5_finální faktura.pdf
├── Pokladna/               ← doklady placené z pokladny
│   └── 9.pdf
├── MMTVCycling_listopad26.pdf   ← výpis z banky (nahrává Michal, aplikace nesahá)
└── MMTVCycling_listopad26.gpc
```
- **Název souboru = číslo dokladu z tabulky** (`7.pdf`, `7.jpg`). Volitelně krátký dovětek za podtržítkem (`5_finální faktura.pdf`).
- **Číslování je jedna řada za měsíc přes Kartu i Pokladnu.** Nový doklad dostane nejvyšší použité číslo v měsíci + 1.
- Jeden výdaj může mít víc souborů (např. proforma + finální faktura). Pak `5.pdf`, `5_finální faktura.pdf` apod.

## 3. Co má aplikace umět (MVP)

1. **Přidat doklad:** vyfotit (s ořezem a vyrovnáním) nebo vybrat či sdílet soubor (PDF, JPG, PNG, víc stránek).
2. **Vyplnit pár polí:** co, kolik (Kč), případně částka v EUR, datum, **karta / pokladna**, poznámka. **Kategorii navrhne aplikace sama** (kap. 3a), uživatel ji jen potvrdí nebo jedním klepnutím změní.
3. **Číslo dokladu** přidělí aplikace sama (další volné v měsíci podle data). Uživatel ho vidí před uložením a může ho změnit.
4. **Uložit:**
   - soubor do `<měsíc>/Karta/` nebo `<měsíc>/Pokladna/` pod názvem `<číslo>.<přípona>`,
   - řádek do měsíčního listu **nad řádek `Celkem`**, a to tak, aby ho součet zahrnul. Když je vzorec `Celkem` jiný než prostý souvislý `SUM` (jako je dnes v listopadu), aplikace ho nepřepisuje a upozorní.
5. **Nový měsíc:** když list nebo složka pro měsíc chybí, aplikace nabídne založit list podle vzoru posledního měsíce (hlavička, `Celkem`, odkaz na složku) a složku měsíce s podsložkami `Karta` a `Pokladna`. **[OVĚŘIT]** jak se jmenují měsíční složky a kde leží. Aplikace má pracovat s ID složek uloženými v nastavení, ne hádat podle názvů.
6. **Přehled:** seznam dokladů aktuálního měsíce (číslo, co, kolik, karta/pokladna), součet za kartu a za pokladnu, upozornění na díry v číslování a na řádky bez souboru.
7. **Kontrola duplicit:** stejná částka a datum vedou k upozornění, ne k blokaci.
8. **Offline fronta:** když není signál, doklad počká v zařízení a odešle se, jakmile to půjde (pak se z telefonu smaže).

### Později / k vyjasnění v Claude Code
- Gmail add-on pro přílohy z mailu.
- Lokální OCR jako předvyplnění částky a data.
- Víc uživatelů (doklady nahrává víc lidí z týmu). **[OVĚŘIT]**

## 3a. Kategorie – základní a automatické

Master sheet sčítá náklady do skupin (např. všechny „Vzorkování merche“ v měsíci do jedné částky, zvlášť „Google reklama“, „Vybavení studia“, „Admin“). Proto má každý doklad jednu **základní kategorii**. Nemá to být podrobné účetní třídění, jen tyhle skupiny.

**Výchozí seznam** (podle skupin, které dnes používá Master sheet. Michal ho může v tabulce kdykoliv upravit):

| kategorie | typicky |
|---|---|
| admin | předplatné (Capcut, Figma, Claude, Google One), poplatky, daně, úřady |
| e-shop | Shoptet a provoz e-shopu |
| marketing | Google reklama, placená propagace |
| cestovní náklady | nafta, benzín, známky, mýto, parkování, ubytování, jízdenky |
| vybavení studia a technika | technika, mikrofony, nábytek, rekvizity, rámování |
| produkce | střih, půjčení techniky, odvoz techniky, natáčení |
| grafika a identita | grafické služby (identita, logotypy) |
| merch – vzorkování | vzorky merche |
| merch – výroba | výroba merche (bidony, oblečení) |
| ostatní | co nesedí jinam |

**Jak se kategorie přiřazuje automaticky (bez AI, bez posílání dat ven):**
1. **Podle historie:** když už dřív existoval doklad se stejným nebo podobným popisem „Co“ (např. „Capcut předplatné“), použije se jeho kategorie.
2. **Podle klíčových slov:** každá kategorie má v nastavení seznam slov (`nafta, benzín, shell, orlen, parking…` → cestovní náklady). Shoda v popisu nebo názvu souboru kategorii navrhne.
3. **Jinak „ostatní“** a uživatel vybere.
4. **Učení z oprav:** když uživatel kategorii změní, aplikace si pravidlo uloží („tenhle popis → tahle kategorie“) a příště ho použije sama.

**Kde pravidla žijí:** v samostatném listu **`Kategorie`** ve stejné účetní tabulce (sloupce: kategorie · klíčová slova · naučené popisy). Zůstává to na Google Disku, Michal to vidí a může upravit, aplikace si to při startu načte. Nic se neukládá mimo Google a zařízení.

**Využití v Master sheetu:** díky sloupci H půjde v Master sheetu sčítat přes `SUMIF` podle kategorie místo ručního sčítání buněk. Aplikace Master sheet sama **neupravuje**. Převod vzorců je na Michalovi (případně ať Claude Code připraví návod nebo vzorce).

**[OVĚŘIT]** Mají se kromě kategorie rozlišovat i **akce / projekty** (Tour, Giro, Winter Season…), podle kterých Master sheet taky skládá souhrny? Pokud ano, jako druhé volitelné pole se stejnou logikou automatického návrhu.

## 4. Technika (návrh, Claude Code může upravit v mezích kap. 0)

- Statická **PWA** (instalace na plochu telefonu, fotoaparát, share target), primárně pro mobil.
- **Google Identity Services** (OAuth v prohlížeči), **Google Drive API v3**, **Google Sheets API v4** volané přímo z klienta.
- **Google Picker** pro jednorázový výběr účetní tabulky a kořenové složky (kvůli `drive.file`).
- Hosting jen statických souborů. **[OVĚŘIT]** kde (případně `doklady.grupetoguys.cz`).
- Rozhraní česky. Částky ve formátu `1 234,50 Kč`, data `14. 12. 2026`.
- Testy proti **testovací kopii** tabulky a testovací složce s vymyšlenými doklady.

## 5. Design

Viz `DESIGN.md`, `design-tokens.css`, `ui-reference.html` a `assets/`. Barvy grupeto guys (žlutá, růžová, mint, černá, bílá, šedé pozadí), písmo PP Mori (nebo zabalená náhrada), malá písmena v nadpisech a tlačítkách.

## 6. Otevřené otázky

1. Jak se jmenují a kde leží měsíční složky? Je vše na jednom Google účtu?
2. Kdo všechno bude doklady nahrávat (jen Michal / i další)?
3. U „pokladna“ psát jen „pokladna“, nebo i kdo platil (kvůli listu Vyrovnání)?
3a. Sedí výchozí seznam kategorií? Chcete i pole pro akci/projekt? Vadí účetní nový sloupec H?
4. Gmail add-on hned, nebo až v další fázi?
5. Hosting / doména.
6. Webová licence PP Mori (soubory písma se pak zabalí do aplikace).
