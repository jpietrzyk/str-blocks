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
- Jeśli w chwili seeku trwa długie zdarzenie rozpoczęte wcześniej (np. `s("bd").slow(4)`), nie dostanie ono ponownego onsetu — dźwięk pojawi się od następnego ataku. To ograniczenie modelu patternów Strudela.
- Zmiana CPM, startu/długości klipu lub listy bloków w trakcie odtwarzania z edytora zatrzymuje grę, żeby playhead i podświetlanie odpowiadały faktycznie granemu planowi. Zmiana nazwy lub `id` nie zatrzymuje odtwarzania.

### Scrubowanie i odsłuch „scratch”

- Uchwyt przy playheadzie lub znaczniku startu można przeciągnąć, żeby odsłuchać pozycję pod kursorem. Na linijce i pustym torze gest staje się scrubem po przesunięciu o około 4 px; krótkie kliknięcie nadal tylko ustawia start albo wykonuje seek.
- Odsłuch „scratch” działa na zdarzeniach: ruch kursora w przód i w tył wyzwala krótkie, suche wycinki onsetów, które właśnie przekraczamy. To nie jest odtwarzanie wstecz, zmiana prędkości ani render wycinka audio — długie zdarzenie nie jest odtwarzane od środka, a kursor nieruchomy nie generuje dźwięku. Zaczepienie uchwytu odtwarza od razu ostatni onset z pół cyklu przed kursorem.
- Podczas przeciągania track jest wyciszany, a powtarzane ruchy trafiają do osobnej magistrali scratch. Po zwolnieniu gestu grający track wznawia odtwarzanie od zaokrąglonego cyklu, a zatrzymany track tylko ustawia nowy cel startu. `Esc`, `pointercancel` i utrata capture anulują gest; grający track wraca wtedy do pozycji sprzed przeciągania.
- Pierwszy scrub tracka, którego bloki nie były jeszcze skompilowane, może chwilę potrwać — pasek odtwarzacza pokazuje wtedy **Przygotowuję odsłuch...**. Podobnie pierwsze użycie niezaładowanego sampla może zostać pominięte, dopóki plik się nie wczyta.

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
- Brak automatycznego przewijania timeline'u za playheadem, retriggerowania długich zdarzeń rozpoczętych przed pozycją seeku, tape-style varispeed/time-stretch oraz odtwarzania zdarzeń od środka w scrubie. Brak overrides per blok/sekcja (gain, mute/solo, efekty), miksera i eksportu audio. Pozycje klipów są całkowitoliczbowe (bez ułamkowych przesunięć i swingu).
- Brak automatycznej propagacji zmiany `id`/usunięcia bloku do tracków — wiszące referencje są pokazywane jako brakujące bloki.
- Domyślne brzmienia i sample wymagają internetu (soundfonty `gm_*` dociągają pliki przy pierwszym użyciu); pełny offline nie jest jeszcze obsługiwany.
- Brak integracji z Gitem w UI — pliki commitujesz sam.

Plany i notatki znajdują się w `doc/`.
