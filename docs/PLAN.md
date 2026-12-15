# Plán stavby gg doklady

Každý krok končí verzí, kterou jde vyzkoušet v mobilu na https://michalnebomarek.github.io/gg-doklady/.

## Krok 1 – appka se zkušebními daty ✅
- Přehled měsíce: doklady, součty karta / pokladna, díry v číslování, chybějící soubory, součty podle kategorií.
- Nový doklad: vyfotit nebo nahrát soubor, vyplnit co / kolik / EUR / kdy, karta nebo pokladna (a kdo platil), číslo dokladu přidělené automaticky, kategorie a akce navržené automaticky, upozornění na duplicitu.
- Název souboru `RRRR-MM_NN.ext`, další soubory k dokladu s dovětkem.
- Příjmy, Vyrovnání, Nastavení (kdo může platit z pokladny, akce, kategorie).
- Funguje offline, jde přidat na plochu telefonu. Vše jen v telefonu, nic se nikam neposílá.

## Krok 1b – kontrola a evidence ✅
- Kontrola měsíce s výpisem z banky (GPC): párování plateb s doklady, příjmy a zápůjčkami, oprava data podle banky, platby bez dokladu (přidat doklad, výběr hotovosti, poplatek banky), doklady, které ve výpisu nejsou.
- Výběr hotovosti z karty (řádek bez souboru).
- Zápůjčky od společníků: smlouva, vrácení, kolik zbývá.
- Vyrovnání: označit jako proplacené.
- Uzávěrka měsíce: „připraveno pro účetní“.
- Načtení QR Platby z fotky i PDF (částka, VS).
- Ořez a srovnání fotky (4 rohy), zvýraznění, víc fotek do jednoho PDF.

## Krok 2 – napojení na Google (hotovo v appce, čeká na Michalův Google Cloud projekt)
- Návod pro Michala: Google Cloud projekt, zapnout Drive, Sheets a Picker API, OAuth klient, testovací uživatel. Údaje Michal vloží v appce do Nastavení (ne do kódu).
- Přihlášení Googlem přímo v prohlížeči, oprávnění jen k souborům, které appka vytvoří nebo které Michal sám vybere (`drive.file` + Google Picker).
- Michal jednou vybere tabulku a složku Účetnictví. Appka si měsíční složku (s Karta a Pokladna) a měsíční list založí sama, když chybí.
- Uložení dokladu: soubor do `<měsíc>/Karta|Pokladna`, řádek nad `Celkem` (A–I + odkaz na soubor). Nic se nemaže ani nepřepisuje.
- Kategorie a akce v listu `Kategorie`, příjmy v listu `Příjmy`, Vyrovnání a souhrnný list `Přehled` (měsíc × kategorie / akce, příjmy) přepočítávané vzorci, takže společníci i účetní vidí vždy aktuální stav.
- Vše nejdřív na testovací kopii tabulky s vymyšlenými daty.

## Krok 2b – přechod na ostrou tabulku (další krok)
- Appka v přehledu ukazuje „kontrola proti master sheetu“. Až všechny měsíce sedí, přepneme na ostrou tabulku.
- Předtím Michal v Disku udělá kopii ostré tabulky jako zálohu (Soubor → Vytvořit kopii).
- V appce: Nastavení → jiná tabulka / jiná složka → vybrat ostrou tabulku a složku Účetnictví.
- Testovací doklady z prosince se do ostré tabulky nepřenášejí.

## Krok 3 – pohodlí v telefonu
- Offline fronta: bez signálu doklad počká v telefonu a odešle se sám.
- Sdílení do appky (v mailu nebo souborech „sdílet → gg doklady“).


## Krok 4 – rozšíření do Chromu pro Gmail (v0.8.0)
- V Gmailu otevřeš e-mail s fakturou, klikneš na rozšíření, vybereš přílohu → otevře se appka s vyplněným dokladem (QR, splatnost). Ukládá appka, stejnou cestou jako z mobilu. Rozšíření je ve složce `extension/`, instalace: chrome://extensions → režim pro vývojáře → načíst rozbalené.
- Faktury **k zaplacení**: uloží se hned se splatností (soubor do `Účetnictví/K zaplacení`, řádek do listu „K zaplacení“), appka ukazuje „zaplatit za X dní“. Po „zaplaceno“ dostane číslo podle data zaplacení (doklady appky s pozdějším datem se posunou o jedno), soubor se přesune do měsíce Karta/Pokladna a přejmenuje, řádek jde do měsíčního listu. Do měsíce patří podle data zaplacení (i přes přelom měsíce).

## Otevřené otázky
- Vyrovnání: stačí „kolik kdo zaplatil ze svého“ za měsíc, nebo chcete i označit, že je měsíc vyrovnaný?
- Master sheet: převést ruční součty na automatické podle kategorií a akcí? (až po dohodě)
