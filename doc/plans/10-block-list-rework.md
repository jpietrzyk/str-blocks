# Plan 10 — Przebudowa widoku bloków: lista w głównym oknie, foldable karty i modalny edytor kodu

## Cel

Odwrócić role sidebara i głównego obszaru w trybie **Bloki**: sidebar staje się wąskim panelem sterowania biblioteką (nowy blok, szukanie, tagi, liczniki, problemy z plikami), a główne okno pokazuje pełną, przewijaną listę bloków. Każdy blok jest foldable kartą: po zwinięciu pokazuje zwięzłe podsumowanie, a po rozwinięciu — edytowalne detale i podgląd kodu. Kod w karcie jest tylko podglądem; kliknięcie otwiera edytor CodeMirror w modalnym oknie.

Zakres MVP: tylko tryb Bloki. Tryb Tracki zostaje bez zmian funkcjonalnych i wizualnych (docelowo dostanie osobną przebudowę z tych samych komponentów). Nie zmieniamy formatu `.strudel.md`, zapisu, walidacji, odtwarzania ani silnika audio.

## Decyzje

- **Odwrócenie ról tylko w trybie Bloki:** `BlockList` przestaje być sidebarową listą, a `BlockEditor` przestaje być stałym głównym widokiem. Sidebar (`BlockSidebar`) zawiera wyłącznie kontrolki i statusy biblioteki, a `main` (`BlockLibrary`) — nagłówek listy, kartę nowego bloku (jeśli istnieje) i karty bloków. Grid pozostaje sidebar po lewej + main po prawej, ale to main dostaje szerokość i przewijanie listy; układ Tracków zachowuje dotychczasowe klasy i wygląd.
- **Jedna edytowana karta na raz (akordeon):** rozwinięcie karty wybiera ją i ładuje do istniejącego, pojedynczego szkicu (`BlockDraft`). Zwinięcie karty nie porzuca szkicu ani niezapisanych zmian — karta pokazuje wtedy znacznik „Niezapisane zmiany”. Rozwinięcie innej karty przy brudnym szkicu pyta o porzucenie zmian, tak jak dziś przełączanie bloków. Dzięki temu nie trzeba wprowadzać wielu równoległych szkiców ani zmieniać modelu zapisu; wielokrotne rozwinięcie w trybie tylko do odczytu może być osobną pozycją.
- **Karta zwinięta to podsumowanie, nie formularz:** pokazuje nazwę, `id`, rolę, CPM/BPM, tagi, pierwsze linie kodu (lub licznik linii), status (nowy/niezapisany/gra) oraz akcje: rozwiń, zagraj/stop. Rozwinięcie pokazuje pełne detale: edytowalne pola metadanych (nazwa, `id` + „Utwórz ID”, CPM, BPM + reset, rola, tagi, notatki), podgląd kodu i akcje bloku (Zagraj, Zapisz, Porzuć zmiany, Usuń, „Edytuj kod”). Akcje nie są zagnieżdżone w przycisku nagłówka — nagłówek, akcje i podgląd są osobnymi elementami interaktywnymi.
- **Kod w karcie to lekki, statyczny podgląd:** `<pre><code>` z monospace i ograniczoną wysokością (przewinięcie w środku), bez montowania CodeMirror per karta. Kliknięcie podglądu lub przycisku „Edytuj kod” otwiera modal. Dzięki temu lista wielu bloków nie tworzy wielu instancji edytora.
- **Modal kodu edytuje kopię szkicu:** modal dostaje kopię aktualnego kodu i pokazuje `CodeEditor` (CodeMirror 6) z tym samym językiem i motywem co dziś. „Zastosuj” scala kod z powrotem do szkicu karty i zamyka modal (karta pozostaje brudna do jawnego Zapisu), „Anuluj”/`Esc`/kliknięcie tła odrzuca tylko zmiany zrobione w modalu (z potwierdzeniem, jeśli kod się zmienił), a „Zapisz” stosuje kod i od razu uruchamia istniejący zapis bloku. Błąd walidacji zapisu zostaje w modalu i nie zamyka go. Zamknięcie modalu przyciskiem zamyka tylko modal, nie porzuca zmian metadanych w karcie.
- **Nowy blok jest widoczny na liście od razu:** `handleNewBlock` tworzy szkic z `originalId: null`; biblioteka pokazuje go jako przypiętą kartę „Nowy blok” na górze listy (nawet jeśli filtr by go ukrył), automatycznie rozwiniętą, z fokusem na nazwie. Po zapisie karta staje się zwykłą kartą z `id`; porzucenie usuwa ją. Usuwanie działającego bloku zatrzymuje odtwarzanie jak dotychczas.
- **Odtwarzanie z karty i z edycji:** zwinięta karta gra zapisany blok (`source: 'list'`), rozwinięta karta gra bieżący szkic (`source: 'editor'`, jak dzisiejszy edytor). Wskaźnik grania i Stop są widoczne na karcie; zmiana metadanych/kodu nie aktualizuje live już grającego bloku — trzeba zagrać ponownie, bez zmian w silniku.
- **Filtry nie niszczą szkicu:** zmiana zapytania lub tagu nie porzuca niezapisanych zmian. Jeśli aktywna, brudna karta zostaje ukryta przez filtr, nad listą pojawia się pasek „Edytujesz: <nazwa> (ukryty przez filtr)” z akcjami „Pokaż” (czyści filtr) i „Zwiń” (zostawia szkic i znacznik brudny); czysta karta ukryta przez filtr po prostu znika z listy, a jej szkic może zostać odtworzony z pliku. Nowy, niezapisany blok nigdy nie jest ukrywany przez filtr.
- **Stan rozwinięcia jest ulotny:** zapamiętujemy w pamięci sesji tylko `expandedId` (i to, że nowy szkic jest rozwinięty); nie zapisujemy go w `.strudel.md`, IndexedDB ani localStorage. Po odświeżeniu listy zwinięte karty zachowują stan po `id`, karty usuniętych bloków są przycinane, a aktywny szkic jest uzgadniany jak dziś (`reconcileDraft`). Po otwarciu folderu wszystkie istniejące bloki są zwinięte — użytkownik widzi najpierw przegląd biblioteki.
- **Dostępność i klawiatura:** nagłówek karty to przycisk z `aria-expanded` i `aria-controls`; lista ma semantykę listy, a karty są jej elementami. `Enter`/`Spacja` rozwijają/zwijają, fokus po rozwinięciu trafia do pierwszego pola lub nagłówka karty, a po zwinięciu wraca do nagłówka. Modal ma `role="dialog"`, `aria-modal="true"`, tytuł powiązany z nagłówkiem, pułapkę fokusu, zamykanie `Esc`, blokadę przewijania tła i przywrócenie fokusu do przycisku otwierającego. Statusy zapisu/brudny/grający są ogłaszane przez `role="status"`/`aria-live`, a przyciski ikonowe mają `aria-label`. Respektujemy `prefers-reduced-motion`.
- **Responsywność:** na wąskich ekranach sidebar zamienia się w górny, zwijany pasek kontrolek nad listą; karty zajmują pełną szerokość, a modal kodu zajmuje prawie cały viewport z przewijanym edytorem. Układ Tracków na mobile pozostaje bez zmian.

