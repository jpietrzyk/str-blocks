# Pomysł

Jakiego formatu użyć żeby trzymać fajne bloki z patternami strudel.

Bo chciałbym sobie zrobić appkę gdzie trzymam fajny pattern (albo jakiś niezależny fragment kodu tracka strudel) jako blok. I taki blok musi być odsłuchiwalny. I mieć swobodę poskładania takich kilku bloków w tracka. Na jakim stacku sobie coś takiego zaimplementować? Tak żeby było przenośne, baza danych wersjonowana.

## Sposoby Implementacji

Najlepsze podejście to **rozdzielić format pliku/bloku od jego wersjonowania**: trzymaj każdy blok jako **plik tekstowy z frontmatterem (np. Markdown + YAML albo czysty JSON/YAML z polem `code`)**, a wersjonowanie i przenośność daj Gitowi (lub repozytorium Git z lokalnym indeksem SQLite). Dla Strudela to szczególnie naturalne, bo sam pattern jest kodem JS/mini-notation, więc binarne formaty czy „ciężkie” bazy tylko utrudniają diffy i odsłuch.

## 1. Jaki format dla pojedynczego bloku?

Wybierz **jeden z dwóch** wariantów (oba są w pełni przenośne, czytelne w `git diff` i łatwe do parsowania w appce):
### Wariant A: `.strudel.md` (YAML frontmatter + blok kodu) — *polecany do biblioteki bloków*

Świetny, jeśli chcesz też notatki, tagi i „przepis” na brzmienie.

```markdown
---
id: bass-acid-01
name: Acid 303 Saw
role: bass
bars: 2
bpm_hint: 132
scale: f:minor
tags: [acid, resonant, loop]
samples: [gm_synth_bass_1]
---
```js
note("f1 f1 <g#1 ab1> f1")
  .s("sawtooth")
  .lpf(sine.range(300, 2400).slow(4))
  .lpq(10)

```


```

### Wariant B: `.json` (lub `.yaml`) — *polecany do składania tracków i eksportu*
Lepszy, jeśli blok ma zawierać też parametry aranżacyjne (np. mute/solo, offset, modyfikatory na poziomie sceny).

```json
{
  "schemaVersion": 1,
  "id": "drums-break-02",
  "role": "drums",
  "bars": 4,
  "code": "s(\"bd*2, [~ sd], hh*8\").bank(\"RolandTR909\")",
  "overrides": { "gain": 0.9 }
}

```

### Format „tracka” (kompozycji z bloków)

Trzymaj osobny plik (np. `tracks/set-01.track.yaml`), który **nie duplikuje kodu**, tylko referencjonuje bloki po `id` (albo `id@commit` / `version`):

```yaml
bpm: 130
swing: 0.08
arrangement:
  - bar: 1
    length: 8
    blocks: [drums-break-02, bass-acid-01]
  - bar: 9
    length: 4
    blocks: [drums-break-02]
    patches:
      bass-acid-01: ".hpf(180)"

```

## 2. Wersjonowanie i przenośność (baza danych)

Zamiast „wersjonowanej bazy binarnej” zrób **Git-first + cache/indeks**:

* **Źródło prawdy (portable + wersjonowane):** katalog w Gitcie (`blocks/`, `tracks/`, `samples-manifest.json`). Masz pełną historię zmian, branchowanie wariacji patternu, `git diff` i zero lock-inu.
* **Szybkie wyszukiwanie / UI:** lokalny **SQLite** (generowany z repo przy starcie/watcherze — trzymany w `.gitignore`, albo commitowany tylko jako snapshot, jeśli chcesz).
* **Jeśli jednak zależy Ci na bazie jako głównym magazynie:** Dolt (SQL z Gitową semantyką) albo SQLite + tabela `block_revisions` — ale w praktyce dla kodu Strudela **Git + pliki** wygrywa prostotą i ergonomią.

## 3. Jak zrobić, żeby blok był odsłuchiwalny i składalny w tracka?

W Strudelu kluczowe jest to, że **kod w bloku powinien zwracać pattern (nie odpalać globalnych efektów po cichu)**, żeby dało się go:

1. **Odsłuchać solo** (opakowując w runner podglądu),
2. **Złożyć z innymi blokami** przez `stack(...)`, `cat(...)` / `arrange(...)` albo harmonizację/transpozycję.

Prosta konwencja dla bloków:

* Traktuj treść bloku jako ciało wyrażenia (albo funkcję `(ctx) => pattern`), np. `ctx` może podawać `cps` / `bpm` / `scale`, a appka składa finalny skrypt:
* **Tryb podglądu bloku:** bierze `block.code`, ewentualnie nakłada lokalny `lpf`/`gain` z suwaków w UI i puszcza przez audio engine.
* **Tryb tracka:** grupuje bloki po odcinkach (np. sekcjach/taktach), dla każdego bloku robi `stack` warstw, a sekcje łączy sekwencyjnie (np. `arrange` / `cat` z odpowiednimi długościami).

## 4. Na jakim stacku to zaimplementować?

Najbardziej naturalny i bezbolesny wybór to **TypeScript w przeglądarce (lub Tauri/Electron jeśli chcesz pełny dostęp do dysku i sampli lokalnych)**:

| Warstwa | Rekomendacja | Dlaczego |
| --- | --- | --- |
| **Frontend / UI** | **React + Vite + Tailwind** (albo SvelteKit) | Szybki edytor bloków, timeline/arrangement grid, suwaki podglądu |
| **Edytor kodu** | **CodeMirror 6** | Lekki, łatwe podświetlanie i skróty do szybkiego „tweakowania” patternu |
| **Audio / Strudel** | Paczki `@strudel/*` (Web Audio API) | Natywny odsłuch w browserze bez latencji sieciowej |
| **Pulpit / pliki (opcjonalnie)** | **Tauri** (Rust) | Bezpośredni zapis `.strudel.md` na dysk + wywołania `git` (status, commit, diff) |
| **Indeks lokalny (opcjonalnie)** | **SQLite** (np. `sql.js` w webie lub natywnie w Tauri) | Szybkie filtrowanie po tagach/roli/skali bez skanowania setek plików |

### Dwie pułapki, które warto ogarnąć od razu

1. **Zależności zewnętrzne (sample, banki, URL-e):** sam tekst patternu nie gwarantuje przenośności, jeśli ciągnie losowe sample z sieci. Trzymaj w repo listę użytych banków/sampli albo lokalny folder z paczką (i weryfikuj przy odtwarzaniu).
2. **Kontekst czasu i reset stanu:** przy przełączaniu „odsłuch bloku → odsłuch tracka” pilnuj czystego `stop`/re-eval i spójnego `cps` (BPM), żeby bloki nie rozjeżdżały się fazowo.
