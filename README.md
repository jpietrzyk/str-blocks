# str-blocks

Prosta przeglądarkowa biblioteka bloków kodu Strudel z odsłuchem solo i możliwością składania ich w tracki. Bloki zapisują się jako pliki `.strudel.md` w lokalnym folderze (katalog `blocks/`), a tracki jako `tracks/<id>.track.yaml`. Folder możesz wersjonować Gitem.

## Wymagania

- Node.js 20+ i pnpm (10+)
- Chromium (Chrome, Edge, Opera) — aplikacja korzysta z File System Access API

## Uruchomienie

```bash
pnpm install
pnpm dev
```

Pozostałe skrypty:

```bash
pnpm test        # testy jednostkowe i integracyjne (Vitest)
pnpm lint        # ESLint
pnpm build       # typecheck + build produkcyjny
pnpm preview     # podgląd builda
```

Po otwarciu aplikacji wybierz folder roboczy. Aplikacja czyta i zapisuje bloki w `blocks/<id>.strudel.md` (katalog `blocks/` tworzy przy pierwszym zapisie) oraz tracki w `tracks/<id>.track.yaml`. W topbarze przełączasz się między widokiem **Bloki** i **Tracki**.

## Format bloku

````markdown
---
id: bass-acid-01
name: Acid 303 Saw
role: bass
tags: [acid, loop]
cpm: 33
bpm_hint: 132
---

Notatka o brzmieniu (opcjonalnie).

```js
note("f1 f1 <g#1 ab1> f1")
  .s("sawtooth")
  .lpf(800)
```
````

- `id` — unikalny identyfikator równy nazwie pliku (litery, cyfry, `-`, `_`); zmiana `id` zmienia nazwę pliku.
- `name` — wymagane; `role`, `tags`, `cpm`, `bpm_hint` — opcjonalne. Nieznane pola frontmattera są zachowywane.
- `cpm` — cykle na minutę; źródło prawdy tempa odtwarzania (`cps = cpm / 60`). Gdy brak `cpm`, aplikacja liczy tempo z `bpm_hint` (`cpm = bpm_hint / 4`) dla zgodności ze starszymi blokami.
- `bpm_hint` — opisowy BPM bloku. W edytorze domyślnie wyliczany z `cpm` (`bpm = cpm * 4`), ale można go nadpisać dowolną wartością; nadpisanie nie zmienia tempa odtwarzania, dopóki ustawione jest `cpm`.
- Kod bloku to wyrażenie zwracające `Pattern` — bez `.play()` i bez `setcps()`. Aplikacja przy odsłuchu sama zatrzymuje poprzedni pattern, ustawia tempo z `cpm` i ewaluuje kod.
- Błędne pliki nie blokują biblioteki — są pokazywane jako problemy na liście.

## Format tracka

`tracks/<id>.track.yaml`:

```yaml
id: set-01
name: Set 01
cpm: 32
sections:
  - name: Bass
    start: 0
    length: 16
    blocks:
      - bass-acid-01
  - name: Drums
    start: 4
    length: 12
    blocks:
      - drums-break-02
  - name: Lead
    start: 8
    length: 8
    blocks:
      - lead-arp-01
  - name: Przerwa
    start: 20
    length: 4
    blocks: []
```

- Track referencjonuje bloki po `id` i nie duplikuje ich kodu — odtwarzana jest aktualna zapisana wersja bloku z workspace.
- Sekcja jest klipem na wspólnej osi czasu. `start` to nieujemna liczba całkowita cykli, a `length` to dodatnia liczba całkowita cykli (przy 4/4 jeden cykl = jeden takt); `end = start + length`.
- Klipy mogą się nakładać i zostawiać przerwy. W nakładających się klipach bloki grają równocześnie (`stack`), a każdy klip startuje z fazą 0 i powtarza swój wzorzec w naturalnym tempie do swojego końca.
- `start` jest opcjonalny: brak oznacza koniec poprzedniej sekcji (`0` dla pierwszej), więc stare pliki bez `start` grają sekwencyjnie jak dotychczas. Po zapisie aplikacja zapisuje `start` jawnie w każdej sekcji.
- Cały track zapętla się po `total = max(start + length)` cykli. Pusta lista `blocks` oznacza ciszę w danym klipie.
- `cpm` tracka jest źródłem prawdy tempa i nadpisuje tempo pojedynczych bloków.
- `id` jest równy nazwie pliku; zmiana `id` zmienia nazwę pliku. Nieznane pola są zachowywane.
- Brakujące bloki są pokazywane jako problem w edytorze i blokują odsłuch tracka.
- Odtwarzanie można wystartować z cyklu 0 lub z wybranego cyklu; w trakcie gry działa live seek bez ponownego kompilowania bloków.
- Pozycję odtwarzania pokazuje pasek odtwarzacza (`cykl N / total`), a timeline rysuje playhead i podświetla wszystkie aktywne w danej chwili klipy.

