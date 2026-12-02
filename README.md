# Select Reader

Select Reader umožňuje na Windows prezerať diagramy, slovník a prepojenia modelu Select Architect a exportovať ich do Markdownu. Model na serveri nemení a nevyžaduje inštaláciu Select Architect ani COM.

Používateľské rozhranie, nápovedy a hlásenia aplikácie sú v angličtine. Názvy modelov, diagramov, prvkov a ich obsah zostávajú v pôvodnom jazyku zo Select Architectu.

Dátumy v aplikácii majú formát `d.m.yyyy` bez úvodných núl, časy sú 24-hodinové bez AM/PM.

V detaile samotného diagramu riadok **Last changed** zobrazuje čas a autora poslednej zmeny vybranej verzie v SA. Nie je to čas uloženia lokálnej kópie. Pri staršej kópii použi **Refresh** s pripojením na server; načítané údaje potom zostanú dostupné aj offline.

## Changelog

Verzia vedľa názvu aplikácie je odkaz na modal **Changelog** s históriou zmien. Zdrojom je verzovaný súbor [CHANGELOG.md](CHANGELOG.md), ktorý sa zobrazuje aj na GitHube a je pribalený do prenosnej aplikácie, takže modal funguje offline. Najnovšie zmeny patria hore pod **Unreleased**; pri vydaní túto sekciu premenuj na `vX.Y.Z - d.m.yyyy` a staršie sekcie ponechaj pod ňou.

## Začni tu

1. Na Windows x64 spusti `SelectReader-Setup-X.Y.Z-win-x64.exe`, alebo rozbaľ celý prenosný `SelectReader-win-x64.zip` do zapisovateľného priečinka a spusti `SelectReader.exe`. Reader sa otvorí v maximalizovanom okne. Potrebuješ Microsoft Edge; Node.js je pribalený.
2. Klikni na **Vybrať model**, zadaj server, vyber repozitár a model a klikni na **Otvoriť model**. Do výberu repozitára aj modelu môžeš písať a filtrovať zoznam podľa časti názvu bez rozlišovania veľkosti písmen. Položku potvrď kliknutím alebo šípkami a Enterom. Tvoj účet Windows musí mať prístup k zdieľaniu `\\server\enabler`. Diagnostika je v dialógu úplne skrytá.
3. V katalógu prepni medzi **Diagramy**, **Slovník** a stromom **Relationships**. Stlač `Ctrl+K` a vyhľadaj položku podľa názvu. V názvoch diagramov môžeš vynechať medzery aj diakritiku: `exportrozhodnuti` nájde aj **Export rozhodnutí**. Kliknutím na prvok diagramu otvoríš jeho detail a prepojenia. V strome Relationships kliknutím na názov rozbalíš konár; položky diagramov sa namiesto toho otvoria v detaile. Šípkou môžeš rozbaliť alebo zbaliť ostatné konáre. Na porovnanie diagramov použi ikonový prepínač **Rozloženie diagramov** v hornej lište: jedno okno, dve vedľa seba alebo štyri okná.
4. Balený Reader nezobrazuje ikonu pri hodinách. Ukončíš ho zavretím posledného okna. Ak prebieha export, zavretie treba potvrdiť.

### Inštalácia a aktualizácia

Inštalátor nevyžaduje administrátorské práva. Predvolene nainštaluje aplikáciu do `%LOCALAPPDATA%\Programs\Select Reader`; môžeš vybrať iný priečinok. Vytvorí odkaz v ponuke Štart a voliteľne aj na ploche.

Pred aktualizáciou dokonči export. Inštalátor najprv požiada bežiaci Reader o riadne ukončenie. Ak to nestačí, pred prepísaním súborov vynúti ukončenie spúšťača aj jeho `runtime\node.exe`, a to aj vtedy, keď už okno ani spúšťač nebeží. Nedokončený export sa tým môže prerušiť. Ukončuje iba procesy z aktualizovaného priečinka v aktuálnej relácii Windows, nie ostatné procesy Node.js. Kliknutie na **Download new version** v upozornení začne sťahovať setup EXE a zároveň otvorí stránku konkrétneho vydania na GitHube. Aplikácia nič sama neinštaluje.

