# Plan 02 — Składanie tracków z bloków

## Cel

Dodanie do biblioteki możliwości składania zapisanych bloków w tracki: sekwencyjny arrangement z wieloma blokami granymi równocześnie w ramach sekcji, zapisany jako plik w workspace i odtwarzany przez ten sam silnik audio.

Zakres MVP: tworzenie, edycja, zapis, usuwanie i odsłuch tracków. Bez timeline'u z dowolnym pozycjonowaniem klipów, miksera i eksportu audio.

## Decyzje

- **Forma tracka:** osobny plik `tracks/<id>.track.yaml` — czysty YAML (bez bloku kodu), referencjonuje bloki po `id` i nie duplikuje ich kodu. Zmiana bloku automatycznie wpływa na tracki, które go używają.
- **Model arrangementu:** sekwencyjna lista sekcji. W ramach sekcji wszystkie wskazane bloki grają równocześnie (`stack`), a sekcje następują po sobie (`arrange`). Długość sekcji podajemy w cyklach (przy 4/4 jeden cykl = jeden takt).
- **Tempo:** `cpm` tracka jest źródłem prawdy tempa całego arrangementu i nadpisuje tempo pojedynczych bloków; wszystkie bloki grają zsynchronizowane od cyklu 0.
- **Brak duplikacji kodu:** track przechowuje wyłącznie referencje `block id`. Brakujące bloki są pokazywane jako problem w edytorze i blokują odsłuch z czytelnym błędem.
- **Format pliku:** `js-yaml` + własny parser/serializer, tak jak dla bloków. Nieznane pola są zachowywane przy zapisie.
- **Źródło prawdy i zapis:** jak w blokach — pliki w wybranym folderze, ręczne wersjonowanie Gitem, File System Access API.
- **Odtwarzanie:** ten sam `AudioEngine`, ten sam `PlayerBar`; w danej chwili gra najwyżej jeden blok albo jeden track.
- **Zmiany w blokach:** track gra aktualną zapisaną wersję bloków z workspace; niezapisane zmiany w edytorze bloku nie są brane pod uwagę.

## Format tracka

Plik `tracks/<id>.track.yaml`:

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

Zasady:

- `id` — slug, unikalny, równy nazwie pliku (`<id>.track.yaml`); zmiana `id` oznacza rename pliku.
- Pola wymagane: `id`, `name`, `cpm`, `sections` (co najmniej jedna sekcja). Opcjonalne: `name` sekcji.
- `sections[].length` — dodatnia liczba całkowita cykli; `sections[].blocks` — lista id bloków grających równocześnie w tej sekcji (może być pusta = cisza).
- Duplikaty tego samego bloku w jednej sekcji są błędem walidacji; ten sam blok może być użyty w wielu sekcjach.
- Brakujący blok nie psuje parsowania tracka — jest oznaczany na liście/edycji jako problem i blokuje odsłuch.
- Błędne pliki w `tracks/` trafiają do `issues` (analogicznie do `blocks/`) i nie blokują reszty workspace.

## Kompilacja i odsłuch

Preferowane podejście: skompilować każdy użyty blok do obiektu `Pattern` osobno, a następnie złożyć arrangement na obiektach wzorców:

1. Silnik ustawia tempo tracka (`setcps(cpm / 60)`).
2. Dla każdego użytego bloku kod jest transpilowany i ewaluowany bez autostartu (nowa funkcja w `runtime.ts`, niezastępująca aktywnego patternu w trakcie kompilacji).
3. Dla każdej sekcji budujemy `stack(...patterns)` bloków obecnych w sekcji.
4. Całość składamy przez `arrange([length, sectionPattern], ...)` i ustawiamy jako aktywny pattern, startując od początku.
5. Błąd w którymkolwiek bloku przerywa start tracka i zwraca błąd z nazwą/id bloku; aktywny wcześniej dźwięk zostaje zatrzymany.