### Pozycja odtwarzania, seek i aktywny klip

- Pole **Start / szukaj (cykl)** w edytorze przyjmuje liczbę całkowitą z zakresu `0..total-1`. **▶ Zagraj** startuje od tej pozycji; przy błędnej wartości odtwarzanie jest zablokowane i pokazuje się komunikat.
- Kliknięcie linijki czasu lub pustego obszaru toru ustawia cel startu, gdy track nie gra, albo wykonuje seek, gdy track gra. Kliknięcia i przeciąganie klipów nadal służą tylko do zaznaczania i edycji.
- Linijka jest fokusowalna: `←`/`→` zmieniają cel o 1 cykl (`Shift` o 4), `Home`/`End` skaczą na skrajne cykle, a `Enter` zatwierdza seek w trakcie odtwarzania. W polu liczbowym działa `Enter`, a przy grze także przycisk **Przejdź**.
- Podświetlane są wszystkie klipy, których przedział `[start, stop)` obejmuje bieżący cykl — również nakładające się i puste (cisza). Aktywny klip ma inny styl niż zaznaczony do edycji i atrybut `aria-current`.
- Seek startuje z fazą wynikającą z pozycji na timelineie: klip `[8, 16)` uruchomiony od cyklu `12` gra od fazy `4` swojego wzorca. Po dojściu do końca tracka pętla wraca do `0`, a po pełnym okresie `total` znów do pozycji seeku.
- Start i seek odtwarzają od razu zdarzenia rozpoczęte wcześniej, które wciąż brzmią w wybranej pozycji, wraz z ich ogonami (release, naturalny koniec sampla/soundfontu). Wycinek startuje od offsetu odpowiadającego pozycji: sample i soundfonty od właściwego miejsca w buforze (z `speed`, `transpose`, `unit`, reverse i pętlą), a syntezatory od pozostałego czasu i przybliżonego poziomu obwiedni. Zdarzenia z onsetem dokładnie w pozycji startu nadal uruchamia scheduler, więc nie są dublowane.
- Jeżeli wcześniejsze zdarzenia zasilały orbitalne `delay`/`reverb`, start/seek rekonstruuje też resztkowy mokry ogon orbity, nawet gdy źródła zdarzeń już całkowicie wygasły. Historia jest liczona z patternu w ograniczonym oknie do 16 s przed pozycją i renderowana w izolowanym `OfflineAudioContext` przez te same ścieżki `superdough`; brama w pozycji startu odcina wysyłki z przyszłych zdarzeń, a wypieczony ogon jest sumowany z żywą grą po starcie. Pamięć starych orbit jest czyszczona, a efektywny profil delay/reverb jest przenoszony na świeżą orbitę, żeby przyszłe zdarzenia i ogon używały spójnego pogłosu. Ogon jest ograniczony do 16 s (starsze echa lub dłuższy pogłos są wyciszane), a profil efektu jest zamrażany na pozycji startu — późniejsza zmiana `delaytime`/`delayfeedback`/`roomsize`/`ir` nie zmienia już wypieczonego ogona. Nie odtwarzamy historii z poprzedniego przebiegu pętli ani nie rejestrujemy faktycznie zagranej przeszłości, więc wzorce losowe (`rand`, `irand`, losowe sample) mogą przy seeku odtworzyć inną, ale poprawną dla zapytania historię. Ogon źródłowy z planu 06 jest szukany w oknie do 8 s wstecz i do 64 zdarzeń catch-up na start/seek; retrigger syntezatora startuje modulacje (LFO, vibrato, obwiednie filtru/pitch) od nowa. Pierwszy seek/start z efektami może chwilę potrwać (pasek pokazuje **Uruchamianie...**); błąd renderu historii jest logowany i startuje zwykłe odtwarzanie bez ogona.
- Zmiana CPM, startu/długości klipu lub listy bloków w trakcie odtwarzania z edytora zatrzymuje grę, żeby playhead i podświetlanie odpowiadały faktycznie granemu planowi. Zmiana nazwy lub `id` nie zatrzymuje odtwarzania.