Nainštalovaná verzia ukladá lokálne modely do `%LOCALAPPDATA%\SelectReader\Data\.cache`, logy do `Data\logs` a predvolené exporty do `Data\exports`. Aktualizácia ani odinštalovanie tieto dáta nemažú. Nastavenia rozhrania zostávajú v existujúcom profile Edge `%LOCALAPPDATA%\SelectReader\Edge`.

Prenosný ZIP naďalej ukladá `.cache`, `logs` a `exports` vedľa aplikácie. Inštalátor ho automaticky nevyhľadáva ani neaktualizuje. Pri prechode z ZIP-u môžeš po ukončení Readeru skopírovať tieto tri priečinky do `%LOCALAPPDATA%\SelectReader\Data`. Značku `SelectReader.install.ini` v inštalačnom priečinku nemaž: odlišuje nainštalovanú verziu od prenosnej.

Aplikáciu odinštaluješ cez **Nastavenia Windows → Aplikácie → Select Reader**. Používateľské dáta sa ponechajú pre prípad opätovnej inštalácie.

V katalógu **Diagramy** zobrazí posledný filter **Všetky** diagramy všetkých typov v jednom zozname. Zapnutím hviezdičky obmedzíš zoznam na obľúbené diagramy.

Po dokončení online katalógu aj pri otvorení lokálnej kópie Reader doťahuje zo servera najviac 20 chýbajúcich diagramov naraz, rovnako ako pri exporte. Pri lokálnej kópii používa uložený katalóg a už uložené diagramy nesťahuje znova. Aj bez siete môžeš hneď pracovať s tým, čo máš uložené. Pri modeli vidíš počet uložených diagramov; pri chybách prejdi kurzorom na počítadlo a zobrazia sa ich názvy. Prepnutie modelu alebo ukončenie Readeru sťahovanie zastaví.

Každý podporovaný typ diagramu má vlastnú farebnú ikonu v zozname, vo filtri typov aj v hlavičke diagramu, s farbami prispôsobenými svetlému a tmavému režimu.

Use case diagramy zachovávajú polohy a ohyby zo Select Architectu. Väzby include a extend sú čiarkované šípky ukončené na obvode prvkov, nie v ich strede. Nad diagramami sa nezobrazuje informačný počet symbolov ani všeobecná nápoveda; upozornenia na nevykreslený obsah zostávajú viditeľné.

BPMN diagramy zachovávajú vnorenie poolov a lane oblastí aj lokálne polohy ich prvkov. Úlohy sa zobrazujú ako zaoblené boxy, udalosti ako kruhy, brány ako kosoštvorce a dátové artefakty ako dokumenty. Sekvenčné toky majú plné šípky, správy čiarkované spojnice a asociácie bodkované spojnice; uložené ohyby a viditeľnosť názvov sa rešpektujú. Popisy tokov sa zalamujú a hľadajú voľné miesto mimo prvkov a ostatných popisov.

Poznámky v BPMN sú pripojené čiarkovanými čiarami bez šípok podľa uložených väzieb. Jedna poznámka môže byť pripojená k viacerým prvkom; každá väzba sa zobrazuje samostatne a končí na okrajoch prvku a poznámky.

V General Graphics sa formuláre zobrazujú s hlavičkou a ovládacie prvky na uložených polohách v ich obsahu. Reader používa text prvku namiesto jeho interného názvu a rešpektuje vlastné farby, farebné prechody a tiene zo SA. Predvolené farby sa prispôsobujú svetlému a tmavému režimu.

Stavové diagramy zobrazujú názvy slovníkových stavov a podčiarknutý názov vlastníka diagramu. Jednoduché stavy zostávajú na polohách zo SA a ich zaoblené boxy sa prispôsobujú názvom. Prechody majú otvorené šípky na okrajoch stavov a zachovávajú uložené ohyby. Pri opačných priamych prechodoch Reader oddelí prípojné body; automatické názvy typu `Transition123` sa nezobrazujú.

