# Plan 01 — MVP: biblioteka bloków Strudel z odsłuchem

## Cel

Prosta przeglądarkowa aplikacja do przechowywania, przeglądania, edycji i odsłuchu pojedynczych bloków kodu Strudel. Bloki trzymamy jako pliki `.strudel.md` w lokalnym folderze, który użytkownik może wersjonować Gitem. Składanie bloków w tracki jest poza pierwszym etapem.

## Decyzje

- **Forma:** web app (React + Vite + TypeScript), bez backendu, audio przez Web Audio.
- **Zakres MVP:** biblioteka bloków + odsłuch solo. Tracki/arrangement w kolejnym planie.
- **Format:** `.strudel.md` — YAML frontmatter + blok kodu `js`.
- **Źródło prawdy:** pliki w katalogu wybranym przez użytkownika; wersjonowanie przez zewnętrzny Git (aplikacja nie robi commitów w MVP).
- **Dostęp do plików:** File System Access API (Chromium). Uchwyt katalogu zapamiętany w IndexedDB.

## Format bloku

Plik `blocks/<id>.strudel.md`:

````markdown
---
id: bass-acid-01
name: Acid 303 Saw
role: bass
tags: [acid, loop]
bpm_hint: 132
---
```js
note("f1 f1 <g#1 ab1> f1")
  .s("sawtooth")
  .lpf(800)
```
````

Zasady:

- `id` — slug, unikalny, równy nazwie pliku bez rozszerzenia; zmiana `id` oznacza rename pliku.
- Pola wymagane: `id`, `name` oraz blok kodu. Opcjonalne: `role`, `tags`, `bpm_hint`, `notes` (treść poza blokiem kodu).
- Kod bloku to wyrażenie zwracające `Pattern`, bez `.play()` i bez globalnego `setcps` — appka sama opakowuje kod przy odsłuchu.
- Parser: `js-yaml` na frontmatter + wyciągnięcie pierwszego ogrodzonego bloku kodu. Serializer odtwarza kanoniczną postać; nieznane pola z frontmattera są zachowywane przy zapisie.
- Błędy parsowania (brak frontmattera, brak bloku kodu, brak `id`) pokazujemy na liście zamiast wywalać cały workspace.

## Architektura

| Warstwa | Wybór | Uwagi |
| --- | --- | --- |
| UI | React + Vite + TypeScript | Jeden ekran: sidebar z listą + edytor + pasek odtwarzacza |
| Edytor kodu | CodeMirror 6 (`@codemirror/state`, `@codemirror/view`, `@codemirror/lang-javascript`) | Na start zwykłe JS; podświetlanie mini-notation później |
| Audio | moduły `@strudel/core`, `@strudel/webaudio`, `@strudel/transpiler`, `@strudel/mini`, `@strudel/tonal`, `@strudel/edo`, `@strudel/soundfonts` | Własny cienki wrapper w `src/audio/runtime.ts` + prebake dźwięków |
| Parsowanie | `js-yaml` + własny parser frontmattera | Frontmatter YAML + treść |
| Przechowywanie | File System Access API + IndexedDB na uchwyt katalogu | Interfejs `Workspace` z implementacją in-memory do testów |
| Testy | Vitest + Testing Library | Parser, serializer, logika workspace, komponent listy |

Bez routera i bez zewnętrznej biblioteki do stanu — wystarczy React context + hooks. Nowe zależności dodajemy tylko, gdy jest konkretny powód.

### Moduły

```text
src/
  domain/block.ts          // typ Block, parseBlock, serializeBlock, slugify
  storage/workspace.ts     // interfejs Workspace + implementacja in-memory
  storage/fsAccess.ts      // implementacja na File System Access API + IndexedDB
  audio/engine.ts          // init, play(code, cps), stop, subskrypcja stanu
  ui/                      // biblioteka, edytor, player bar
```

### Odsłuch

- Audio inicjalizujemy dopiero po pierwszym geście użytkownika (klik Play).
- Przed każdym odsłuchem zatrzymujemy poprzedni pattern (`hush()`), potem ustawiamy tempo z `bpm_hint` i ewaluujemy kod.
- Przeliczenie BPM na `cps` (roboczo `bpm / 60 / 4`) i sposób ustawiania tempa potwierdzamy w spike'u.
- Błędy transpilacji/ewaluacji trafiają do panelu błędu; kod w edytorze zostaje nietknięty.
- Play/Stop działają z edytora i z listy bloków; w danym momencie gra najwyżej jeden blok.

## Etapy

- [x] **1. Scaffold** — `package.json`, Vite + React + TS, skrypty `dev`/`build`/`test`/`lint`, struktura `src/`, goły layout.
- [x] **2. Format bloku** — typy, parser, serializer, `slugify` + testy (round-trip, brak frontmattera, nieznane pola, brak bloku kodu).
- [x] **3. Workspace** — interfejs `Workspace`, implementacja in-memory z testami, implementacja File System Access (wybór katalogu, lista, odczyt, zapis, usuwanie, zapamiętanie uchwytu, obsługa braku uprawnień).
- [x] **4. Spike audio** — minimalny ekran z `@strudel/web`: init z gestu, play/stop, tempo, błąd w kodzie, czyste przełączanie bloków. Wynik i ewentualny fallback (np. `@strudel/core` + `@strudel/webaudio`) zapisać tutaj.
- [x] **5. UI biblioteki** — lista bloków, wyszukiwanie tekstowe, filtr po tagach, tworzenie bloku z szablonu, wybór workspace, stany puste.
- [x] **6. Edytor i zapis** — formularz metadanych + CodeMirror, brudny stan, zapis, walidacja, rename pliku przy zmianie `id`, usuwanie z potwierdzeniem.
- [x] **7. Player** — Play/Stop, tempo, obsługa błędów, zatrzymanie przy zmianie bloku, stan odtwarzania w UI.
- [x] **8. Dokończenie** — README (uruchomienie, format, wymagania przeglądarki), zielony build i testy, ręczny smoke test w Chromium.

