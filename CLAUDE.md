# gg doklady – instrukce pro Claude Code

Statická PWA, která přenáší účetní doklady (fotky, PDF) z mobilu / Gmailu na Google Disk a zapisuje je do účetní tabulky v Google Sheets pro MMTV Cycling s.r.o. (grupeto guys). Uživatel appky je jen Michal.

## Bezpečnost – závazné, nepřekračovat
- Data smí proudit **jen mezi zařízením uživatele a jeho Google Diskem / Sheets**. Žádný backend, žádné externí API (ani AI/OCR, ani Claude API), žádná analytika, žádné CDN ani externí fonty za běhu. `index.html` má CSP, která kromě vlastních souborů povoluje jen domény Googlu (přihlášení, Picker, Drive, Sheets). Nic dalšího tam nepřidávej.
- **Claude nečte skutečná data** (doklady, tabulku, Disk). Jen vymyšlená testovací data.
- **Repozitář je veřejný.** Žádné Client ID, API klíče, tokeny ani ID složek v kódu. Michal je vyplní v appce (Nastavení), uloží se jen v jeho prohlížeči.
- Nic na Disku nemaž ani nepřepisuj. Appka jen přidává (soubory i řádky). Výjimky (odsouhlasené): prostý součet `Celkem` v měsíčním listu, datum platby po potvrzené opravě podle výpisu (Michal o to požádal), číslo dokladu se stane proklikem po dodatečném přidání souboru, v listu `Přehled` jen čísla u řádků, které najde podle popisu, a stav účtu v řádku „Aktuálně na účtu“ (vzhled listu je Michalův, appka ho nemění), a na Michalovu žádost (2026-12-15) **smazání dokladu nahraného appkou** po dvojím potvrzení: soubory do koše na Disku (obnovitelné), řádek z listu pryč, další doklady appky v měsíci se přečíslují. Řádky zapsané ručně appka nemaže. Na Michalovu žádost (2026-12-15) **faktury k zaplacení**: po zaplacení se soubor appky přesune ze složky `K zaplacení` do měsíce a přejmenuje, faktura dostane číslo podle data zaplacení a doklady appky s pozdějším datem se posunou o jedno (soubory i číslo v listu). Ručně zapsané řádky se nikdy nepřečíslují (faktura pak dostane další volné číslo). Na Michalovu žádost (2026-12-15) **úprava dokladu appky** (přepíše jeho řádek B–I, u změny karta ↔ pokladna přesune soubory) a **číslování podle data zaplacení**: po přidání, změně data nebo opravě podle výpisu appka doklady appky v měsíci přečísluje podle data (stejná sada čísel), přejmenuje soubory a přeskládá jejich řádky (obsah se přesouvá tak, jak je v tabulce). Když jsou v měsíci ručně číslované řádky, nepřečíslovává nic.
- Když něco z toho nejde dodržet, zastav se a zeptej se.

## Rozhodnutí (přebíjí docs/ZADANI.md)
- Název souboru: do listopadu 2026 `RRRR-MM_NN.ext` (`2026-11_07.pdf`), od prosince 2026 `RR-MM-DD_NN.ext` podle data zaplacení (`26-12-03_07.pdf`, příjmy `26-12-03_P01.pdf`), další soubor ke stejnému dokladu `…_07_finální faktura.pdf`. Číslování jedna řada za měsíc přes Kartu i Pokladnu. Listopad a starší se nemění.
- Datum ve sloupci F (a v listech K zaplacení / Očekávané příjmy) appka píše vždy jako skutečné datum (číslo dne), od prosince 2026 s formátem `yy-mm-dd`, nikdy jako text.
- Stav účtu na Přehledu: Michal ho zadá ručně (deník `zustatek`), appka od té chvíle odečítá nové firemní doklady mimo pokladnu a přičítá nové příjmy (podle času v id záznamu). Částku nedávat do kódu.
- Měsíční listy: A fa, B Co, C Kolik, D EUR, E Kdo, F Kdy, **G kategorie, H poznámka, I akce** (Michal 2026-12-15: kategorie do G). Každý řádek má odkaz na soubor na Disku.
- Pokladna = někdo platil ze svého, appka se ptá kdo (seznam v Nastavení). Obrazovka **Vyrovnání** v menu + list Vyrovnání v tabulce.
- **Vyrovnání firmy** (Michal 2026-12-16): na obrazovce Vyrovnání „firma se vyrovnala…“ (s kým, kolik, kdy, jak, z firemního účtu ano/ne), úprava a smazání klepnutím na řádek. Deník `vyrovnani` / `vyrovnaniSmazano`. Dlužíme = sloupec J listu Vyrovnání + neproplacená pokladna od 12/2026 − vyrovnáno (`debts` v logic.js). Z účtu = sníží stav účtu a páruje se s výpisem. Do Michalova listu Vyrovnání appka píše jen svůj blok vpravo (od sloupce N, v pěti úplně prázdných sloupcích, nadpis „Vyrovnání firmy (zapisuje appka gg doklady)“), který při každé změně přepíše; jeho buňky nemění.
- **Příjmy** se zadávají taky v appce.
- Účetní i společníci mají jednu společnou tabulku. Vše se aktualizuje automaticky, žádný export. Master sheet měnit jen po dohodě s Michalem.
- Gmail: rozšíření do Chromu (v MVP).
- Hosting: GitHub Pages z tohoto repozitáře.
- Písmo PP Mori (licence je), zatím zabalený Inter.

