# gg doklady

Appka grupeto guys na účetní doklady. Vyfotíš účtenku nebo nahraješ fakturu, appka jí dá číslo, uloží ji na Google Disk a zapíše do účetní tabulky.

**Otevřít appku:** https://michalnebomarek.github.io/gg-doklady/

Teď běží ve **zkušebním režimu** s vymyšlenými daty. Nic se nikam neposílá, všechno zůstává jen v telefonu. Napojení na Google Disk přijde v dalším kroku (viz [plán](docs/PLAN.md)).

## Jak si ji dát na plochu telefonu
- **iPhone (Safari):** otevři odkaz výše → tlačítko sdílet → „Přidat na plochu“.
- **Android (Chrome):** otevři odkaz výše → tři tečky vpravo nahoře → „Přidat na plochu“ / „Instalovat aplikaci“.

## Bezpečnost
- Žádný server ani databáze. Appka běží celá v telefonu a mluví jen s tvým Google Diskem.
- Žádné cizí služby, žádná umělá inteligence, nic se nenačítá z internetu (písma i ikony jsou přímo v appce).
- V kódu nejsou žádná hesla ani ID tvých složek. Ty vyplníš v appce v Nastavení a zůstanou jen v tvém prohlížeči.

## Pro vývoj
- Spustit lokálně: `python3 -m http.server 8080` a otevřít http://localhost:8080
- Testy: `npm test`
- Podklady a zadání: [docs/](docs/)

Písmo: Inter (SIL Open Font License), PP Mori po dodání souborů.

Přibalené knihovny (běží jen v telefonu): jsQR (Apache 2.0) na čtení QR kódů, PDF.js od Mozilly (Apache 2.0) na náhledy a QR v PDF. Licence jsou ve složce `vendor/`.
