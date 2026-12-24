# Plan 09 — Pozycje i offsety w tracku, overrides per klip/blok, mikser i eksport audio

## Cel

Domknąć arrangement tracka jako zapisywalny, miksowalny i eksportowalny materiał: klipy mogą stać na ułamkowych pozycjach i startować z offsetem fazy, pojedyncze bloki mogą mieć własny offset i nadpisania miksu, track ma zapisany mikser per blok z magistralą master, a bieżący miks można wyeksportować do pliku WAV bez utraty overrides, efektów i ogonów.

Zakres MVP: ułamkowe pozycje/długości klipów i offsety fazy zapisywane w `.track.yaml`, overrides `gain`/`pan`/`mute`/`solo`/`room`/`delay` na poziomie kanału bloku, klipu i bloku, mikser z masterem działający na żywo, wspólne stosowanie miksu w live/buforze/eksporcie/catch-upie/ogonach oraz eksport pełnego miksu do WAV (cały track albo wycinek, opcjonalny ogon, 16/24-bit PCM lub 32-bit float, opcjonalna normalizacja). Poza zakresem: automatyzacja parametrów, prawdziwe magistrale busowe, inne formaty plików i eksport stemów.

## Decyzje

- **Pozycje i offsety są częścią aranżacji, nie transportu:** w tracku zapisujemy `start`/`length` klipu, `offset` klipu i `offset` bloku w klipie oraz mikser i overrides. Bieżąca pozycja odtwarzania, start/seek, ustawienia bufora i historia nie trafiają do pliku. Transport nadal jest ulotny, a zapis tracka nie zmienia się w zapis sesji.
- **Ułamkowe cykle na jednej, kanonicznej reprezentacji:** `start`, `length` i `offset` są skończonymi liczbami w cyklach, zaokrąglanymi do 6 miejsc po przecinku. `start >= 0`, `length > 0`, `offset >= 0`; stare tracki z liczbami całkowitymi czytają się bez zmian. Do składania patternu liczby są zamieniane na dokładne `Fraction` (licznik/mianownik po redukcji), żeby `compress`/`early` nie dryfowały na granicach. UI przeciąga i wpisuje wartości z siatką `1/16` cyklu, a z `Alt` z drobniejszą siatką `1/48` (triole); walidacja nie wymusza siatki, więc zapisany swing/offset może być dowolną liczbą do 6 miejsc.
- **Offset to faza, `start` to pozycja:** `offset` klipu i `offset` bloku mówią, od którego cyklu wzorca zaczyna dźwięk w chwili startu klipu (`faza = offset_klipu + offset_bloku`). Offset nie przesuwa klipu na osi i nie skraca jego okna; do przesunięcia w czasie służy `start`. Wzorzec nadal powtarza się w naturalnym tempie i jest przycinany do `[start, start + length)`.
- **Jeden format bloków w klipie, zgodny wstecz:** wpis `blocks` to nadal string `id`, dopóki blok nie ma offsetu ani overrides; w przeciwnym razie obiekt `{ id, offset?, overrides? }`. Dzięki temu proste tracki zostają czytelne, a parser przyjmuje oba warianty. Duplikat tego samego bloku w klipie nadal jest błędem. Nieznane pola tracka, klipu, wpisu bloku, overrides i miksera są zachowywane.
- **Kanał miksera = blok, override = wystąpienie:** mikser ma jeden kanał na każdy unikatowy blok użyty w trackie (plus `master`) i jest wspólny dla wszystkich klipów z tym blokiem. Override klipu dotyczy wszystkich bloków w tym klipie, a override bloku tylko tego wystąpienia. Kolejność nakładania: kanał → override klipu → override bloku; najbardziej szczegółowa wartość wygrywa, z wyjątkiem `gain`, który się mnoży.
- **Miks jest warstwą wartości zdarzeń, nie grafem busów:** `gain`, `pan`, `mute`, `solo`, `room` i `delay` są nakładane na wartości hapów przed `superdough` przez wspólną, czystą funkcję. To daje ten sam wynik w live, buforze, eksporcie, catch-upie i ogonach bez budowania osobnych magistral per blok. `room`/`delay` są wysyłkami nadpisywanymi, nie dodawanymi; brak wartości w override oznacza „dziedzicz z niższej warstwy”, a jawne `0` wyłącza wysyłkę. `master` jest osobnym końcowym stopniem wzmocnienia (live: węzeł gain na wyjściu; offline: skala po zmiksowaniu), żeby obejmował też ogony i nie był mnożony drugi raz w buforze.
- **Mute/solo dla nowych zdarzeń:** `mute` i `solo` działają na poziomie wystąpień (po rozwiązaniu warstw). Jeśli jakiekolwiek niezmutowane wystąpienie ma `solo`, słyszalne są tylko takie wystąpienia; `mute` zawsze wygrywa z `solo`. Zmiana miksu w trakcie gry działa od następnego zapytania schedulera i nie reevaluuje bloków ani nie restartuje transportu; dźwięki już wybrzmiewające (release, echo, pogłos) nie są ucinane. Eksport od początku i seek od środka liczą miks od razu dla całego wycinka.
- **Live mix przez mutowalny snapshot, bez rekompilacji:** `timelinePattern` opakowuje każdy blok wrapperem, który przy każdym zapytaniu czyta aktualny efektywny miks wystąpienia z runtime. Engine aktualizuje snapshot metodą runtime; zmiana samego miksu/overrides nie unieważnia skompilowanej sesji ani nie zatrzymuje live. Zmiana `start`/`length`/`offset`/listy bloków/CPM nadal zatrzymuje grę jak dotychczas. W trybie bufora miks jest wypieczony w buforze, więc jego zmiana zatrzymuje odsłuch bufora, unieważnia cache i wymaga ponownego Play.
- **Eksport to jednoprzebiegowy pełny miks, nie pętla:** render offline używa tych samych zdarzeń i overrides co live, ale bez zwijania ogona modulo długość i bez automatycznej normalizacji bufora. Zakres `[from, to)` daje dokładnie `(to - from) / cps` sekund plus opcjonalny ogon do 16 s (przycięty do ciszy z fade-outem). Przy `from > 0` używamy pre-rollu i historii jak w planie 08 tylko po to, żeby poprawnie wejść w wycinek; pre-roll nie trafia do pliku. Zdarzenia przechodzące przez `to` są przycinane do `to` z naturalnym release/ogonem.
- **WAV bez nowych zależności:** czysty enkoder `RIFF/WAVE` w TypeScript obsługuje stereo PCM 16-bit, PCM 24-bit i float 32-bit, w częstotliwości próbkowania żywego kontekstu audio (bez resamplingu). Domyślnie brak normalizacji; opcjonalnie szczyt jest skalowany do -1 dBFS. PCM przy przekroczeniu zakresu jest przycinany z ostrzeżeniem, float zachowuje wartości ponad 1. Eksport zatrzymuje bieżące odtwarzanie/scrub i jest anulowalny tokenem; nie ma eksportu w tle ani procentowego postępu.
- **Jawne limity i brak cichych fallbacków:** eksport ma osobny limit czasu (`EXPORT_MAX_SECONDS`, startowo 300 s łącznie ze źródłem i ogonem) i liczby zdarzeń (`EXPORT_MAX_EVENTS`, startowo 8192). Przekroczenie limitu, błędny zakres, brak kontekstu audio, błąd renderu lub anulowanie kończą się komunikatem i brakiem pliku. Limity bufora (120 s, 2048 zdarzeń) zostają bez zmian; zakresy ułamkowe są obsługiwane także w buforze i seeku.