### Wynik spike'u audio i odstępstwa od planu

- Pierwsza wersja działała na `@strudel/web@1.4.0`, ale okazało się, że nie rejestruje soundfontów GM ani domyślnych paczek sampli, a jako samodzielny bundle nie dzieli instancji `superdough` z `@strudel/soundfonts` (rejestracja trafiałaby do innej `soundMap`). Dlatego silnik korzysta z modułów ESM: `@strudel/core`, `@strudel/webaudio`, `@strudel/transpiler`, `@strudel/mini`, `@strudel/tonal`, `@strudel/edo`, `@strudel/soundfonts`.
- `src/audio/runtime.ts` odtwarza cienki wrapper po `@strudel/web` (`evalScope`, `webaudioRepl`, `setTime`/`setClockTime`, `Pattern.prototype.play`).
- Prebake rejestruje syntezatory, ZZFX i soundfonty GM oraz ładuje paczki sampli: tidal-drum-machines, piano, Dirt-Samples, vcsl, mridangam, uzu-drumkit + `aliasBank`. Pakiety są ładowane przez `Promise.allSettled`, więc awaria sieci nie blokuje syntezatorów i jest logowana jako ostrzeżenie.
- Tempo ustawiamy osobnym `evaluate('setcps(… )', false)` przed ewaluacją kodu bloku — dzięki temu numery linii w błędach zgadzają się z edytorem. Przeliczenie: `cps = bpm / 240` (BPM w 4/4).
- Sprawdzone w headless Chromium: `gm_electric_guitar_muted` (soundfont), `s("bd sd hh*4")`, `.bank("RolandTR909")`, skala tonalna, ZZFX, stop, przełączanie bloków i błąd składni zwracany jako `{ ok: false, error }` z poprawnym numerem linii.
- `superdough@1.4.0` ma błąd: `setAudioContext` zamyka kontekst, gdy dostanie tę samą instancję, którą już trzyma, a `webaudioRepl()` bez opcji `audioContext` robi dokładnie to (`setAudioContext(getAudioContext())`). Objawiał się ostrzeżeniem „ChannelMergerNode … context is closed” i brakiem dźwięku. Runtime tworzy własny `new AudioContext()` i przekazuje go do `webaudioRepl({ audioContext })`, dzięki czemu kontekst zostaje otwarty (stan `running`, czas rośnie). Upstream naprawił to po 1.4.0.
- Zamiast `gray-matter` używamy `js-yaml` + własnego podziału frontmattera — `gray-matter` ciągnie `fs`/`Buffer` i nie jest przyjazny dla przeglądarki.
- Interfejs `Workspace` zwraca `listBlocks()` jako `{ blocks, issues }`, żeby błędne pliki były widoczne na liście zamiast przerywać skanowanie. Zamiast osobnego `readBlock` edytor pracuje na bloku z listy (zapis nadpisuje plik, zmiana `id` robi rename).

## Kryteria ukończenia

- Można wskazać folder, zobaczyć istniejące bloki, stworzyć nowy `.strudel.md`, edytować, zapisać i usunąć blok.
- Odsłuch solo działa i czysto przełącza się między blokami; błędy w kodzie są widoczne, a appka się nie wywala.
- Parser, serializer i logika workspace są pokryte testami; `npm run build` przechodzi.

## Ryzyka i otwarte kwestie

- **File System Access API** działa tylko w Chromium, a po przeładowaniu strony trzeba odświeżyć uprawnienia. Fallback poza MVP: import/eksport plików, później Tauri.
- **`@strudel/web`** — API i wersje pakietów mogą się zmieniać; dlatego spike audio jest wczesnym etapem. Plan B: ręczne złożenie `@strudel/core` + `@strudel/transpiler` + `@strudel/webaudio`.
- **Sample** — domyślne brzmienia Strudel ładują się z sieci; pełny offline i manifest sampli są poza MVP.
- **Konwencja bloków** — kod nie powinien sam wołać `.play()` ani `setcps`; appka i tak zatrzymuje poprzedni pattern przed ewaluacją.
- **Git** — brak integracji w MVP (użytkownik commitować ręcznie); format plików musi być stabilny, żeby diffy były małe.

## Poza zakresem (backlog)

- Składanie tracków i arrangement (`stack`, `cat`, `arrange`)
- Eksport JSON i eksport tracków
- Lokalny indeks SQLite
- Integracja z Gitem (status, commit, diff)
- Weryfikacja sampli i banków
- Tauri / desktop
- Podświetlanie mini-notation w edytorze
