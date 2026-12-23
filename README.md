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
  - name: Intro
    length: 4
    blocks:
      - drums-break-02
      - bass-acid-01
  - name: Przerwa
    length: 2
    blocks: []
  - name: Drop
    length: 8
    blocks:
      - drums-break-02
      - bass-acid-01
      - lead-arp-01
```

- Track referencjonuje bloki po `id` i nie duplikuje ich kodu — odtwarzana jest aktualna zapisana wersja bloku z workspace.
- Sekcje grają po kolei; bloki w jednej sekcji grają równocześnie (`stack`), a sekcje są składane przez `arrange`.
- `length` to długość sekcji w cyklach (przy 4/4 jeden cykl = jeden takt). Pusta lista `blocks` oznacza ciszę.
- `cpm` tracka jest źródłem prawdy tempa i nadpisuje tempo pojedynczych bloków.
- `id` jest równy nazwie pliku; zmiana `id` zmienia nazwę pliku. Nieznane pola są zachowywane.
- Brakujące bloki są pokazywane jako problem w edytorze i blokują odsłuch tracka.
- Track zapętla się po przejściu wszystkich sekcji; zatrzymuje go przycisk Stop.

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
- Brak timeline'u z dowolnym pozycjonowaniem klipów, overrides per blok/sekcja (gain, mute/solo, efekty) i eksportu audio.
- Brak automatycznej propagacji zmiany `id`/usunięcia bloku do tracków — wiszące referencje są pokazywane jako brakujące bloki.
- Domyślne brzmienia i sample wymagają internetu (soundfonty `gm_*` dociągają pliki przy pierwszym użyciu); pełny offline nie jest jeszcze obsługiwany.
- Brak integracji z Gitem w UI — pliki commitujesz sam.

Plany i notatki znajdują się w `doc/`.