Alternatywa do sprawdzenia w spike'u: wygenerowanie jednego skryptu z opakowanymi wyrażeniami bloków i pojedyncza ewaluacja. Wybieramy wariant, który daje lepsze komunikaty błędów i czyste przełączanie blok/track.

Uwagi:

- Track zapętla się po przejściu całego arrangementu; zatrzymanie przez Stop.
- Przełączenie blok → track, track → blok, track → track zatrzymuje poprzedni pattern i startuje nowy od początku.
- Błędy walidacji (brak bloków, brak `cpm`, zły `length`) blokują odsłuch analogicznie do błędów składni w bloku.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/track.ts` | Typ `Track`/`TrackSection`, `parseTrack`, `serializeTrack`, `validateTrackForSave`, `trackFileName`, `parseTrackIdFromFileName`, `resolveTrackCpm`, walidacja referencji |
| `src/audio/runtime.ts` | `evaluatePattern(code)` (transpilacja/ewaluacja do `Pattern` bez autostartu) i `setPattern(pattern)` |
| `src/audio/engine.ts` | `playTrack(track, blocks)` — kompilacja sekcji, `setcps`, start, obsługa błędów |
| `src/storage/workspace.ts` | `TrackListing`, `listTracks`, `writeTrack`, `deleteTrack` w interfejsie `Workspace` |
| `src/storage/fsAccess.ts` | Obsługa katalogu `tracks/` (odczyt, zapis, rename, usuwanie) i `issues` |
| `src/storage/memory.ts` | Implementacja tracków do testów |
| `src/ui/TrackList.tsx` | Lista tracków, wyszukiwanie, tworzenie, odtwarzanie |
| `src/ui/TrackEditor.tsx` | Metadane tracka, edycja sekcji, wybór bloków, walidacja, zapis/usuwanie |
| `src/App.tsx` | Przełącznik Bloki/Tracki, stan edycji tracka, odtwarzanie tracków, dirty-state |
| `src/ui/PlayerBar.tsx` / `src/ui/types.ts` | Stan odtwarzania rozszerzony o rodzaj (`block`/`track`) i źródło |

Nowe zależności nie są potrzebne — arrangement opieramy na `arrange` i `stack` z `@strudel/core`, a edytor sekcji budujemy na zwykłych komponentach React.

## UI

- Przełącznik trybu w sidebarze/topbarze: **Bloki** / **Tracki**.
- Lista tracków: nazwa, liczba sekcji, łączna długość w cyklach, przycisk Play/Stop, tworzenie nowego tracka z szablonu.
- Edytor tracka:
  - metadane: nazwa, id (nazwa pliku), cpm;
  - sekcje w kolejności: nazwa, długość w cyklach, wybór bloków z listy dostępnych bloków (checkboxy), dodawanie/usuwanie/duplikowanie sekcji, przesuwanie góra/dół;
  - podsumowanie łącznej długości i ostrzeżenia o brakujących blokach;
  - Zapisz / Porzuć zmiany / Usuń z potwierdzeniem, znacznik niezapisanych zmian i blokada wyjścia (jak w edytorze bloku).
- PlayerBar pokazuje, czy gra blok, czy track, i pozwala zatrzymać odtwarzanie.

## Etapy

- [x] **1. Spike audio** — sprawdzić ewaluację pojedynczych bloków do `Pattern` bez autostartu, składanie `stack` + `arrange`, start z `setcps`, synchronizację bloków i czyste przełączanie w headless Chromium. Wynik i wybór wariantu (osobne `Pattern` vs generowany skrypt) zapisać tutaj.
- [x] **2. Format tracka** — typy, parser, serializer, walidacja, `slugify`/`uniqueTrackId`, testy round-trip, nieznane pola, brak wymaganych pól, błędne sekcje.
- [x] **3. Workspace** — rozszerzenie interfejsu i implementacji in-memory + FS o `tracks/` z testami; zachowanie istniejących testów bloków.
- [x] **4. Odsłuch tracka** — `evaluatePattern`/`setPattern` w runtime, `playTrack` w silniku, obsługa błędów bloków i walidacji, integracja ze stanem playera.
- [x] **5. UI listy tracków** — tryb Bloki/Tracki, lista, tworzenie, wybór, Play/Stop.
- [x] **6. Edytor tracka** — metadane, edycja sekcji i doboru bloków, walidacja, zapis/rename/delete, dirty-state i potwierdzenia.
- [x] **7. Dokończenie** — aktualizacja README (format tracka, składanie, ograniczenia), testy UI, zielone `pnpm test`, `pnpm lint`, `pnpm build`, ręczny smoke test w Chromium.

### Wynik spike'u audio

- Wybrany wariant: osobne ewaluowanie każdego bloku do `Pattern` (`evaluate(code, transpiler)` z `@strudel/core`), a potem `stack(...patterns)` per sekcja i `arrange([length, sectionPattern], ...)`. Dzięki temu błąd wskazuje konkretny blok, a edytor bloku zachowuje poprawne numery linii.
- `runtime.ts` dokłada `evaluatePattern`, `arrangePattern` i `playPattern`; `evaluatePattern` nie dotyka aktywnego patternu i waliduje, że kod zwraca `Pattern` (`isPattern`).
- `engine.playTrack` ustawia `setcps(cpm / 60)`, ewaluuje unikalne bloki i startuje złożony arrangement; sekcja bez bloków to `silence`.
- Spike w Node potwierdził, że `note("c3 e3")` i `s("bd sd")` składają się przez `stack`/`arrange` i zwracają poprawne hapki dla cykli 0..3; błąd składni jest zwracany z poprawną pozycją. Testy jednostkowe silnika pokrywają plan, błąd bloku i przerwanie kompilacji przez Stop.

## Kryteria ukończenia

- Można stworzyć track, dodać kilka sekcji z blokami, zapisać go do `tracks/<id>.track.yaml`, ponownie otworzyć i usunąć.
- Odsłuch tracka gra sekcje po kolei, bloki w sekcji równocześnie i zsynchronizowanie, z tempem tracka; Stop i przełączanie z blokami działa czysto.
- Brakujące bloki i błędne pliki są widoczne jako problemy, a nie wywalają aplikacji.
- Parser, walidacja, workspace i kompilacja arrangementu mają testy; `pnpm lint` i `pnpm build` przechodzą.

## Ryzyka i otwarte kwestie

- **Ewaluacja bloków do `Pattern`** — `@strudel/webaudio`/repl może nie udostępniać czystej ścieżki bez podmiany aktywnego patternu; spike w etapie 1 rozstrzyga, czy potrzebny jest wrapper na `transpiler` + `evaluate`, czy generowany skrypt.
- **Błędy i lokalizacje** — przy osobnej ewaluacji trzeba pilnować mapowania błędów na konkretny blok; przy generowanym skrypcie numery linii nie będą zgodne z edytorem bloku.
- **Rename/delete bloku** — tracki referencjonują id, więc zmiana id lub usunięcie bloku zostawia wiszące referencje; w MVP pokazujemy je jako problem (automatyczna propagacja rename'u poza zakresem).
- **Długość i pętla** — arrangement zapętla się po ostatniej sekcji; brak znacznika końca utworu i pozycji odtwarzania w UI.
- **Wydajność** — przy wielu blokach każdy jest ewaluowany przy starcie tracka; wyniki warto cache'ować w obrębie sesji, jeśli okaże się to odczuwalne.

## Poza zakresem (kolejny backlog)

- Timeline z dowolnym startem/stopem klipów (`seqPLoop`) i nakładaniem sekcji
- Override'y per sekcja/blok (gain, mute/solo, transpose, efekty)
- Pozycja odtwarzania i podświetlanie aktywnej sekcji w UI
- Eksport tracka do JSON/audio i eksport biblioteki
- Automatyczna propagacja rename/delete bloków do tracków
- Mikser, automatyzacja parametrów, wersjonowanie tracka