## Widok i komponenty

Docelowy układ trybu Bloki:

```text
topbar (brand, przełącznik Bloki/Tracki, Odśwież, Zmień folder)
┌──────────────────────┬────────────────────────────────────────────────────┐
│ BlockSidebar         │ main.block-library                                 │
│  + Nowy blok         │  nagłówek: liczba bloków / wynik filtra            │
│  szukaj              │  pasek ukrytego brudnego szkicu (warunkowo)        │
│  tagi                │  [karta nowego bloku, jeśli jest]                  │
│  liczniki            │  ▸ karta bloku (zwinięta: podsumowanie + ▶)        │
│  problemy z plikami  │  ▾ karta bloku (rozwinięta: detale + podgląd kodu) │
└──────────────────────┴────────────────────────────────────────────────────┘
PlayerBar
```

Karta bloku:

- **Zwinięta:** chevron, nazwa, `id`, rola, CPM/BPM, tagi, skrót kodu (kilka pierwszych linii z przycięciem) lub licznik linii, badge „Nowy”/„Niezapisane”/„Gra”, przycisk ▶/■. Kliknięcie nagłówka rozwija kartę.
- **Rozwinięta:** te same informacje w nagłówku + formularz metadanych, notatki, podgląd kodu z przyciskiem „Edytuj kod” (kliknięcie podglądu też otwiera modal), akcje Zapisz/Porzuć/Usuń. Błędy zapisu pokazują się wewnątrz karty; ostrzeżenia walidacji `id`/tempa nie blokują edycji pól.