## Format tracka i semantyka

Przykład zapisu z ułamkową pozycją, offsetem, overrides i mikserem:

```yaml
id: set-03
name: Set 03
cpm: 32
mixer:
  master:
    gain: 0.9
  channels:
    drums-break-02:
      gain: 0.8
      pan: -0.1
      room: 0.15
sections:
  - name: Intro
    start: 0
    length: 4
    blocks:
      - drums-break-02
  - name: Groove
    start: 4.5
    length: 7.5
    offset: 0.25
    overrides:
      gain: 0.9
      room: 0.2
    blocks:
      - id: drums-break-02
        offset: 0.5
        overrides:
          gain: 0.8
      - id: bass-acid-01
        overrides:
          solo: true
```

Zasady:

- `start` — nieujemna skończona liczba cykli; brak nadal oznacza koniec poprzedniej sekcji.
- `length` — dodatnia skończona liczba cykli; `end = start + length`, `total = max(end)` jest dodatnią skończoną liczbą. Pętla i granice klipów działają dla ułamkowego `total`.
- `offset` klipu i bloku — nieujemna skończona liczba cykli (domyślnie `0`). Phase startowa bloku w klipie to `clip.offset + block.offset`; offset jest dodawany do fazy wzorca przy starcie klipu, nie do pozycji na timelineie.
- `overrides` klipu/bloku — obiekt z opcjonalnymi polami `gain` (mnożnik `0..2`), `pan` (`-1..1`), `mute`/`solo` (boolean), `room`/`delay` (`0..1`). Brak pola = dziedziczenie; wartości spoza zakresu lub niefinitne są błędem walidacji.
- `mixer.master.gain` — `0..2`, domyślnie `1`; `mixer.channels[blockId]` — `gain` `0..2` (domyślnie `1`), `mute`/`solo` (domyślnie `false`), opcjonalne `pan`, `room`, `delay`. Kanały dla bloków spoza tracka są zachowywane, ale nie pokazywane w podstawowym widoku.
- Serializer zapisuje `start` i `length` jawnie jak dotychczas, `offset` tylko gdy niezerowy, `overrides` tylko z jawnie ustawionymi polami, wpis bloku jako string gdy nie ma offsetu ani overrides. Pusty/neutralny `mixer` nie jest dopisywany. Stare pliki bez nowych pól serializują się tak jak wcześniej.
- `validateTrackForSave` sprawdza skończoność i zakresy nowych pól, duplikaty bloków (string/obiekt), poprawność id w klipach i kanałach miksera oraz co najmniej jeden blok w trackie. Brakujący blok nadal blokuje odsłuch; kanał dla brakującego bloku nie jest osobnym błędem parsowania.

## Semantyka i matematyka

Nowy, czysty moduł `src/domain/cycles.ts`:

```ts
export const TRACK_CYCLE_PRECISION = 6;
export const TRACK_CYCLE_STEP = 1 / 16;
export const TRACK_GRID_FINE_STEP = 1 / 48;
export const CYCLE_EPSILON = 1e-9;

function normalizeCycle(value: number): number;
function isValidCycle(value: unknown, options: { allowZero: boolean }): boolean;
function cyclesEqual(left: number, right: number): boolean;
function cycleToFraction(value: number): unknown; // `Fraction` z @strudel/core
```

Nowy, czysty moduł `src/domain/mix.ts`:

```ts
export const MIX_GAIN_MIN = 0;
export const MIX_GAIN_MAX = 2;
export const MIX_PAN_MIN = -1;
export const MIX_PAN_MAX = 1;
export const MIX_SEND_MIN = 0;
export const MIX_SEND_MAX = 1;

export interface MixOverrides {
  gain?: number;
  pan?: number;
  mute?: boolean;
  solo?: boolean;
  room?: number;
  delay?: number;
}

export interface MixerChannel {
  gain: number;
  pan?: number;
  mute: boolean;
  solo: boolean;
  room?: number;
  delay?: number;
}

export interface TrackMixer {
  master: { gain: number };
  channels: Record<string, MixerChannel>;
}

export interface EffectiveMix {
  gain: number;
  pan?: number;
  mute: boolean;
  solo: boolean;
  room?: number;
  delay?: number;
  audible: boolean;
}

function resolveEffectiveMix(
  channel: MixerChannel | undefined,
  clip: MixOverrides | undefined,
  block: MixOverrides | undefined,
): EffectiveMix;
function resolveTrackMix(plan: TrackPlaybackPlan): ResolvedTrackMix;
function applyMixToValue(
  value: Record<string, unknown>,
  mix: EffectiveMix,
): Record<string, unknown> | null;
```

Zasady rozwiązania:

- Start od neutralnego kanału: `gain = 1`, `mute = false`, `solo = false`, `pan/room/delay = undefined`. Pola zdefiniowane w klipie nadpisują kanał, a pola zdefiniowane w bloku nadpisują klip. `gain` jest wyjątkiem i iloczynem: `channel.gain * (clip.gain ?? 1) * (block.gain ?? 1)`. Wartość patternu (`value.gain`, domyślnie `1`) jest mnożona przez wynik.
- `pan`, `room`, `delay` są nadpisywane tylko wtedy, gdy któraś warstwa je zdefiniuje; w przeciwnym razie zostaje wartość z kodu bloku. `applyMixToValue` klonuje value, ustawia `gain` (jako iloczyn), opcjonalnie nadpisuje `pan`/`room`/`delay` i nigdy nie mutuje wejścia.
- `mute` i `solo` są rozwiązywane przez ostatnią zdefiniowaną warstwę. `soloActive = occurrences.some(e => e.solo && !e.mute)`; wystąpienie jest słyszalne, gdy `!mute && (!soloActive || solo)`. Wystąpienia niesłyszalne są odfiltrowywane przed schedulowaniem (cisza), a nie tylko wyciszane gainem.
- `resolveTrackMix` zwraca też listę kanałów do UI oraz mapę `occurrenceId → EffectiveMix`; `occurrenceId = "${clipIndex}:${blockId}"` jest stabilne dopóki aranżacja się nie zmienia. `pattern` z overrides jest budowany per wystąpienie, żeby ten sam blok w dwóch klipach mógł mieć różne `offset`/overrides i własne `solo`.
- Wartości neutralne nie mogą zmieniać brzmienia: brak miksera i overrides daje dokładnie dotychczasowe wartości hapów (poza samym opakowaniem), a `gain = 1`, brak `pan`/wysyłek i brak mute/solo są no-opem. Wszystkie transformacje sprawdzają skończoność; `NaN`/`Infinity` z patternu nie trafiają do wyjścia.

Pozycje i transport:

- `src/domain/cycles.ts` jest jedynym miejscem normalizacji cykli: `normalizeCycle` zaokrągla do 6 miejsc i normalizuje `-0`, `isValidCycle` odrzuca niefinitne, ujemne i (dla długości) zerowe wartości po normalizacji, a `cycleToFraction` zamienia kanoniczną liczbę na dokładny `Fraction`. `trackTimelineLength` i wszystkie porównania granic używają tego samego zaokrąglenia oraz `CYCLE_EPSILON`, żeby `stop`/pętla nie wpadały w sąsiedni klip.
- `timelinePattern` komponuje klip z `cycleToFraction(start)`/`cycleToFraction(stop)`/`cycleToFraction(total)`, a fazę przesuwa przez `early(cycleToFraction(offset))` na bloku i/lub klipie. Dla offsetu `0` wynik jest identyczny jak dotychczas. Wartości całkowite przechodzą tę samą ścieżkę bez zmiany zachowania.
- Live seek/start, pole „Start / szukaj”, scrub, zakres bufora i eksport przyjmują ułamkowe cykle z tej samej reprezentacji; `totalLength` nie musi już być liczbą całkowitą. `isValidStartCycle`, walidacja `resolveBufferRenderPlan`, `timelinePattern`, `prepareCatchUp` i `bufferCacheKey` przestają wymagać liczb całkowitych, ale nadal wymagają skończonych wartości i poprawnych granic. Klawiatura na linijce nadal skacze o całkowite cykle, a przeciąganie snapuje do siatki.

Eksport i WAV (`src/domain/export.ts`, `src/audio/wav.ts`):

```ts
export const EXPORT_MAX_SECONDS = 300;
export const EXPORT_MAX_EVENTS = 8192;
export const EXPORT_TAIL_SECONDS = 16;
export const EXPORT_PREROLL_SECONDS = 16;
export const EXPORT_FADE_OUT_SECONDS = 0.05;
export const EXPORT_END_FADE_SECONDS = 0.01;
export const EXPORT_SILENCE_THRESHOLD = 1e-4;
export const EXPORT_NORMALIZE_DB = -1;

export interface ExportRange {
  fromCycle: number;
  toCycle: number;
}

export interface ExportOptions {
  range?: ExportRange;
  includeTail: boolean;
  normalize?: boolean;
}

export type WavEncoding = 'pcm16' | 'pcm24' | 'float32';

function resolveExportPlan(
  range: ExportRange,
  totalLength: number,
  cps: number,
  includeTail: boolean,
): { ok: true; plan: ExportRenderPlan } | { ok: false; error: string };
function normalizeTrackPeak(
  channels: readonly Float32Array[],
  targetPeak: number,
): { peak: number; scale: number };
function exportFileName(trackId: string, range: ExportRange): string;
function encodeWav(
  channels: readonly Float32Array[],
  options: { sampleRate: number; encoding: WavEncoding },
): EncodedWav;
```