### Scrubowanie i odsłuch „scratch”

- Uchwyt przy playheadzie lub znaczniku startu można przeciągnąć, żeby odsłuchać pozycję pod kursorem. Na linijce i pustym torze gest staje się scrubem po przesunięciu o około 4 px; krótkie kliknięcie nadal tylko ustawia start albo wykonuje seek.
- Odsłuch „scratch” działa na pozycji, nie tylko na onsetach: zaczepienie lub ruch kursora wewnątrz długiego zdarzenia albo ogona odtwarza pełny pozostały wycinek od pozycji kursora, w przód i w tył. Dla sampla/soundfontu startuje od dokładnego miejsca w buforze, a dla syntezatora od obliczonej fazy obwiedni i pozostałego czasu. W przerwie ruch wraca do najbliższego przekroczonego onsetu (jak dotychczas), a zaczepienie w ciszy używa ostatniego onsetu z pół cyklu przed kursorem. Kursor nieruchomy nie generuje nowego dźwięku.
- Wycinki scrubu grają sucho (bez `room`/`delay`), a każdy nowy wycinek zastępuje poprzedni: poprzedni głos jest wyciszany krótkim fade i odpinany, więc pełny długi wycinek nie nakłada się na kolejne ruchy. Wejście w ciszę wycisza bieżący wycinek. To nadal nie jest odtwarzanie wstecz ani zmiana prędkości renderu.
- Podczas przeciągania track jest wyciszany, a ruchy trafiają do osobnej magistrali scratch. Po zwolnieniu gestu grający track wznawia odtwarzanie od zaokrąglonego cyklu, a zatrzymany track tylko ustawia nowy cel startu. `Esc`, `pointercancel` i utrata capture anulują gest; grający track wraca wtedy do pozycji sprzed przeciągania.
- Pierwszy scrub tracka, którego bloki nie były jeszcze skompilowane, może chwilę potrwać — pasek odtwarzacza pokazuje wtedy **Przygotowuję odsłuch...**. Pierwsze użycie niezaładowanego sampla może zostać pominięte lub uruchomić się po jego wczytaniu, jeśli kursor nadal jest nad właściwym wycinkiem.

### Odsłuch z bufora: taśma, time-stretch, granulacja i odtwarzanie wstecz

