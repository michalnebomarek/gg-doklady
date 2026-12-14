# gg doklady – instrukce pro Claude Code

Statická PWA, která přenáší účetní doklady (fotky, PDF) z mobilu / Gmailu na Google Disk a zapisuje je do účetní tabulky v Google Sheets pro MMTV Cycling s.r.o. (grupeto guys). Uživatel appky je jen Michal.

## Bezpečnost – závazné, nepřekračovat
- Data smí proudit **jen mezi zařízením uživatele a jeho Google Diskem / Sheets**. Žádný backend, žádné externí API (ani AI/OCR, ani Claude API), žádná analytika, žádné CDN ani externí fonty za běhu. `index.html` má CSP `default-src 'self'`; Google domény se do ní přidají až s napojením na Google a nic jiného.
- **Claude nečte skutečná data** (doklady, tabulku, Disk). Jen vymyšlená testovací data.
- **Repozitář je veřejný.** Žádné Client ID, API klíče, tokeny ani ID složek v kódu. Michal je vyplní v appce (Nastavení), uloží se jen v jeho prohlížeči.
- Nic na Disku nemaž ani nepřepisuj. Appka jen přidává (soubory i řádky).
- Když něco z toho nejde dodržet, zastav se a zeptej se.

## Rozhodnutí (přebíjí docs/ZADANI.md)
- Název souboru: `RRRR-MM_NN.ext` (`2026-11_07.pdf`), další soubor ke stejnému dokladu `2026-11_07_finální faktura.pdf`. Číslování jedna řada za měsíc přes Kartu i Pokladnu.
- Měsíční listy: A fa, B Co, C Kolik, D EUR, E Kdo, F Kdy, G poznámka, **H Kategorie, I Akce**. Každý řádek má odkaz na soubor na Disku.
- Pokladna = někdo platil ze svého, appka se ptá kdo (seznam v Nastavení). Obrazovka **Vyrovnání** v menu + list Vyrovnání v tabulce.
- **Příjmy** se zadávají taky v appce.
- Účetní i společníci mají jednu společnou tabulku. Vše se aktualizuje automaticky, žádný export. Master sheet měnit jen po dohodě s Michalem.
- Gmail: rozšíření do Chromu (v MVP).
- Hosting: GitHub Pages z tohoto repozitáře.
- Písmo PP Mori (licence je), zatím zabalený Inter.

## Struktura
- `index.html`, `css/`, `js/` – appka bez build kroku (ES moduly).
- `js/logic.js` – čistá logika (číslování, názvy, návrhy kategorií, vyrovnání), testy v `tests/` (`npm test`).
- `js/store.js` – úložiště; teď `DemoStore` (localStorage, vymyšlená data). Google úložiště musí mít stejné rozhraní.
- `sw.js` – offline cache jen souborů appky. Při vydání zvedni verzi v `sw.js` i `js/version.js`.
- `docs/` – původní zadání (ZADANI.md, DESIGN.md, ui-reference.html) a plán (PLAN.md).

## Jak pracovat
- Česky, tykej. Michal není technik: návody krok po kroku, bez žargonu.
- Po každém kroku musí jít něco vyzkoušet na mobilu.
- Design: minimalisticky a klidně (Michalova zpětná vazba). Bílá / šedá / černá, značkové barvy jen jako malý akcent (tečka karta = růžová, pokladna = mint, žlutá = k řešení). Žádné pruhy, silné rámečky ani barevné plochy. Malá písmena v nadpisech a tlačítkách. Dlouhé popisy se musí vejít (zalomit / oříznout na 2 řádky). Viz poznámka nahoře v docs/DESIGN.md.