- `resolveExportPlan` waliduje `0 ≤ from < to ≤ total`, skończone wartości, `sourceSeconds + tailSeconds ≤ EXPORT_MAX_SECONDS` i zwraca błąd po polsku z limitem. `prerollSeconds = from > 0 ? EXPORT_PREROLL_SECONDS : 0`; `renderStartCycle = max(0, from - prerollSeconds * cps)`; `offlineSeconds = prerollSeconds + sourceSeconds + tailSeconds`. Jeśli `from` jest ułamkowe, pre-roll i start zdarzeń są liczone z tą samą precyzją.
- Po renderze wycinamy `prerollSeconds`, bierzemy `sourceSeconds` i opcjonalnie `tailSeconds`. Przy włączonym ogonie aplikujemy fade-out na końcu horyzontu, a następnie przycinamy końcową ciszę poniżej `EXPORT_SILENCE_THRESHOLD` (zostawiając krótki ogon fade). Bez ogona koniec wycinka dostaje krótki fade-out `EXPORT_END_FADE_SECONDS`, żeby nie klikać. Nie zwijamy ogona i nie normalizujemy automatycznie.
- `normalizeTrackPeak` liczy szczyt wszystkich kanałów; przy włączonej normalizacji silnik skaluje całość do `10^(EXPORT_NORMALIZE_DB/20)` (około `0.891`), a ciszę zostawia bez zmian. Normalizacja jest wykonywana dokładnie raz — przed enkodowaniem — i wynikowy współczynnik trafia do metadanych eksportu. `encodeWav` tylko konwertuje próbki i zwraca bajty, liczbę ramek, szczyt po normalizacji oraz informację o przycięciu PCM. 16/24-bit zapisują mały endian z zaokrągleniem i clampem do zakresu; float32 zapisuje surowe wartości. Nagłówek ma poprawne rozmiary RIFF/data, 2 kanały i `sampleRate` kontekstu.
- `exportFileName` buduje bezpieczną nazwę `"<track-id>-<from>-<to>.wav"` z ułamkami bez separatorów ścieżek; pobieranie przez `Blob`/`URL.createObjectURL` i ukryty link `download`, bez nowych bibliotek.

## Runtime, silnik i przechowywanie

`src/domain/track.ts`:

```ts
export interface TrackClipBlock {
  id: string;
  offset: number;
  overrides: MixOverrides;
  extra: Record<string, unknown>;
}

export interface TrackSection {
  name?: string;
  start: number;
  length: number;
  offset: number;
  overrides: MixOverrides;
  blocks: TrackClipBlock[];
  extra: Record<string, unknown>;
}

export interface TrackPlaybackClipBlock {
  id: string;
  offset: number;
  overrides: MixOverrides;
}

export interface TrackPlaybackClip {
  start: number;
  length: number;
  offset: number;
  overrides: MixOverrides;
  blocks: TrackPlaybackClipBlock[];
}

export interface TrackPlaybackPlan {
  cpm: number;
  blocks: TrackPlaybackBlock[];
  clips: TrackPlaybackClip[];
  totalLength: number;
  mixer: TrackMixer;
}

function trackArrangementSignature(track: Pick<Track, 'cpm' | 'sections'>): string;
function trackMixSignature(track: Pick<Track, 'sections' | 'mixer'>): string;
function trackPlaybackPlanSignature(plan: TrackPlaybackPlan): string;
```

- Parser normalizuje `blocks` do `TrackClipBlock[]`, przyjmując stare stringi i nowe obiekty, waliduje `offset`/`overrides` i buduje domyślny `mixer`. Serializer odtwarza kompaktowy zapis. `buildTrackPlayback` przenosi offsety, overrides i mikser do planu. `trackArrangementSignature` obejmuje CPM, pozycje/offsety/lista bloków i kod bloków, ale celowo pomija pola `overrides`; `trackMixSignature` obejmuje mikser, override klipu i override bloku; `trackPlaybackPlanSignature` obejmuje oba i służy jako klucz cache bufora. Dzięki temu zmiana tylko miksu nie unieważnia skompilowanych bloków, ale unieważnia gotowy bufor.
- `src/domain/playback.ts` i `src/domain/bufferPlayback.ts` dostają wspólne helpery ułamkowych cykli; `resolveBufferRenderPlan`, `clampBufferCycle`, `extrapolateBufferCycle`, `bufferCycleToSeconds` i walidacje startu przestają zaokrąglać do całych cykli. `prepareCatchUp`, `prepareEffectTails` i scrub pracują na tych samych liczbach.

`src/audio/types.ts`:

```ts
export interface PatternClipBlock {
  id: string;
  pattern: unknown;
  offset: number;
  overrides: MixOverrides;
}

export interface PatternClip {
  start: number;
  length: number;
  offset: number;
  overrides: MixOverrides;
  blocks: PatternClipBlock[];
}

export interface TrackMixSnapshot {
  masterGain: number;
  occurrences: Record<string, EffectiveMix>;
}

export interface ExportRenderOptions {
  cps: number;
  fromCycle: number;
  toCycle: number;
  includeTail: boolean;
  masterGain: number;
  isCancelled?: () => boolean;
}

export interface RenderedTrackExport {
  buffer: AudioBuffer;
  sampleRate: number;
  range: ExportRange;
  cps: number;
  sourceSeconds: number;
  tailSeconds: number;
  peak: number;           // po master, przed normalizacją
  normalizedGain: number; // 1, jeśli nie normalizowano
  renderMs: number;
}

interface StrudelRuntime {
  // dotychczasowe metody
  setTrackMix(snapshot: TrackMixSnapshot): void;
  renderTimelineExport(
    pattern: unknown,
    options: ExportRenderOptions,
  ): Promise<RenderedTrackExport | null>;
}
```

`src/audio/runtime.ts`:

- `timelinePattern` buduje dla każdego wystąpienia opakowanie `wrapBlockMix(pattern, occurrenceId, getSnapshot)`: podczas każdego zapytania sprawdza `audible` i transformuje value przez `applyMixToValue`; wrapper nie mutuje hapów ani wejściowych patternów. Kolejność: fazowanie bloku (`early(block.offset)`), wrapper miksu, `stack` bloków, fazowanie klipu (`early(clip.offset)`), `compress(start/stop)` i wspólne `slow(total).restartJoin()`. `offset = 0` i brak overrides mają dawać identyczne hapy jak stary `timelinePattern` (test porównawczy).
- `setTrackMix` podmienia mutowalny snapshot czytany przez wrappery (bez ponownego budowania patternu). Master gain trafia do dedykowanego węzła gain na końcowym wyjściu żywego transportu, przez który przechodzą też syntetyczne ogony historii i scratch; tryb bufora ma master już wypieczony w buforze i nie podwaja go. Snapshot jest aktualizowany przed startem/seekiem i przy każdej zmianie miksu; wywołanie bez aktywnego tracka jest bezpiecznym no-opem.
- Catch-up, historia efektów i scrub korzystają z tego samego patternu z wrapperami, więc `mute`/`solo` i `gain`/`pan` są spójne; scrub pozostaje suchy, więc ignoruje `room`/`delay`, ale respektuje słyszalność i gain/pan. Po zmianie miksu w trakcie gry kolejne zapytania schedulera widzą nowy snapshot; już zaplanowane dźwięki i ogony wybrzmiewają naturalnie.
- Wspólny offline’owy rdzeń wydzielony z planu 08 obsługuje dwa tryby: `loop` (przycina, zwija ogon, normalizuje do 0,98) i `export` (nie zwija, nie normalizuje automatycznie, opcjonalnie przycina ciszę i fade’uje koniec, stosuje `masterGain` po zmiksowaniu). Rdzeń zachowuje sandbox `OfflineAudioContext`, kolejkę, pre-roll, wycinanie aktywnych zdarzeń, przycinanie do `to`, limit zdarzeń, anulowanie i przywracanie globali w `finally`. `renderTimelineBuffer` używa trybu `loop`, a nowe `renderTimelineExport` trybu `export`; błąd/anulowanie zwraca `null`, a późny wynik nie trafia do cache ani do pliku.
- `renderTimelineExport` buduje pełny miks z overrides (wzorce mają już wrappery), czeka na sample/soundfonty/IR, renderuje `offlineSeconds`, wycina pre-roll, opcjonalnie ogon i fade, skaluje master, zwraca `RenderedTrackExport`. Eksport nie korzysta z pętli ani z bufora z planu 08; nie wymaga też `AudioWorklet`.
- W `src/types/strudel.d.ts` dopisujemy tylko brakujące typy potrzebne do wrappera wartości i końcowego węzła master, jeśli spike wykaże taką potrzebę.

`src/audio/engine.ts`:

```ts
export interface ExportAudioOptions extends ExportOptions {
  isCancelled?: () => boolean;
}

export interface ExportAudioResult {
  ok: true;
  rendered: RenderedTrackExport;
} | { ok: false; error: string };

class AudioEngine {
  // dotychczasowe metody
  updateTrackMix(plan: TrackPlaybackPlan): { bufferInvalidated: boolean };
  cancelExport(): void;
  exportTrackAudio(plan: TrackPlaybackPlan, options?: ExportAudioOptions): Promise<ExportAudioResult>;
}
```

- `PreparedTrack` jest kluczowany sygnaturą aranżacji (CPM, klipy, offsety, bloki, kod), a nie sygnaturą miksu. `playTrack` przed startem ustawia `setTrackMix(resolveTrackMix(plan))`. `updateTrackMix` rozwiązuje nowy miks z bieżącego planu, wysyła snapshot do runtime i zwraca informację, czy aktywny bufor został unieważniony. Live nie jest zatrzymywany ani reevaluowany; jeśli aktywna sesja jest w trybie bufora, silnik zatrzymuje głos bufora i czyści wpis cache dla starej sygnatury (App od razu pokaże brak gotowego bufora).
- `playTrack` i `seekTrack` przekazują mikser do runtime również dla ścieżki bufora (przed `renderTimelineBuffer`), żeby wyrenderowany bufor zawierał aktualny miks. Klucz cache bufora używa pełnej sygnatury planu (łącznie z mikserem i offsetami); zmiana miksu daje więc cache miss i nie może zagrać starego brzmienia.
- `exportTrackAudio` waliduje plan i zakres przez `resolveExportPlan`, zachowuje token eksportu i token operacji, zatrzymuje bieżące odtwarzanie/scrub/bufor, przygotowuje bloki przez `ensurePrepared` (bez zmiany aktywnej sesji jeśli to możliwe), ustawia miks i woła `renderTimelineExport`. Po każdym `await` sprawdza token; anulowanie, zmiana tracka/workspace’u, nowy eksport albo edycja planu odrzucają wynik. Błąd renderu/limitu zwraca `{ ok: false, error }`, a `cancelExport` unieważnia token. Eksport nie zapisuje bufora w cache i nie wznawia odtwarzania po zakończeniu.
- Wywołanie `playTrack`/`play`/`beginScrub` w trakcie eksportu anuluje eksport (albo czeka w kolejce operacji i odrzuca wynik tokenem), żeby sandbox offline nie kolidował z żywym audio. `stop` i `clearBufferCache` nadal czyszczą stan jak dotychczas.