## Struktura
- `index.html`, `css/`, `js/` – appka bez build kroku (ES moduly).
- `js/logic.js` – čistá logika (číslování, názvy, návrhy kategorií, vyrovnání), testy v `tests/` (`npm test`).
- `js/store.js` – `DemoStore` (localStorage, vymyšlená data), jen pro vývoj s `?demo` v adrese. Bez napojení na Google appka ukazuje jen obrazovku připojení (i kód pro přenos nastavení z jiného zařízení), nikdy vymyšlená data. `js/store-google.js` – `GoogleStore` se stejným rozhraním.
- `js/google.js` – přihlášení (GIS token, scope jen `drive.file`), Picker, Drive a Sheets API. `js/sheet-logic.js` – měsíční list (testy).
- Google: deník appky je skrytý list `_appka` (jen se přidává, při startu se z něj složí stav). Listy appky: Kategorie, Akce, Příjmy, Zápůjčky, Pokladna, Přehled. Vzorce píšou oddělovač podle locale tabulky (cs = `;`).
- `js/bank.js` – výpis z banky (GPC, XML camt.053 a Fio, MT940, CSV s automatickým rozpoznáním sloupců, i Moneta) a párování. `js/qr.js` – QR Platba (jsQR, PDF.js ve `vendor/`). `js/photo.js` – ořez a PDF z fotek.
- `extension/` – rozšíření do Chromu pro Gmail: najde přílohy otevřeného e-mailu a předá vybranou appce (chrome.storage → content script v appce → postMessage). Samo nic neukládá na Disk ani do tabulky a nikam jinam nic neposílá.
- Faktury k zaplacení: deník `faktura`, list „K zaplacení“ (viditelný, appka ho umí složit znovu z deníku: `rebuildKZaplaceni`), složka `K zaplacení`. Logika čísla `numberByDate` v `js/logic.js`.
- Pořadí listů: Zápůjčky jako třetí list, ostatní listy appky na konci (Michal 2026-12-15). „Akce“ se v appce i v hlavičkách jmenuje **Aktivita** (v kódu pole `akce`).
- List Přehled je od 2026-12-16 **Michalův** (vzhled si upravil sám, B a C návrhy zamítl). Appka v něm nemění formáty, řádky ani popisy: `fillPrehled` jen přepíše čísla u řádků, které najde podle popisu v bloku roku („2026“) nebo měsíce („Prosinec 2026“), vzorce nechá; nový rok a nový měsíc (Michal 2026-12-16: „sama“) přidá `extendPrehled` nad nejnovější blok ve stylu jeho bloků (rok: kopie celého bloku bez „Aktuálně na účtu“, měsíc: každý řádek dostane formát odpovídajícího řádku nejnovějšího měsíce), jinak řádky nepřidává, a do řádku „Aktuálně na účtu“ píše stav účtu jako v appce (poprvé místo „[doplnit]“). Při startu ho `guardPrehled` zálohuje do skrytého listu `_přehled záloha`; když ho přegeneruje starší verze appky (poznámka „aktualizuje appka…“ a chybí „Aktuálně na účtu“), vrátí ho ze zálohy. `generatePrehled` (původní vzhled) jen když list Přehled v tabulce vůbec není.
- Očekávané příjmy (vydané faktury): deník `ocekavany`, žádný vlastní list (jsou v Přehledu), složka `Očekávané příjmy`. Potvrdí se ručně nebo z výpisu (`matchExpected` v `js/bank.js`: částka + VS), pak se z nich stane příjem měsíce zaplacení a soubor se přesune do jeho složky Příjmy.
- `sw.js` – offline cache jen souborů appky. Při vydání zvedni verzi v `sw.js` i `js/version.js`.
- `docs/` – původní zadání (ZADANI.md, DESIGN.md, ui-reference.html) a plán (PLAN.md).

## Jak pracovat
- Česky, tykej. Michal není technik: návody krok po kroku, bez žargonu.
- Po každém kroku musí jít něco vyzkoušet na mobilu.
- Design: minimalisticky a klidně (Michalova zpětná vazba). Bílá / šedá / černá, značkové barvy jen jako malý akcent (tečka karta = růžová, pokladna = mint, žlutá = k řešení). Žádné pruhy, silné rámečky ani barevné plochy. Malá písmena v nadpisech a tlačítkách. Dlouhé popisy se musí vejít (zalomit / oříznout na 2 řádky). Viz poznámka nahoře v docs/DESIGN.md.