- W edytorze tracka można włączyć **Odsłuch z wyrenderowanego bufora** (panel „Odsłuch z bufora”). Zakres to cały track albo wycinek cykli `od`/`do` (całkowite, `do` na wyłączność); maksymalna długość bufora to 120 s. Błąd zakresu blokuje **▶ Zagraj** i pokazuje komunikat w panelu.
- Pierwsze **▶ Zagraj** w tym trybie renderuje offline pełny miks (źródła, per-note `FX`, orbitalne `delay`/`reverb` i naturalne ogony) w izolowanym `OfflineAudioContext` przez te same ścieżki `superdough`, z pre-rollem do 16 s i ogonem do 16 s. Ogon jest zwijany modulo długość wycinka, więc pętla ma dokładnie długość zakresu i zachowuje wybrzmienie; ogon dłuższy niż 16 s jest wycinany z fade-outem, a przy `from > 0` pre-roll służy tylko poprawnemu wejściu w pierwszy przebieg. Szczyt bufora jest normalizowany do 0,98, jeśli przekracza jedynkę.
- Kolejne Play i seek korzystają z gotowego bufora (cache ograniczony liczbą wpisów i pamięcią, unieważniany przy zmianie planu/CPM/zakresu/workspace'u). W trybie bufora nie działa żywy scheduler, catch-up ani rekonstrukcja historii ogonów — pozycja jest kursorem w buforze, więc seek w przód i w tył jest natychmiastowy i nie odpytuje patternu. Zmiana samej prędkości, kierunku, trybu, ziarna lub gęstości działa w trakcie gry bez ponownego renderu; zmiana zakresu/„cały track kontra wycinek” zatrzymuje odtwarzanie i wymaga kolejnego Play.
- Tryby przekształceń: **Taśma (varispeed)** zmienia tempo i wysokość razem (`0,25–2×`), **Time-stretch** zachowuje wysokość przez WSOLA (ziarno 60 ms, nakładanie 4, korelacja ±10 ms; `0,5–2×`), a **Granulacja** buduje dźwięk z ziaren OLA (ziarno 20–120 ms, gęstość/nakładanie 2–8, deterministyczny rozrzut pozycji). **Wstecz** czyta bufor i ziarna w odwrotnym kierunku, więc przy pętli ogon i początek wycinka są odtwarzane w odwrotnej kolejności.
- W trybie bufora **Start / szukaj** i seek na timeline są przycinane do zakresu, a wycinek jest zaznaczony na timeline. `PlayerBar` pokazuje badge `bufor` z trybem, prędkością i kierunkiem oraz etykietę **Renderuję bufor...** podczas pierwszego renderu. Błąd renderu/workletu kończy się komunikatem i brakiem dźwięku — wystarczy wyłączyć tryb bufora, żeby wrócić do live.
- Scrub nadal korzysta z suchych wycinków zdarzeń z żywego patternu. Rozpoczęcie scrubu w trakcie gry z bufora zatrzymuje głos bufora, a po zakończeniu/anulowaniu gestu przywraca odtwarzanie z tego samego bufora. Ustawienia bufora są ulotne: nie trafiają do `.track.yaml` ani workspace'u i znikają po zmianie tracka/odświeżeniu.

## Stack

- React + Vite + TypeScript
- CodeMirror 6 (edycja kodu)
- Moduły Strudel: `@strudel/core`, `@strudel/webaudio`, `@strudel/transpiler`, `@strudel/mini`, `@strudel/tonal`, `@strudel/edo`, `@strudel/soundfonts`
- `js-yaml` + własny podział frontmattera
- File System Access API + IndexedDB (`idb-keyval`) do zapamiętania wybranego folderu
- Vitest + Testing Library

## Dźwięki

Przy starcie silnik rejestruje syntezatory, brzmienia ZZFX, instrumenty General MIDI (`gm_*`) oraz ładuje domyślne paczki sampli Strudela (drum machines, piano, Dirt-Samples, vcsl, mridangam, uzu-drumkit) z sieci. Pojedyncze nieudane pobrania nie blokują odsłuchu — trafiają jako ostrzeżenia do konsoli.

## Ograniczenia MVP

- Tylko Chromium (brak fallbacku dla Firefoksa/Safari).
- Brak automatycznego przewijania timeline'u za playheadem oraz dokładnej fazy modulacji syntezatorów przy retriggerze. Scrub pozostaje suchy i nie rekonstruuje pamięci ogonów delay/reverb; nie używa też renderu buforowego (brak tape-style scratchu). Odsłuch z bufora jest ograniczony do 120 s, a time-stretch/granulacja są eksperymentalne jakościowo i nie służą do eksportu. Brak overrides per blok/sekcja (gain, mute/solo, efekty), miksera i eksportu audio. Pozycje klipów są całkowitoliczbowe (bez ułamkowych przesunięć i swingu).
- Brak automatycznej propagacji zmiany `id`/usunięcia bloku do tracków — wiszące referencje są pokazywane jako brakujące bloki.
- Domyślne brzmienia i sample wymagają internetu (soundfonty `gm_*` dociągają pliki przy pierwszym użyciu); pełny offline nie jest jeszcze obsługiwany.
- Brak integracji z Gitem w UI — pliki commitujesz sam.

Plany i notatki znajdują się w `doc/`.