## UI i integracja App

- `TrackDraft` przenosi nowe pola: `offsetText` klipu, `overrides` klipu, listę bloków z `offsetText`/`overrides`, `mixer` (master + kanały). Parsowanie i walidacja są wspólne z domeną; puste pole overrides oznacza dziedziczenie, a wartości liczbowe są normalizowane przy budowie `Track`. Dirty-state i zapis obejmują cały nowy stan.
- `TrackEditor` dostaje:
  - w edycji zaznaczonego klipu: ułamkowe pola start/stop/długość, pole offsetu fazy, sekcję overrides klipu z możliwością „dziedzicz” oraz listę bloków klipu z offsetem i overrides per blok;
  - nowy zwijany `MixerPanel` z kolumną per używany blok (gain, pan, room, delay, mute, solo, reset) i master gain; przyciski mute/solo mają `aria-pressed`, a wartości są edytowalne liczbowo i suwakami;
  - nowy zwijany `ExportPanel`: zakres „Cały track”/„Wycinek” (`od`/`do`), „Dołącz ogon”, format WAV, „Normalizuj do -1 dBFS”, przycisk „Eksportuj WAV”, anulowanie, status „Renderuję eksport...” i wynik z nazwą pliku/szczytem. Błędny zakres, brak bloków lub trwający eksport blokują przycisk; błąd pojawia się w istniejącym miejscu komunikatów.