Počiatočné stavy sú malé plné body s názvom pod nimi. Koncové stavy sú kompaktné dvojité kruhy s názvom pod značkou; prechody končia na ich kruhovom obvode. Rámčeky zostávajú priehľadné za obsahom. Poznámky majú zalomený celý text a prehnutý roh; čiarkované väzby môžu viesť aj priamo na trasu prechodu. Popisy prechodov zahŕňajú text zo zapnutých Event Action Blockov. Staršie uložené diagramy si Reader pri online otvorení doplní automaticky; bez siete zostávajú dostupné uložené údaje.

**Fit diagram** zohľadňuje aj panel detailu vpravo alebo dole, aby nezakrýval okraj diagramu.

Popisy stavových prechodov používajú segment a pomernú polohu uloženú v SA, nie vzdialenosť po celej trase. Posuny textu sa počítajú v smere príslušného segmentu aj pri čiarach s viacerými ohybmi.

Súbežné stavy zachovávajú hlavičku, poradie vnútorných oblastí a ich čiarkované oddelenie. Vnorené stavy používajú lokálne polohy vo svojej oblasti; prechody cez synchronizačné čiary rešpektujú uložený smer vetvenia a spájania.

Table Relationships diagramy zobrazujú tabuľky na polohách zo SA ako modré zaoblené boxy s názvom databázy a tabuľky. Rešpektujú skrytie stĺpcov, zobrazenie dátových typov a značiek `pk`/`fk`; primárne kľúče sú podčiarknuté. Väzby zachovávajú uložené ohyby, názvy a násobnosti vrátane voliteľnosti a „vranej nohy“ na okrajoch tabuliek. Staršie online kópie sa doplnia automaticky; pri staršej offline kópii použi obnovenie diagramu s dostupným modelom.

Bez uložených ohybov sa šikmo umiestnené tabuľky prepájajú priamo na privrátených okrajoch, nie vymyslenou pravouhlou trasou cez susednú tabuľku.

Uložené posuny popisov väzieb sa počítajú vzhľadom na smer čiary. Pri zvislej väzbe sa tak bočný posun textu nezamení za posun nadol do tabuľky.

Databázové pohľady (`View`), napríklad tri pohľady RIS2 v CC RFO, majú zelené zaoblené boxy s prerušovaným rámčekom. Zobrazujú vlastné stĺpce v uloženom poradí vrátane úvodzoviek a aliasov, nie stĺpce rovnomennej tabuľky. Kliknutím na stĺpec otvoríš jeho detail. Staršie online kópie doplnia chýbajúce pohľady automaticky; offline kópia bez ich obsahu zobrazí upozornenie na obnovenie diagramu.

Prepínač **Dark mode** zapína alebo vypína tmavý režim a zapamätá si voľbu. Ovládanie v hlavičke diagramu sa zalamuje až pri nedostatku miesta; tlačidlá vyhľadávania, priblíženia a nápovedy zostávajú v jednej skupine.

**Check for updates** vedľa verzie spustí novú kontrolu aktualizácie aj pred uplynutím automatického hodinového intervalu. Nová verzia sa zobrazí v bežnej oznamovacej lište. Ak používaš najnovšiu verziu, odkaz na 15 sekúnd nahradí potvrdenie so zelenou fajkou; pri chybe sa zobrazí chybové hlásenie a kontrolu môžeš zopakovať.

Filter diagramov hľadá iba v názvoch diagramov, nie v názve modelu, ceste ani v načítaných vlastnostiach. Vyhľadávanie v slovníku a Relationships naďalej zahŕňa aj cesty a načítané texty.

Pri prepnutí medzi Diagrams, Dictionary a Relationships sa vyhľadávací text vymaže a načíta sa obsah zvolenej záložky. Krížik na vymazanie textu je v oboch vyhľadávaniach stále viditeľný a má zväčšenú klikaciu plochu.

Ľavý panel zbalíš tlačidlom vedľa vyhľadávania. Rozbalíš ho kliknutím kdekoľvek na zbalený pás alebo po jeho označení klávesom Tab stlačením Enteru či medzerníka.

V dialógu výberu modelu sa lokálne kópie aj naposledy otvorené modely zobrazujú ako **repozitár / model**. Pod názvom je server a pri lokálnej kópii aj dátum a čas aktualizácie bez sekúnd. Krížikom na pravom okraji odstrániš nedávnu položku iba zo zoznamu; pri lokálnych kópiách sa po potvrdení zmaže uložená kópia, nie model na serveri.