Nowe/zmienione pliki:

| Plik | Zmiana |
| --- | --- |
| `src/ui/BlockSidebar.tsx` | Nowy panel kontrolek biblioteki: nowy blok, szukanie, tagi, liczniki, `issues`, akcje pomocnicze (np. zwiń wszystko) |
| `src/ui/BlockLibrary.tsx` | Nowy główny obszar: nagłówek, pasek ukrytego szkicu, przypięta karta nowego bloku, lista kart, stany puste/ładowanie |
| `src/ui/BlockCard.tsx` | Nowa foldable karta: nagłówek, podsumowanie, akcje, kompozycja formularza i podglądu |
| `src/ui/BlockMetaForm.tsx` | Wydzielone z `BlockEditor` pola metadanych, badge i akcje zapisu/porzucenia/usunięcia |
| `src/ui/CodePreview.tsx` | Nowy statyczny podgląd kodu (`pre`/`code`, przewijanie, przycięcie, przycisk edycji) |
| `src/ui/CodeEditorModal.tsx` | Nowy dostępny modal z `CodeEditor`, akcjami Zastosuj/Anuluj/Zapisz i obsługą błędów |
| `src/ui/BlockList.tsx`, `src/ui/BlockEditor.tsx` | Zastąpione przez powyższe komponenty (albo `BlockEditor` zostaje jako cienka kompozycja formularza i podglądu używana w karcie) |
| `src/App.tsx` | Stan rozwinięcia, otwarcia modalu i kopii kodu modalu; handlery rozwijania/zwijania, otwierania modalu, zastosowania/anulowania/zapisu kodu; przeniesienie guardów dirty/confirm; zachowanie (szkic, zapis, usuwanie, odtwarzanie, filtry, refresh) bez zmian semantyki |
| `src/styles.css` | Layout trybu Bloki, karty, podgląd kodu, modal, badge, sidebar, stany responsive; izolacja stylów Tracków |
| `src/App.test.tsx` i nowe testy UI | Aktualizacja testów zakładających sidebarową listę i stały edytor; nowe testy kart, formularza, podglądu, modalu i przepływów App |
| `README.md`, `doc/index.md` | Opis nowego układu i wpis planu 10; bez zmian w formacie plików i Stack |

## Model stanu i przepływ

- `expandedId: string | '__new__' | null` w `App` (lub równoważny klucz) jest jedynym źródłem prawdy o tym, która karta jest otwarta. `draft` i `baseline` zostają jednym `EditorState`; `dirty` liczone jest jak dziś.
- Rozwinięcie karty: jeśli `expandedId === block.id`, zwija; jeśli jest brudny szkic innej karty, `confirm` przed porzuceniem; po zgodzie ładuje `draftFromBlock` i ustawia `expandedId`. Zwinięcie aktywnej karty zostawia `draft` i `baseline` bez zmian, tylko czyści `expandedId`; ponowne rozwinięcie pokazuje ten sam szkic.
- Rozwinięcie karty, gdy jest nowy niezapisany szkic: traktowane jak przełączenie bloku — `confirm`, a po zgodzie nowy szkic znika.
- Zapis (`handleSave`) i usuwanie (`handleDelete`) działają na istniejącym kontrakcie; po zapisie karta zostaje rozwinięta, `expandedId` wskazuje nowe `id`, a po usunięciu aktywny szkic przechodzi na następny blok (rozwinięty) albo na `null`.
- Otwarcie modalu: `modalCode` to kopia `draft.block.code`; modal nie modyfikuje szkicu aż do „Zastosuj”/„Zapisz”. „Zastosuj” wywołuje `onChange` z nowym kodem (istniejące `updateBlock({ code })`), „Anuluj” odrzuca kopię. Jeśli kod w modalu różni się od szkicu, `Esc`/tło/Anuluj pytają o potwierdzenie; jeśli nie — zamykają od razu. Otwarcie modalu nie wymaga wcześniejszego wejścia w tryb edycji karty — można edytować kod z podglądu i po zastosowaniu karta staje się brudna.
- Walidacja: „Zapisz” w modalu i w karcie używa `validateBlockForSave`; błąd trafia odpowiednio do modalu lub karty i nic nie jest zapisywane. Nieznane pola bloku i zachowanie `originalId`/`draftSignature` pozostają bez zmian.
- Filtrowanie: `filteredBlocks` jak dziś; karty renderowane po `sortBlocks`; nowy szkic dokładany na początku listy; ukryty brudny szkic wykrywany przez porównanie `expandedId` z widocznymi `id` i pokazywany w pasku nad listą.
- Odtwarzanie: zwinięta karta → `handlePlayFromList(block)`; rozwinięta karta i formularz → `handlePlayFromEditor()` na szkicu; `playing.source` rozróżnia źródła i steruje badge’ami oraz przyciskiem ▶/■. `handleStop` bez zmian.