- Zmiany tylko miksu/overrides w trakcie live wołają `updateTrackMix` i nie zatrzymują gry; zmiany struktury nadal korzystają z dotychczasowego stopu. W trybie bufora zmiana miksu zatrzymuje odsłuch i czyści gotowość bufora. `App` rozróżnia je przez porównanie sygnatury aranżacji i miksu, zachowuje tokeny `playRequestRef`/`scrubRequestRef`, dodaje token eksportu i anuluje eksport przy zmianie tracka, workspace’u, strukturze, edycji miksu lub nowym Play/scrubie. Eksport startuje przez istniejący `preload` i stop bieżącego odtwarzania.
- Po udanym `exportTrackAudio` `App` woła `encodeWav`, tworzy `Blob`, uruchamia pobieranie przez link z `download` i pokazuje wynik. W testach jsdom `URL.createObjectURL`/`revokeObjectURL` są mockowane; nie wymagamy File System Access API do samego pobrania.
- `Timeline` liczy `left`/`width` z ułamkowych pozycji, rysuje klipy na ułamkowej osi (linijka nadal ma całkowite cykle, opcjonalnie subtelniejsze podziałki), snapuje drag/resize do `1/16` cyklu, a z `Alt` do `1/48`; minimalna długość to `1/48`. Pola liczbowe i „Start / szukaj” przyjmują ułamki, klawiatura nadal działa w całych cyklach. Aktywne klipy są liczone z tolerancją granic. Offset/overrides/mute mogą być zaznaczone w etykiecie lub inspektorze bez zmiany maszyny pointerów.
- `BufferPanel`, `Timeline` i `PlayerBar` nie dostają nowych trybów: zakres bufora przyjmuje te same ułamkowe wartości i walidacje, a gotowość bufora jest czyszczona przy zmianie miksu. Scrub nadal używa suchej magistrali i nie wysyła `room`/`delay`.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/track.ts` | Nowe typy `TrackClipBlock`, offsety, overrides, mikser; parser/serializer zgodny wstecz; walidacja ułamków i zakresów; plan z blokami/overrides; sygnatury aranżacji, miksu i pełnego planu |
| `src/domain/cycles.ts` | Nowy moduł: kanoniczna precyzja cykli, walidacja, porównania z tolerancją, konwersja na `Fraction` |
| `src/domain/playback.ts`, `src/domain/bufferPlayback.ts` | Użycie helperów cykli, walidacja startu/zakresu bez wymogu całkowitości |
| `src/domain/mix.ts` | Nowy moduł: normalizacja/zakresy overrides, rozwiązanie warstw, solo/mute, transformacja wartości, brak mutacji, wspólny snapshot |
| `src/domain/export.ts` | Nowy moduł: plan eksportu, limity, pre-roll/ogon, normalizacja szczytu, nazwa pliku, walidacja zakresu |
| `src/audio/types.ts` | `PatternClipBlock`, offsety/overrides w `PatternClip`, `TrackMixSnapshot`, `ExportRenderOptions`, `RenderedTrackExport`, nowe metody runtime |
| `src/audio/runtime.ts` | Wrappery miksu i fazy, `setTrackMix`, master live, wspólny rdzeń offline `loop`/`export`, `renderTimelineExport`, obsługa anulowania i limitów, spójny catch-up/efekty/scrub |
| `src/audio/engine.ts` | Sygnatury aranżacji vs miksu, `updateTrackMix`, unieważnianie bufora, `exportTrackAudio`/`cancelExport`, tokeny i wyścigi |
| `src/audio/wav.ts` | Nowy czysty enkoder WAV PCM16/PCM24/float32 |
| `src/ui/trackDraft.ts` | Nowe pola szkicu, parsowanie ułamków/overrideów, dodawanie/usuwanie bloków z metadanymi, mikser, dirty-state |
| `src/ui/TrackEditor.tsx`, `src/ui/Timeline.tsx` | Pola ułamkowe, offsety, edycja overrides klipu/bloku, snapowanie, inspektor |
| `src/ui/MixerPanel.tsx`, `src/ui/ExportPanel.tsx` | Nowy mikser z masterem i panel eksportu WAV |
| `src/App.tsx` | Ulotny stan eksportu, rozróżnianie zmian struktury/miksu, live `updateTrackMix`, anulowanie, pobieranie WAV, obsługa błędów |
| `src/styles.css` | Styl miksera, overrideów, offsetów, panelu eksportu i ułamkowego timeline'u |
| `README.md`, `doc/index.md` | Nowy format, semantyka miksu, eksport WAV, ograniczenia i wpis planu 09 |
| Testy | Nowe/aktualizowane testy domeny, miksu, eksportu, WAV, runtime, silnika, App/UI; aktualizacja atrap `StrudelRuntime` i istniejących testów integerowych |

## Etapy

- [ ] **1. Spike i kontrakt** — w Chromium/testem wzorca potwierdzić: `Fraction` z ułamkowych `start`/`length`/`offset` daje poprawną fazę, pętlę i przycinanie do `stop`; `early(Fraction(offset))` dla klipu i bloku działa bez mutacji i dryfu; wrapper miksu czytający mutowalny snapshot przy każdym zapytaniu schedulera zmienia gain/pan/mute/solo bez restartu i reevaluacji; `room`/`delay` nadpisują wartości patternu; master gain da się wpiąć w końcowe wyjście obejmujące transport, ogony i scrub (lub ustalić bezpieczny fallback); offline render eksportu z pre-rollem i ogonem oraz WAV 16/24/float działają w pamięci dla 300 s. Ustalić limity, format liczb i ewentualne typy w `strudel.d.ts`.
- [ ] **2. Format, pozycje i miks w domenie** — rozszerzyć `track.ts` o nowy format, parser/serializer, walidację i plan; dodać `mix.ts` oraz helpery ułamkowych cykli w `playback`/`bufferPlayback`; pokryć testami round-trip starych i nowych plików, nieznane pola, kompaktowy zapis, błędne zakresy, offsety, warstwy overrides, mnożenie gainu, solo/mute, brak mutacji, sygnatury i ułamkowe granice/pętlę.
- [ ] **3. Runtime i live** — dodać wrappery offsetu/miksu, `setTrackMix`, master live, ułamkowe `timelinePattern` i walidacje, spójne catch-up/ogony/scrub; dodać wspólny rdzeń offline i `renderTimelineExport` bez zwijania/normalizacji, z limitami i anulowaniem; testy runtime z prawdziwym `Pattern` i atrapą offline.
- [ ] **4. Silnik, eksport i WAV** — dodać sygnatury aranżacji/miksu, `updateTrackMix`, unieważnianie bufora, `exportTrackAudio`/`cancelExport` z tokenami i wyścigami; dodać `export.ts`, enkoder WAV, normalizację i nazwę pliku; testy silnika z atrapą runtime oraz testy bajtowe WAV (nagłówek, PCM16/24, float32, clamp, normalizacja, stereo, pusta ramka).
- [ ] **5. UI i App** — rozszerzyć szkic, edytor, timeline, dodać `MixerPanel`/`ExportPanel`, ułamkowe pola i snapowanie; wpiąć live aktualizację miksu, unieważnianie bufora, eksport z pobieraniem i anulowaniem; testy App/UI z mockiem pobierania, błędami, dirty/save i brakiem regresji `BufferPanel`/scrubu/live.
- [ ] **6. Dokumentacja i smoke** — zaktualizować README (format, offsety, warstwy, solo/mute, master, eksport WAV, limity, brak automatyzacji/stemów), `doc/index.md`, usunąć z ograniczeń nieaktualne pozycje; pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: ułamkowe pozycje i offsety i słyszalna faza, overrides gain/pan/mute/solo, live zmiana miksu, zapis/odczyt, bufor invalidowany po miksie, eksport całego tracka i wycinka, ogon, PCM/float, normalizacja i clipping, porównanie z live, anulowanie i błędy limitów, otwarcie starego tracka.

## Kryteria ukończenia

- Track zapisuje i odczytuje ułamkowe `start`/`length`, offsety klipu/bloku, overrides i mikser; stare pliki bez tych pól działają i serializują się bez zmian, a nieznane pola są zachowywane. Transport/seek nadal nie jest zapisywany w pliku.
- Klipy i bloki grają z poprawną fazą od offsetu, są przycinane do ułamkowego `stop`, pętla ma ułamkową długość, a live seek/scrub/bufor/eksport obsługują te same pozycje bez dryfu i bez wymogu całkowitych cykli.
- Kanały miksera, override klipu i bloku nakładają się w ustalonej kolejności; gain się mnoży, pozostałe pola są nadpisywane z dziedziczeniem, a mute/solo filtrują właściwe wystąpienia. Brak miksu/overrideów daje brzmienie sprzed zmian.
- Zmiana miksu/overrideów w live działa bez zatrzymania i bez ponownej ewaluacji bloków; zmiana struktury nadal zatrzymuje grę; w buforze zmiana miksu unieważnia gotowy bufor i wymaga ponownego Play.
- Eksport tworzy poprawny plik WAV z pełnym miksem, overrides, efektami i opcjonalnym ogonem; zakres, sample rate, PCM/float, normalizacja, przycinanie ciszy, fade i pobieranie działają, a limity, anulowanie i błędy są czytelne i nie zostawiają pliku ani dźwięku.
- Nowe funkcje mają testy domeny, miksu, runtime, silnika, WAV i UI; `pnpm test`, `pnpm lint` i `pnpm build` przechodzą, a README opisuje format, semantykę i ograniczenia.

## Ryzyka i otwarte kwestie

- **Fala ułamkowych cykli:** uwolnienie liczb całkowitych dotyka walidacji startu, `timelinePattern`, scrubu, bufora, catch-upu i cache. Trzeba scentralizować normalizację/zakresy i przetestować granice (`0`, `stop`, pętla, `0.1 + 0.2`, tolerancję `1e-9`), żeby nie wprowadzić regresji w planach 04–08. Jeśli okaże się, że jakaś ścieżka (np. bufor) nie może przyjąć ułamków w MVP, trzeba ją jawnie ograniczyć zamiast cicho zaokrąglać.
- **Transformacja miksu w schedulerze:** mutowalny wrapper musi być wykonywany przy każdym zapytaniu, a nie tylko w momencie budowania patternu. Spike musi to potwierdzić na prawdziwym schedulerze; fallbackiem jest przebudowa samego `timelinePattern` z już wyewaluowanych bloków i restart od bieżącej pozycji, ale bez ponownej ewaluacji kodu bloków. Master gain na końcowym wyjściu również wymaga sprawdzenia, czy obejmuje ogony, scratch i bufor bez podwójnego skalowania.
- **Semantyka mute/solo:** zmiana dotyczy nowych zdarzeń, więc już wybrzmiewające ogony nie są ucinane; może to być chwilowo niespójne słuchem przy szybkim solo/mute. Eksport i seek liczą miks od początku, więc nie mają tego problemu. Jeśli użytkownik oczekuje natychmiastowego cięcia, trzeba by zabijać głosy per wystąpienie, co jest świadomie poza MVP.
- **Eventowy miks kontra prawdziwe busy:** gain/pan/sends są stosowane per zdarzenie, nie jako post-fader na wspólnym busie, więc nie ma kompresji, tłumienia ogonów per kanał ani automatycznego duckingu. `room`/`delay` nadpisują wartość patternu, co może zaskoczyć przy blokach mających własne wysyłki; UI musi jasno pokazywać dziedziczenie i wartość efektywną. Rozbudowa do magistral jest osobną pozycją.
- **Pamięć i czas eksportu:** 300 s stereo w 32-bit float to ponad 100 MB na bufor, a enkoder tworzy kolejne bajty; długi eksport z efektami może być wolny i obciążać CPU. Spike zmierzy realny koszt i ewentualnie zmniejszy `EXPORT_MAX_SECONDS`/`EXPORT_MAX_EVENTS`; anulowanie nie zatrzymuje natychmiast `OfflineAudioContext`, ale wynik musi zostać odrzucony i zwolniony.
- **Różnica live vs eksport:** eksport jest migawką planu i wzorców, więc `rand`/losowe sample i generowany pogłos mogą różnić się od akurat granej sesji (jak w planach 07–08). Brak limitera oznacza możliwość clippingu w PCM; pomaga float32 lub normalizacja, ale nie jest to master studyjny. Trzeba to opisać i pokazać szczyt po eksporcie.
- **Zapis i zgodność:** starsze wersje aplikacji nie zrozumieją ułamkowego `start` ani obiektów w `blocks`; proste tracki i stare pola pozostają kompatybilne, a nowe pola są zapisywane tylko gdy używane. Trzeba zadbać o zachowanie nieznanych pól i czytelne błędy dla złych overrideów, żeby ręczna edycja YAML nie psuła reszty biblioteki.
- **Zakres funkcji:** automatyzacja, per-blokowe klipy z niezależnym startem/stopem, swing globalny, eksport stemów, inne formaty i wybór częstotliwości próbkowania, render w tle i zapis miksu per orbita to osobne pozycje; ten plan ma dostarczyć spójny, ograniczony zestaw bez udawania pełnej stacji DAW.

## Poza zakresem (kolejny backlog)

- Automatyzacja gain/pan/sends/offsetów w czasie, keyframe’y, kompresory, EQ, limitery, metering i prawdziwe magistrale busowe per kanał.
- Eksport stemów, ścieżek per blok/orbita, wielokanałowych plików, MP3/OGG/FLAC, metadanych i wyboru/resamplingu częstotliwości próbkowania; render w tle z postępem procentowym i trwałym cache.
- Nadpisywanie dowolnych wyrażeń Strudela, `transpose`/pitch-shift, podmiana kodu per klip/blok i efektowe łańcuchy per wystąpienie.
- Niezależne `start`/`stop` pojedynczego bloku w klipie (osobne klipy per blok), globalny swing/quantize, ujemne offsety i zapisywanie pozycji transportu/playheada.
- Edycja miksu per orbita, zapis profilu historii efektów, scrub z buforem i tape-style scratch; zmiana bufora/eksportu w trakcie żywego odtwarzania bez jego zatrzymania.