V zozname **Lokálne kópie** sa model zobrazí hneď, ako má úplný katalóg. Diagramy ešte nemusia byť stiahnuté; po otvorení kópie Reader doťahuje tie, ktoré chýbajú.

Zoznam repozitárov a modelov môže presahovať okraj dialógu **Open model**. Ak pod poľom nie je dosť miesta v okne aplikácie, otvorí sa nad ním.

Keď je katalóg úplný a všetky diagramy sú uložené, namiesto počítadla a samostatného **Complete catalog** sa zobrazí iba **Complete catalog and diagrams**.
Tlačidlo **↻** na konci stavového riadka načíta zo servera celý katalóg otvoreného modelu, aj keď si ho otvoril z lokálnej kópie. Už uložené diagramy netreba sťahovať znova.

Ak sa diagram nepodarí stiahnuť alebo uložiť, Reader dokončí ostatné a neúspešné skúša až do úspechu, kým je model otvorený. Odstup medzi pokusmi rastie od 5 sekúnd po minútu. Pod **Retrying** uvidíš po prejdení kurzorom názov diagramu, pokus a poslednú príčinu. V `logs\reader.log` má každý neúspešný pokus technický kód, číslo pokusu a dostupné diagnostické údaje bez názvu modelu či diagramu.

Pri prednačítaní prečíta Reader cez jedno spojenie až osem diagramov. Po dokončení katalógu ukladá ich detaily samostatne bez prepisovania katalógu. Staršie lokálne kópie zostávajú čitateľné. Pri zálohovaní alebo prenose skopíruj celý priečinok `.cache` vrátane podpriečinkov `.parts`.

**Compare** porovná dva rôzne lokálne modely bez pripojenia k serveru. Tu musia mať obe kópie úplný katalóg aj všetky diagramy. Vľavo vyber diagram s rozdielom; červené riadky ukazujú hodnoty A, zelené hodnoty B. Polohy a ohyby čiar sa neporovnávajú, zmeny prepojení áno. Krížik vo výsledku vráti výber s pôvodnou dvojicou. Otvorený model a karty sa nemenia.
Zoznam rozdielov má rovnaké ikony a filtre typov ako katalóg. Typ môžeš kombinovať s hľadaním podľa názvu aj bez diakritiky a medzier; počty pri typoch zahŕňajú iba diagramy s rozdielom.
V katalógu, v texte otvoreného diagramu aj v zozname rozdielov nájde `poradieprihlasok` text **Poradie prihlášok** aj **PoradiePrihlášok**. Tlačidlom **×** v poli vymažeš hľadanie bez zmeny filtra typov.
Na pravom okraji riadka označuje oranžová bodka zmenený diagram, červená odstránený a zelená pridaný. Po prejdení kurzorom na bodku sa zobrazí aj slovný stav.
Po výbere diagramu sa zobrazia obe lokálne verzie ako diagramy vedľa seba. Červená zvýrazňuje pôvodné prvky alebo hodnoty v A a zelená nové v B. **Text differences** je po výbere diagramu rozbalené a zahŕňa aj zmeny, ktoré nemajú kreslený prvok.
Posun aj priblíženie v ktoromkoľvek porovnávacom paneli sa prenášajú na druhú stranu. Zmenené riadky majú pod textom aj jemné farebné podfarbenie.
V SQD pridanie podkroku nezafarbí nezmenený nadradený riadok. Zmenu jeho väzieb stále nájdeš v **Text differences**.
Pri vložení kroku sa nový riadok zvýrazní celý. Ak sa existujúcim krokom zmení iba číslo, v oboch diagramoch sa zvýrazní iba ich číslo. Platí to aj pri presune vetvy na inú úroveň vnorenia: nezmenené opisy podkrokov zostanú bez zvýraznenia.
Porovnanie SQD zarovná spoločné kroky vedľa seba. Oproti pridanému kroku nechá medzeru vľavo a oproti odstránenému kroku vpravo, aj keď má opis viac riadkov.
Ak kópia modelu pridelila krokom nové interné ID, Reader rozpozná rovnaké riadky podľa druhu a textu. Pri opakovaných popisoch zohľadní aj predchádzajúci spoločný krok a poradie výskytu.
Pri posúvaní veľkých SQD porovnanie vykresľuje riadky po úsekoch podľa viditeľnej oblasti oboch panelov.
Po výbere diagramu v **Diagram differences** ovládaš plátno rovnako ako v bežnom zobrazení: `Ctrl` + `+` / `-` alebo `Ctrl` + koliesko mení mierku oboch strán, šípky ich posúvajú a so `Shift` je posun rýchlejší. `Shift` + ťahanie z pozadia vyberie popisy na aktívnej strane; `Ctrl+C` ich skopíruje.
V časti **Diagram links** vidíš iba zmenené, pridané a odstránené väzby. Nezmenené riadky sa nezobrazujú.