## Etapy

- [ ] **1. Szkielet układu i sidebar** — dodać `BlockSidebar` i `BlockLibrary` oraz klasy layoutu tylko dla trybu Bloki; przenieść do sidebara nowy blok, szukanie, tagi, liczniki i `issues`; zostawić Tracki na dotychczasowym układzie; dopilnować, żeby stany ładowania/pustki i błędy workspace nadal były widoczne.
- [ ] **2. Karty foldable i podgląd** — dodać `BlockCard` i `CodePreview`; podpiąć `expandedId`, rozwijanie/zwijanie, znaczniki nowy/brudny/gra, grę z karty i stan pusty; karty zwinięte renderują tylko lekki podsumowanie i skrót kodu, bez CodeMirror; dodać testy komponentów kart i podglądu.
- [ ] **3. Edycja metadanych w karcie** — wydzielić `BlockMetaForm` z `BlockEditor`, przenieść pola i badges, akcje Zapisz/Porzuć/Usuń, walidację i fokus; podpiąć guardy dirty przy rozwijaniu innej karty, zachowanie szkicu po zwinięciu, przypięty nowy blok i pasek ukrytego szkicu przy filtrach; zaktualizować testy App dla wyboru, zapisu, usuwania i nowego bloku.
- [ ] **4. Modalny edytor kodu** — dodać `CodeEditorModal` z `CodeEditor`, kopią kodu, akcjami Zastosuj/Anuluj/Zapisz, potwierdzeniem utraty zmian w modalu, pułapką fokusu, `Esc`, blokadą tła i przywróceniem fokusu; spiąć z kartą i walidacją zapisu; dodać testy modalu (fokus, klawiatura, dirty, błąd walidacji, brak montowania CodeMirror poza modalem).
- [ ] **5. Responsywność, dostępność i Polish** — dopracować CSS kart/modala/sidebara, układ mobilny, stany hover/focus/disabled, `aria-expanded`/`aria-controls`/`aria-live`, nawigację klawiaturą, `prefers-reduced-motion`; sprawdzić brak regresji wizualnej Tracków i `PlayerBar`.
- [ ] **6. Testy integracyjne, dokumentacja i smoke** — zaktualizować `App.test.tsx` (lista w main, brak automatycznego edytora po otwarciu folderu, akordeon i guardy, nowy blok, filtry, ukryty szkic, odtwarzanie z karty/edycji, modal, refresh, zmiana folderu, brak regresji Tracków), zaktualizować README i `doc/index.md`; uruchomić `pnpm test`, `pnpm lint`, `pnpm build`; ręczny smoke w Chromium: przegląd listy, rozwijanie/zwijanie, edycja detali, kod w modalu (Zastosuj/Anuluj/Esc/Zapisz, błąd), gra z karty i szkicu, filtr oraz ukryty brudny blok, nowy blok, delete, mobile, Tracki bez zmian.

## Kryteria ukończenia

