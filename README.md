# Select Reader

## Inštalácia

**Požiadavky:** Windows x64 a Microsoft Edge.

Z [najnovšieho vydania](https://github.com/DITEC-dobnak/SelectReader/releases/latest) si stiahni jeden z balíkov:

- **Inštalátor:** spusti `SelectReader-Setup-…-win-x64.exe` a postupuj podľa pokynov. Po inštalácii otvor **Select Reader** z ponuky Štart.
- **Prenosná verzia:** rozbaľ celý ZIP do priečinka, do ktorého máš právo zapisovať, a spusti `SelectReader.exe`.

## Prerušené sťahovanie

Pri dočasnej chybe Reader automaticky zopakuje sťahovanie chýbajúcich diagramov a odkazov najviac trikrát. Pri zamietnutí prístupu nečaká na ďalší pokus. Podrobnosti zobrazíš podržaním kurzora nad počtom uložených položiek. Po odstránení príčiny otvor rozpracovanú kópiu v **Local copies**. Už uložené položky zostanú zachované. Ak chýbajú typy v katalógu, klikni na **Load missing types**.

## Vyhľadávanie v diagramoch

Pravý panel s detailmi má vlastné miesto vedľa diagramu. Pri zmene šírky alebo zbalení panela sa šírka plátna automaticky prispôsobí.

V sekvenčných diagramoch sa okrem krokov zobrazujú aj samostatné poznámky (Notes). Ich text nájdeš aj cez **Inside diagrams**.
Šírku popisov krokov zmeníš potiahnutím prvej zvislej čiary medzi krokmi a operáciami. Po pustení myši sa text zalomí podľa novej šírky. Šírka sa zachová pri prepínaní kariet, kým kartu nezavrieš.

V aktívnom paneli prejdi na ďalšiu kartu diagramu pomocou **Ctrl + Tab**, na predchádzajúcu pomocou **Ctrl + Shift + Tab**.

Dvojklikom označíš slovo, trojklikom celý text kroku. Po trojkliku **Ctrl + C** skopíruje text bez čísla kroku a bez zalomení pridaných pri zobrazení.

Kliknutím na krok zobrazíš jemnú prerušovanú čiaru ku každej jeho správe alebo odkazu vpravo. Kliknutím na správu či odkaz zobrazíš iba jeho spojenie s krokom. Kliknutie na pozadie alebo Escape spojenie skryje.
Riadky „inak“, koniec podmienky a koniec sekcie nemajú vlastné číslo. Kroky vo vetve „inak“ pokračujú v číslovaní predchádzajúcej vetvy.

V záložke **Diagrams** zadaj text do vyhľadávača vľavo hore. **Diagram names** sú zhody v názvoch, **Inside diagrams** sú zhody v texte uložených diagramov. Počet pri nadpise označuje diagramy. Kliknutím na ukážku otvoríš diagram s vyhľadaným textom; šípkami prejdeš na ďalšie výskyty. Hľadanie rešpektuje vybraný typ diagramu aj po vymazaní dotazu. Ak chceš hľadať vo všetkých typoch, vyber **All**.

## Porovnanie zmien toho istého modelu

Každé nové stiahnutie vytvorí samostatnú lokálnu kópiu s názvom `repozitár / model _YYMMDD` podľa miestneho dátumu, napríklad `Analýzy / Platby _261203`. V **Open model → Local copies** klikni na pero vedľa **×**, ak chceš názov zmeniť. Názov na serveri sa nezmení. Pred porovnaním počkaj, kým sa stiahnu všetky diagramy oboch kópií.

Keď v ten istý deň otvoríš model znova zo servera, druhá kópia dostane príponu `_v2`, tretia `_v3` atď. Prvá kópia v ďalší deň má opäť iba dátum. Otvorenie už uloženej lokálnej kópie novú verziu nevytvorí. V **Compare** môžeš vybrať ktorékoľvek dve úplne stiahnuté kópie.

Po kliknutí na **Open model** sa počas načítavania lokálnych kópií zobrazí koliesko. Okno výberu sa otvorí až s pripraveným zoznamom. Koliesko sa zobrazí aj pri otváraní modelu alebo ukladaní nového názvu.

Rozbaľovacie zoznamy repozitárov a modelov sa prispôsobia voľnému miestu v okne; ak sa zoznam nezmestí pod pole, môže sa otvoriť nad ním.

Červené **×** v zozname nedávno otvorených modelov odstráni iba položku zo zoznamu. V **Local copies** slúži na odstránenie lokálnej kópie.

V zozname **Local copies** spoznáš neúplnú kópiu podľa poznámky na samostatnom riadku pod dátumom a časom. Otvorením kópie spustíš sťahovanie chýbajúcich diagramov.

V oboch výberoch **Compare** aj v ich rozbalených zoznamoch je na prvom riadku tučný názov kópie a na druhom server, dátum a čas uloženia. Dialógové okná môžeš zavrieť kliknutím mimo nich. Zatvorenie indikátora priebehu nezruší už spustenú operáciu.

Po načítaní katalógu môžeš pracovať ďalej. Reader na pozadí uloží najprv diagramy a potom referencie pre **Referenced by** v sekvenčných diagramoch. Oznam zostane zobrazený počas oboch krokov. Ak otvoríš existujúcu lokálnu kópiu, Reader v nej doplní len to, čo chýba. Ostatné chýbajúce detaily stiahne zo servera pri otvorení a uloží ich do tej istej kópie. Už uložené detaily neprepisuje.
