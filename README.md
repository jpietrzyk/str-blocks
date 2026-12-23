# str-blocks

Prosta przeglądarkowa biblioteka bloków kodu Strudel z odsłuchem solo. Bloki zapisują się jako pliki `.strudel.md` w lokalnym folderze (podkatalog `blocks/`), który możesz wersjonować Gitem.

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

Po otwarciu aplikacji wybierz folder roboczy. Aplikacja czyta i zapisuje bloki w `blocks/<id>.strudel.md`, a katalog `blocks/` tworzy przy pierwszym zapisie.

## Format bloku

````markdown
---
id: bass-acid-01
name: Acid 303 Saw
role: bass
tags: [acid, loop]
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
- `name` — wymagane; `role`, `tags`, `bpm_hint` — opcjonalne. Nieznane pola frontmattera są zachowywane.
- Kod bloku to wyrażenie zwracające `Pattern` — bez `.play()` i bez `setcps()`. Aplikacja przy odsłuchu sama zatrzymuje poprzedni pattern, ustawia tempo z `bpm_hint` i ewaluuje kod.
- Błędne pliki nie blokują biblioteki — są pokazywane jako problemy na liście.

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
- Brak składania tracków/arrangementu — to kolejny etap.
- Domyślne brzmienia i sample wymagają internetu (soundfonty `gm_*` dociągają pliki przy pierwszym użyciu); pełny offline nie jest jeszcze obsługiwany.
- Brak integracji z Gitem w UI — pliki commitujesz sam.

Plany i notatki znajdują się w `doc/`.