Lupa vedľa tlačidiel priblíženia alebo skratka `Ctrl+F` otvorí skrytú vyhľadávaciu lištu a presunie kurzor do jej vstupu. Krížikom vpravo, opätovným stlačením `Ctrl+F`, kliknutím na lupu alebo klávesom Escape vo vstupe lištu skryješ. Skratka funguje aj mimo detailu: prednostne vyberie otvorený diagram pod myšou, potom diagram so zameraným ovládacím prvkom a inak prvý otvorený diagram. Vyhľadanie automaticky vycentruje prvú zhodu a zobrazí jej poradie, napríklad `1 / 8`.

Vyhľadávanie v diagrame čaká na 300 ms pauzu v písaní, aby nebrzdilo zadávanie textu. Počas čakania a vyhľadávania je vedľa vstupu indikátor priebehu; šípky sa zobrazia až po nájdení zhôd. Enter spustí čakajúce vyhľadávanie hneď.

Panel detailu prvku zbalíš šípkou a rozbalíš kliknutím na jeho úzky pás alebo klávesom Enter či medzerníkom. Každé okno si pamätá posledný stav aj pre ďalšie diagramy. Kliknutie na prvok aktualizuje obsah, ale zbalený panel nerozbalí. Zbalenie funguje aj pri umiestnení panela dole.

Upozornenia načítaného diagramu (**Warnings and limitations**) sú úplne dole v paneli detailu, pod vlastnosťami a prepojeniami. Zostávajú tam aj pri výbere prvku diagramu a zobrazujú sa samostatne pre každé okno.

Diagram zo zoznamu alebo z otvorených kariet môžeš presunúť do ľubovoľného okna. Prázdne okná označuje ikona s nápovedou na presunutie diagramu.

Pravým kliknutím na kartu otvoríš ponuku **Pin tab / Unpin tab**, obľúbené položky, hromadné zatváranie a presun medzi oknami. Pripnuté karty sú vždy prvé v danom okne. **Close all tabs** zatvorí aj pripnuté karty; **Close all except pinned** ich ponechá. Pripnutie platí počas aktuálneho otvorenia modelu.

Poradie kariet v jednom okne zmeníš potiahnutím na miesto medzi kartami, aj pri viacerých riadkoch. Zvislá značka ukazuje skutočné miesto vloženia. Nepripnutá karta sa pri pokuse o vloženie medzi pripnuté zaradí až za ne; pripnutá pri presune medzi nepripnuté skončí ako posledná pripnutá.

Ponuka diagramu v zozname obsahuje obľúbené položky a **Open in** pre otvorenie v zvolenom okne; na karte sa táto akcia volá **Move tab to**. Obe ponuky automaticky prepnú rozloženie aj prepínač v hlavičke na dve alebo štyri okná. Ikony cieľov zvýrazňujú príslušnú časť obrazovky. Z karty sa presunie existujúca karta vrátane pripnutia a pohľadu. Ponuky podporujú šípky, Enter a Escape.

Pravé kliknutie na prvok diagramu ponúka **Copy** pre skopírovanie jeho celého textu. Na atribúte CLD je aj **Copy attribute name**, ktorá kopíruje iba názov bez typu a príznakov. Pri odkazoch SQD sa Copy zobrazí okamžite; počas načítania cieľov je pod ním indikátor a potom odkazy na súvisiace SQD alebo CLD. Pravé kliknutie nerozbaľuje panel detailu.

