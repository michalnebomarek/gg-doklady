> **Aktualizace 14. 12. 2026 (Michal):** appka má být **minimalistická a klidná**. Základ je bílá, světle šedá a černá, písmo v běžné a polotučné váze. Žlutá, růžová a mint jen jako malý akcent (tečka u karty/pokladny, potvrzení, štítek „navrženo“). Žádné pruhy, žádné silné rámečky, žádné barevné plochy. Kde se text níže s tímhle liší, platí tahle poznámka. Tokeny appky jsou v `css/tokens.css`; `ui-reference.html` je původní, už neplatný návrh.

# Design – grupeto guys

Zdroj pravdy: `brand/GG_manual_grafickych_standardu_1.1.pdf` (manuál grafických standardů 1.1, 6/2026, autor Šimon Marek). Tady je výtah pro aplikaci a k tomu pravidla pro UI, která z manuálu vycházejí.

## Barvy (digitál)

| název | HEX | RGB | použití v aplikaci |
|---|---|---|---|
| GG Yellow | `#FFFF00` | 255 255 0 | hlavní akce (tlačítko „vyfotit doklad“), zvýraznění |
| GG Pink | `#FF28C3` | 255 40 195 | štítek „karta“, upozornění, chyby, duplicity |
| GG Mint | `#55FFC8` | 85 255 200 | štítek „pokladna“, úspěch, „uloženo“ |
| Solid Black | `#000000` | 0 0 0 | text, rámečky, tmavé plochy |
| White | `#FFFFFF` | 255 255 255 | karty, pole formulářů |
| pozadí | `#EBEBEB` | 235 235 235 | pozadí stránek (stejná šedá jako v manuálu) |

> Pozor: v manuálu je u GG Pink uvedeno RGB „255 40 55“, což je překlep. Správně je **255 40 195**, odpovídá to HEX `ff28c3`.

**Pravidla:**
- Neonové barvy jsou plochy a akcenty, **nikdy barva textu na světlém pozadí**. Žlutý ani mintový text na bílé není čitelný. Text na žluté, růžové i mintové je vždy **černý**.
- Na černém pozadí smí být text a logo bílé, žluté, růžové nebo mintové (manuál str. 7).
- Povolené kombinace logo/podklad (manuál str. 8): růžová na žluté, mint na růžové, žlutá na růžové, růžová na mint. Jiné kombinace nevymýšlet.
- Žádné přechody, stíny ani rozmazání. Styl je plochý, kontrastní, s ostrými plochami barev.

## Písmo

- **PP Mori** (Pangram Pangram), řezy **Black** (nadpisy, velká čísla, částky) a **Semibold** (všechno ostatní). Manuál ho předepisuje pro všechny texty, nadpisy i odstavce.
- Licence: pangrampangram.com. Pro web je potřeba **webová licence**. Soubory písma do balíčku nepatří. Až je Michal dodá, dej je do `assets/fonts/`.
- Do té doby záložní písmo: **Inter** (open-source, váhy 900 a 600), **zabalené přímo v aplikaci**, ne načítané z Google Fonts. Kvůli pravidlu „žádné externí zdroje“. Fallback stack: `"PP Mori", "Inter", system-ui, sans-serif`.

## Logo

- `assets/logo/GG_wordmark_*.png` je celý nápis „grupeto guys“ (vytažený z manuálu, průhledné pozadí, 5821 × 828 px), ve variantách černá, bílá, žlutá, růžová, mint.
- `assets/logo/GG_logo_transparent_*.png` (čtverec s okrajem) a `GG_symbol_trim_*.png` (oříznutý těsně) jsou symbol „gg“ (2160 × 2160, průhledný), vhodný na ikonu aplikace, favicon a do hlavičky na mobilu.
- `assets/avatar/GG_avatar_V1.png`, `V3.png` jsou čtvercové avatary (symbol na barevném podkladu), vhodné jako **ikona PWA / ikona na ploše**.
- `assets/pruhy/GG_pruh_V1–V6.png` jsou nekonečné pruhy s opakovaným nápisem (4222 × 234). Hodí se jako dekorativní pruh v hlavičce, na prázdném stavu nebo na obrazovce „hotovo“. Na jedné obrazovce max. jeden.
- **Ochranná zóna** kolem loga je jednotka *a* = výška písmene „o“ v logu. Do ní nesmí zasahovat text ani jiné prvky.
- Logo se nedeformuje, nepřebarvuje mimo paletu, neotáčí a nedávají se na něj efekty.

## Pravidla pro UI

- **Malá písmena** v nadpisech, menu, štítcích a tlačítkách (cokoliv do jedné věty), např. „vyfotit doklad“, „kniha dokladů“, „uložit“. V delších textech (nápověda, popisy) se píše normálně.
- **Tón textů:** neformální, lehce humorný, tykání nebo „my“. Ale u čísel a stavů vždy přesně a jasně. Příklad prázdného stavu: „zatím tu nic není. vyfoť první účtenku a ať to máme z krku.“
- **Automaticky navržená kategorie** je u pole označená („navrženo“), aby bylo jasné, že ji vybrala appka a stačí ji zkontrolovat.
- **Čísla dokladů** jsou v rozhraní vidět všude (seznam, kontrola), protože podle nich se páruje tabulka se soubory.
- **Mobil first:** hlavní tlačítko „vyfotit doklad“ je velké, žluté, dole a dosažitelné palcem.
- **Rohy:** buď ostré, nebo jednotné malé zaoblení (`--gg-radius: 6px`), nemíchat.
- **Rámečky:** 2px černé (`--gg-border`). Hodí se k ostrému, plakátovému stylu manuálu.
- **Částky** v PP Mori Black, zarovnané vpravo, tabulkové číslice (`font-variant-numeric: tabular-nums`).
- **Barevné kódování:** karta = růžový štítek, pokladna = mint štítek, chybí soubor / k řešení = žlutý štítek. Barva nikdy není jediný nositel informace, vždy je u ní i text.
- **Přístupnost:** kontrast textu min. 4,5 : 1, ovládací prvky min. 44 × 44 px.

Tokeny jsou v `design-tokens.css`, ukázková obrazovka v `ui-reference.html`. Je to orientační vzor stylu, ne finální návrh.