- W trybie Bloki główne okno pokazuje pełną listę bloków, a sidebar zawiera tylko kontrolki/statusy biblioteki; tryb Tracki wygląda i działa jak przed zmianą.
- Karty są foldable: zwinięta pokazuje podsumowanie i skrót kodu, rozwinięta — edytowalne detale i podgląd kodu; rozwinięcie ładuje jeden szkic, a zwinięcie nie gubi niezapisanych zmian.
- Kod w karcie jest statycznym podglądem; kliknięcie otwiera dostępny modal z CodeMirror, a Zastosuj/Anuluj/Zapisz/Esc działają zgodnie z opisanym kontraktem, bez utraty zmian metadanych.
- Nowy blok, zapis, porzucanie, usuwanie, walidacja, filtry, ukryty brudny szkic, odświeżanie i odtwarzanie z karty/szkicu działają bez regresji względem dotychczasowego edytora.
- Karty i modal są obsługiwalne klawiaturą i czytnikiem ekranu, mają widoczny fokus, a layout działa na wąskim ekranie.
- Testy UI/App pokrywają nowe przepływy i zostały zaktualizowane tam, gdzie zakładały stary układ; `pnpm test`, `pnpm lint` i `pnpm build` przechodzą, a README opisuje nowy układ i sposób edycji.

## Ryzyka i otwarte kwestie

- **Regresja pojedynczego szkicu:** akordeon i zwijanie bez porzucania zmian muszą jasno rozróżniać „karta zwinięta, szkic brudny” od „brak szkicu”; inaczej łatwo o cichą utratę zmian albo o nadpisanie pliku starym szkicem. Wszystkie przejścia (rozwiń inną, nowy blok, filtr, refresh, zmiana folderu, delete) muszą przechodzić przez istniejące guardy i mieć testy.
- **Dwa poziomy zapisu w modalu:** „Zastosuj” (szkic) vs „Zapisz” (plik) mogą mylić; trzeba czytelnie oznaczyć przyciski i pokazać badge „Niezapisane” po powrocie z modalu oraz trzymać błąd walidacji wewnątrz modala przy „Zapisz”.
- **Fokus i CodeMirror w modalu:** montowanie/odmontowanie `EditorView` może gubić fokus i zaznaczenie; trzeba przetestować otwarcie, Tab/Shift+Tab, Esc, powrót fokusu i synchronizację wartości przy ponownym otwarciu. Modal nie może zostawiać nasłuchów ani blokady przewijania po zamknięciu.
- **Wydajność długiej listy:** unikanie CodeMirror w kartach i przycinanie podglądu powinny wystarczyć dla typowej biblioteki; jeśli lista będzie bardzo długa, wirtualizacja jest osobną pozycją, a nie ukrytym kompromisem w MVP. Trzeba też uważać, żeby nie renderować ciężkiego formularza dla zwiniętych kart.
- **Filtr a aktywny szkic:** przypięty nowy blok i pasek ukrytego szkicu to świadomy wyjątek od filtrowania; trzeba opisać go w UI i przetestować, żeby użytkownik nie zgubił edycji po wpisaniu frazy.
- **Spójność z Trackami:** mimo że Tracki zostają bez zmian, wspólne klasy CSS (`.workspace`, `.sidebar`, `.content`, `.block-item`) mogą je przypadkiem złamać; layout Bloków powinien dostać własny scope/klasy, a testy i smoke muszą objąć oba tryby.
- **Zakres:** brak równoległej edycji wielu bloków, drag-and-drop kolejności, syntax highlightingu w podglądzie, edycji kodu inline poza modalem, autosave i wirtualizacji listy jest celowy; to osobne pozycje, które nie powinny rozsadzać tego planu.

## Poza zakresem (kolejny backlog)

- Przebudowa listy i edytora Tracków w ten sam wzorzec (foldable karty, modalny edytor, odwrócone role) oraz wspólne komponenty dla bloków i tracków.
- Wiele równoległych szkiców, karty otwierane równocześnie w trybie edycji, zakładki, porównywanie wersji i cofanie zmian.
- Edycja kodu bezpośrednio w karcie, pełny syntax highlighting w podglądzie, podświetlanie błędów Strudel w podglądzie, autosave i zapis skrótem klawiszowym.
- Drag-and-drop zmiany kolejności bloków, grupowanie/foldery, wirtualizacja bardzo długich list, zapamiętywanie stanu rozwinięcia między sesjami i paginacja.
- Zmiany w formacie `.strudel.md`, wersjonowanie plików, live-reload treści bloku w trakcie gry i zmiany w odtwarzaniu/trackach.