Ak uložené väzby SQD neurčujú poradie všetkých krokov, Reader zobrazí overenú postupnosť a pod ňou samostatnú časť **Steps without verified order**. Tieto kroky zachová aj s naviazanými správami, ale nepridelí im vymyslené poradové čísla.

V SQD sa stĺpec **Description** prispôsobuje dĺžke opisov a čísel krokov. Účastníci a ich správy začínajú napravo od opisov; dlhý odkaz sa zalomí v texte kroku.
Vnorené kroky sú odsadené bez vodiacich čiar. Kliknutím na riadok s podkrokmi sa zobrazí jedna modrá zvislá čiara po jeho posledný podkrok. Kliknutie na pozadie alebo `Esc` ju skryje.
Popis správy začína v strede šípky a pokračuje doprava bez ohľadu na smer šípky.

V strome **Relationships** sú objekty usporiadané podľa modelových oblastí. Kliknutím na názov položky rozbalíš jej konár s vnorenými položkami a prepojeniami; šípkou môžeš konár rozbaliť alebo zbaliť. Diagramové položky vrátane CLD a SQD sa ďalej nerozvetvujú — kliknutím sa otvoria ako bežné diagramy.

Väzby požiadaviek zachovávajú smer: **Dependent Requirements** obsahuje požiadavky závislé od aktuálnej požiadavky; opačný smer je označený **Dependee Requirements**.

V diagrame tried Reader uprednostní polohy zo Select Architectu, ak má použiteľné rozmery a triedy sa neprekrývajú. Ak je ten istý balík v SA nakreslený vo viacerých rámčekoch, triedy zostanú pri svojom rámčeku aj pri opakovaných číslovaných väzbách. Dlhé popisy väzieb dostanú priestor medzi stĺpcami; rozšírené balíky sa odsunú, aby sa neprekrývali. Spojnice môžu využiť uložené ohyby aj medzi rámčekmi; opakované väzby na vysokú triedu sa môžu napojiť vedľa seba na jej bočnú hranu. Prepínač **Zobraziť skryté atribúty** zobrazí aj atribúty, ktoré Select Architect v danej triede skrýva; po jeho vypnutí Reader rešpektuje nastavenie viditeľnosti v Select Architecte. Operácie môžeš samostatne skryť prepínačom **Zobraziť operácie**. Rámik triedy sa prispôsobí celému zalomenému textu.

Pri hustom vetvení alebo nepoužiteľných polohách zostáva automatické rozloženie: rodič je nad svojimi priamymi podprvkami a súrodenci sú vedľa seba. Pri dlhých nerozvetvených úsekoch Reader skracuje prázdne medzery. Čiarkovaná čiara medzi poznámkou a triedou označuje väzbu uloženú v modeli. Poznámky bez väzby zostávajú pod diagramom.

Šírka každej triedy sa prispôsobí jej vlastnému obsahu a odchádzajúcim vetvám. Napríklad pri desiatich vetvách do ďalšieho riadka sa na vývody vyhradí miesto aj bez popisov. Dlhý zoznam parametrov operácie neroztiahne ostatné triedy. Platí to aj pre triedy bez stereotypu.

Dlhé atribúty a podpisy operácií sa zalomia bez skrátenia textu. Odsadený riadok so značkou `└` pokračuje v predchádzajúcej položke; nový atribút alebo operácia začína opäť pri ľavom okraji.

Vpravo hore v CLD môžeš vypnúť **Zobraziť operácie**. Triedy aj spojnice sa hneď prekreslia bez načítania modelu. Reader si poslednú voľbu zapamätá pre ďalšie otvorené CLD aj po obnovení stránky. Pri porovnávaní prepnutie nezmení už zobrazený diagram v inom okne.

Ťahaním pozadia posunieš diagram, ťahaním po texte označíš text a krátkym kliknutím na atribút otvoríš jeho detail. **Shift + ťahanie z pozadia** vyberie viac riadkov rámikom; skopíruješ ich cez **Ctrl+C**. Ikonka ⓘ v hornej hlavičke vľavo od výberu rozloženia diagramov obsahuje spoločný prehľad ovládania myšou aj klávesnicou vrátane **Ctrl + koliesko**, **Ctrl + / −**, šípok a vyhľadávania; nápoveda sa zobrazí pri prejdení myšou alebo zameraní klávesnicou. Pri presune myši do nápovedy zostáva otvorená.

Pravým kliknutím kdekoľvek na diagrame otvoríš ponuku. Posledná položka **Print** otvorí tlačový dialóg pre celý vybraný diagram, aj keď je práve priblížený. Diagram sa zarovná k hornému okraju tlačovej oblasti a vytlačí sa vo svetlej téme bez zmeny témy aplikácie.

Ovládanie je spoločné pre všetky typy diagramov vrátane BPMN a use case: koliesko posúva diagram aj nad prvkom alebo textom, **Shift + koliesko** posúva vodorovne a **Ctrl + koliesko** približuje alebo odďaľuje. Ťahanie pozadia, označovanie textu a rámikový výber fungujú rovnako vo všetkých typoch; dvojklik na text neotvorí detail namiesto jeho označenia.

CLD môžeš posúvať aj za jeho okraje, až kým ľubovoľný roh nie je v strede viditeľnej plochy. Tlačidlo **Celý diagram** obnoví zobrazenie celku.

Zameraný diagram môžeš posúvať šípkami; so Shift sa posúva rýchlejšie. Kliknutie na prvok ľubovoľného typu diagramu zobrazí jeho detail v bočnom paneli, nie namiesto celého diagramu. Ponuka prehliadača po pravom kliknutí je v aplikácii vypnutá.

V automatickom rozložení sa medzery medzi koncovými triedami počítajú od okrajov ich rámikov, nie podľa najširšej triedy. Ak zalomený obsah zväčší triedu, Reader uvoľní miesto pri nej. Nezväčšuje kvôli tomu rozostupy v celom diagrame.

Už pri dvoch vetvách do susedného riadka Reader nechá pod najvyššou triedou v riadku priestor na obe trasy. S počtom spojníc tento priestor rastie. Spojnice obchádzajú triedy a poznámky. Pri hustých diagramoch môžu niektoré kríženia zostať.

Aj pri viacerých väzbách vstupujúcich z predchádzajúceho riadka do tej istej triedy má každá vlastný bod na jej okraji. Pri krížení zostáva v jednej čiare krátka medzera: nejde o spojenie väzieb.

Vo všetkých typoch diagramov kliknutím na čiaru, násobnosť, číslo alebo názov väzby zvýrazníš celú trasu aj jej popisy bez podčiarknutia. Platí to aj pre správy v SQD, prechody stavov, use case, BPMN, tabuľkové vzťahy a čiarkované spojnice poznámok. Kliknutím na inú väzbu presunieš zvýraznenie; kliknutím na pozadie alebo klávesom `Esc` ho zrušíš. Zameranú väzbu môžeš zvýrazniť aj klávesom Enter alebo medzerníkom. Zvýraznenie je samostatné v každom okne diagramu.

Ak je trieda pripojená k samotnej asociácii, Reader ju spojí čiarkovanou čiarou s trasou tejto asociácie. Kliknutie na čiarkovanú vetvu zvýrazní aj hlavnú väzbu.

Ak pri spojke k poznámke alebo triede asociácie nestačia bežné obchádzky, Reader hľadá voľnú pravouhlú trasu cez viac medzier medzi boxmi. Do trasovania zahŕňa aj samostatný cieľový bod na existujúcom vzťahu.

Ak z triedy vychádza viac číslovaných vetiev, Reader uprednostní automatické rozloženie pred uloženými polohami. Priame vetvy vychádzajú zo spodnej hrany zľava doprava podľa čísla (`01`, `02`, …); nečíslované nasledujú za nimi. Ak viac väzieb vedie k jednej triede, jej miesto určuje najnižšie číslo väzby.

Násobnosti sa zobrazujú ako v Select Architecte: `EndMultiplicityUML` pri zdrojovej triede a `StartMultiplicityUML` pri cieľovej. Názvy rolí zostávajú pri svojich triedach. Názov väzby (napr. `02`) je samostatne pri čiare medzi triedami. Reader vyberá miesto pre popisy podľa okrajov tried, ostatných popisov a trás spojníc. Pri veľkom počte vetiev sa zdrojová trieda rozšíri podľa šírky popisov, aby bolo jasné, ktorý patrí ku ktorému vývodu. `agregácia` zobrazuje pôvodný názov `Aggregates`; samotný názov nedokazuje vlastníctvo ani vnorenie v dátach API.

Markdown export zachováva násobnosti v textovom zozname asociácií aj v Mermaid diagrame vrátane `*`. Agregáciu a kompozíciu označuje podľa údajov `Aggregate` a `CompositeAggregation`, nie podľa názvu väzby.

**Bez siete:** V dialógu **Vybrať model → Lokálne kópie** otvor uložený model. Kópia v priečinku `.cache` nie je úplnou zálohou: bez siete otvoríš len diagramy a detaily, ktoré už Reader uložil. Jej umiestnenie závisí od spôsobu inštalácie opísaného vyššie.

**Export:** Klikni na **Export modelu do .md**, ponechaj predvolený priečinok `exports` alebo vyber vlastný a klikni na **Spustiť export**. Export použije už stiahnuté diagramy otvoreného modelu a zo servera dočíta iba chýbajúce alebo neúplné detaily. Pripojenie je stále potrebné na overenie zoznamu diagramov a doplnenie odkazovaných objektov. Hotovú dokumentáciu otvor cez `index.md`.

## Zo zdrojov

**Diagnostika:** Pri probléme nájdeš `logs\reader.log` v dátovom priečinku opísanom vyššie (čas UTC, spustenie a ukončenie, čítanie katalógu, export a chybové kódy). Pri dosiahnutí 512 KiB sa súbor odloží ako `reader.previous.log` a nahradí staršiu kópiu. Oba súbory spolu zaberú najviac 1 MiB. Obsah modelov, požiadavky, heslá ani názvy serverov sa do logu nezapisujú.

**Aktualizácie:** Pri spustení Reader na pozadí skontroluje najnovší stabilný release na GitHube. Ak je novší, zobrazí odkaz na stiahnutie. Nič sám neinštaluje a bez internetu môžeš pracovať ďalej. Balíky staršie ako 1.1.0 túto kontrolu nemajú.

Na Windows potrebuješ Node.js 22 alebo novší. Príkazy spúšťaj v koreňovom priečinku projektu; `npm install` netreba.

| Úloha | Príkaz |
| --- | --- |
| Spustiť Reader na `http://127.0.0.1:4317` | `npm start` |
| Spustiť testy | `npm test` |
| Vytvoriť `dist\SelectReader-win-x64.zip` | `.\Build-Portable.ps1` |
| Vytvoriť ZIP aj `dist\SelectReader-Setup-X.Y.Z-win-x64.exe` | `.\Build-Installer.ps1` |

[Skript na vytvorenie ZIP-u](./Build-Portable.ps1) spusti v PowerShelli s x64 verziou Node.js a kompilátorom C# z .NET Frameworku 4.x.

[Build inštalátora](./Build-Installer.ps1) navyše potrebuje **Inno Setup 6.3 alebo novší**. Kompilátor nájde v štandardných umiestneniach alebo v `PATH`; vlastnú cestu zadáš cez `.\Build-Installer.ps1 -IsccPath 'C:\Tools\Inno Setup 6\ISCC.exe'`. Obsah vychádza z rovnakého čistého ZIP-u, nie z pracovného priečinka s cache alebo exportmi. Pevné `AppId` v [SelectReader.iss](./SelectReader.iss) nemeň medzi vydaniami: Windows podľa neho nájde existujúcu inštaláciu.

Reader kontroluje nové vydanie pri spustení a potom raz za hodinu. Okná toho istého Readeru zdieľajú výsledok kontroly. Pri výpadku siete sa ďalší pokus vykoná o hodinu bez prerušenia práce.

Pri vydaní nastav `version` v [package.json](./package.json) pred buildom. ZIP aj inštalačné EXE prilož k [GitHub Releases](https://github.com/DITEC-dobnak/SelectReader/releases) pod zodpovedajúcim tagom `vMAJOR.MINOR.PATCH` a vydanie označ ako najnovšie stabilné. Inštalátor zatiaľ nie je digitálne podpísaný, preto môže Windows SmartScreen zobraziť upozornenie.
