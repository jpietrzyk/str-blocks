# Plan 08 — Render offline timeline'u i wycinków do bufora oraz odsłuch z przekształceniami

## Cel

Dać użytkownikowi odsłuch tracka z wyrenderowanego offline bufora zamiast żywego schedulera, z możliwością odtwarzania w przód i wstecz, zmiany prędkości jak na taśmie, zachowania wysokości przy zmianie tempa (time-stretch) oraz granulacji. Bufor ma powstawać z całego timeline'u albo z wybranego wycinka cykli i zawierać pełny miks z efektami i ogonami, więc przekształcenia dotyczą gotowego dźwięku, a seek w buforze jest natychmiastowym przeskokiem próbki, bez retriggeru i rekonstrukcji historii.

Zakres MVP: render offline całego tracka lub wycinka `[from, to)` do pętlowego bufora stereo w izolowanym `OfflineAudioContext` przez te same ścieżki `superdough`, odtwarzanie bufora przez `AudioWorklet` z trybami `taśma` (varispeed), `time-stretch` (WSOLA) i `granulacja` (OLA), odtwarzanie wstecz, pętla z ogonem zwijanym do początku bufora, panel „Odsłuch z bufora”, obsługa błędów/anulowania/wyścigów, testy, README oraz smoke w Chromium. Format `.track.yaml`, workspace, live playback, dotychczasowy scrub i wygląd timeline'u bez zmian; ustawienia bufora są ulotne i nie są zapisywane.

## Decyzje

- **Bufor to jeden okres pętli, nie cały strumień:** dla zakresu `[from, to)` renderujemy pełny miks przez `superdough` w `OfflineAudioContext`, z ograniczonym pre-rollem przed `from` i ograniczonym ogonem po `to`. Po przycięciu do długości `L = (to - from) / cps` dokładamy ogon do początku bufora modulo `L` (`loop[i] += tail[i mod Lsamples]`). Dzięki temu pętla zachowuje naturalne wybrzmienie i ogony efektów bez wydłużania okresu i bez osobnego głosu ogona, a bufor ma dokładnie długość wycinka. Ogon jest ucinany z fade-outem na końcu horyzontu i dokumentowany jako ograniczenie.
- **Renderujemy pełny miks, nie stem-y:** w trybie bufora nie uruchamiamy planu 06 ani 07 (żadnego `prepareCatchUp`, `prepareEffectTails`, `timelinePattern` ani żywego schedulera). Źródła, per-note `FX`, orbitalne `delay`/`reverb` i naturalne ogony są wypiekane w jeden bufor; odtwarzanie z bufora omija orbit-y efektów i gra przez dedykowaną magistralę do wyjścia master. Przełączenie na bufor zatrzymuje żywy transport i czyści starą pamięć orbit, więc nie ma podwójnego dźwięku.
- **Render na żądanie, ograniczony i anulowalny:** bufor powstaje dopiero po włączeniu odsłuchu buforowego i naciśnięciu Play (albo po zmianie zakresu/sygnatury). Zakres to liczby całkowite cykli `0 ≤ from < to ≤ total`; domyślnie cały track `[0, total)`. Obowiązują limity czasu renderu (`BUFFER_RENDER_MAX_SECONDS`, startowo 120 s), liczby zdarzeń (`BUFFER_RENDER_MAX_EVENTS`) i pamięci podręcznej; zbyt długi zakres kończy się czytelnym komunikatem i propozycją wycinka. Token anulowania jest sprawdzany przed, między i po etapach; późny wynik nie może zagrać ani trafić do cache.
- **Jeden czytnik bufora obsługuje wszystkie tryby:** nowy `AudioWorklet` z czystym rdzeniem DSP w TypeScript (`BufferReader`) czyta próbki z bufora z interpolacją i przełącza tryby przez krótki crossfade. Dzięki temu zmiana prędkości, kierunku, trybu i ziarna działa płynnie bez ponownego renderu, a ten sam mechanizm obsługuje forward, reverse, varispeed, time-stretch i granulację. `AudioWorklet` ładujemy raz na kontekst; brak modułu workletu jest błędem trybu bufora, nie cichym fallbackiem do żywego schedulera.
- **Taśma kontra time-stretch:** `tape` to tape-style varispeed — czytnik przesuwa się z prędkością `rate` (zakres startowy `0.25–2.0`), zmieniając tempo i wysokość razem, jak na taśmie; sample interpolation jest krzywą szesnastkową (Hermite). `stretch` to time-stretch zachowujący wysokość: WSOLA na ziarnach 60 ms z 4-krotnym nakładaniem i deterministycznym wyszukiwaniem korelacji ±10 ms; `rate` zmienia tylko tempo analizy (zakres `0.5–2.0`). `granular` to OLA bez dopasowania korelacji, z konfigurowalnym ziarnem `20–120 ms`, gęstością/nakładaniem `2–8` i deterministycznym rozrzutem pozycji ziaren.
- **Odtwarzanie wstecz bez ujemnego `playbackRate`:** `reverse` oznacza przesuwanie kursora w tył i czytanie ziaren/sampli w odwrotnym kierunku; nie polegamy na ujemnym `playbackRate` (Web Audio go nie wspiera) ani na kopii odwróconego bufora. Kierunek można zmieniać w trakcie gry; nowy strumień startuje od bieżącej pozycji w przeciwną stronę i jest crossfade'owany z poprzednim.
- **Seek w buforze jest skokiem kursora:** pozycja na timeline jest mapowana liniowo na sekundy bufora (`cycle = from + seconds * cps`). Seek w trybie bufora nie odpytuje patternu, nie dogrywa zdarzeń i nie czeka na sample — ustawia kursor i gra od dokładnej próbki, również wstecz. Krótki crossfade (ok. 15 ms) maskuje skok; pętla zawija kursor modulo długość bufora. Playhead w buforze pochodzi z raportów workletu i jest interpolowany między nimi na podstawie ostatniej prędkości/kierunku.
- **Bufor jest migawką i cache'owanym zasobem:** raz wyrenderowany bufor jest deterministycznym snapshotem patternu, tempa, efektów i losowych wyborów na czas życia sygnatury planu; ponowne Play/seek z tym samym zakresem nie renderuje ponownie. Cache jest ograniczony (startowo 2 wpisy i budżet pamięci) i unieważniany przez zmianę sygnatury planu, CPM, zakresu, częstotliwości próbkowania, przeładowanie workspace'u lub zmianę tracka. Ponowny render tego samego wzorca z `rand` może dać inną, ale poprawną migawkę; generowany pogłos `reverbGen` również może różnić się między renderami (jak w planie 07).
- **Zmiana przekształceń nie wymaga re-renderu:** `rate`, `reverse`, tryb, ziarno i gęstość są przekazywane do workletu jako komunikaty i wygładzane/crossfade'owane. Zmiana zakresu/„cały track kontra wycinek” unieważnia bufor, zatrzymuje odtwarzanie i wymaga następnego Play; zmiana CPM/planu/workspace'u robi to samo przez istniejące mechanizmy stopu i sygnatury.
- **Scrub i live zostają na dotychczasowych ścieżkach:** scrub z planów 05–06 nadal gra wycinki zdarzeń z żywego patternu i nie korzysta z bufora. Rozpoczęcie scrubu w trakcie gry z bufora zatrzymuje głos bufora z fade, zachowuje sesję i gotowy bufor, a po zakończeniu/anulowaniu gestu `seekTrack` wznawia ten sam tryb bufora od zaokrąglonej pozycji (przyciętej do zakresu). Odtwarzanie bufora w scrubie i tape-style scratch są poza zakresem MVP.
- **Jeden panel, bez zmian formatu pliku:** nowy zwijany panel `BufferPanel` w `TrackEditor` (tryb, zakres, kierunek, prędkość, tryb przekształcenia, ziarno/gęstość) oraz oznaczenie zakresu i trybu w `Timeline`/`PlayerBar`. Ustawienia żyją tylko w stanie UI otwartego tracka, nie w `TrackDraft`, `.track.yaml` ani workspace; po odświeżeniu lub zmianie tracka wracamy do żywego odtwarzania. `PlayerBar` dostaje badge trybu i status „Renderuję bufor...” w istniejącym miejscu busy.
- **Błędy są jawne, live pozostaje domyślny:** błąd renderu, brak `OfflineAudioContext`, błąd ładowania workletu, zbyt długi zakres lub niepoprawny zakres kończą się komunikatem w istniejącym miejscu błędów odtwarzania i brakiem dźwięku; użytkownik może wyłączyć tryb bufora i grać dalej live. Pojedynczy brakujący sample/soundfont w renderze jest logowany i pomijany jak w planach 06–07, o ile reszta renderu się powiedzie.

## Semantyka i matematyka

Nowy, czysty moduł `src/domain/bufferPlayback.ts`:

```ts
export const BUFFER_RENDER_MAX_SECONDS = 120;
export const BUFFER_RENDER_PREROLL_SECONDS = 16;
export const BUFFER_RENDER_TAIL_SECONDS = 16;
export const BUFFER_RENDER_MAX_EVENTS = 2048;
export const BUFFER_CACHE_MAX_ENTRIES = 2;
export const BUFFER_RATE_MIN = 0.25;
export const BUFFER_RATE_MAX = 2;
export const BUFFER_STRETCH_RATE_MIN = 0.5;
export const BUFFER_GRANULAR_GRAIN_MS_MIN = 20;
export const BUFFER_GRANULAR_GRAIN_MS_MAX = 120;
export const BUFFER_GRANULAR_DENSITY_MIN = 2;
export const BUFFER_GRANULAR_DENSITY_MAX = 8;

export type BufferTransformMode = 'tape' | 'stretch' | 'granular';

export interface BufferRenderRange {
  fromCycle: number; // włącznie
  toCycle: number;   // wyłącznie
}

export interface BufferTransform {
  mode: BufferTransformMode;
  rate: number;
  reverse: boolean;
  grainMs: number;   // używane w granular; stretch ma stałe ziarno
  density: number;   // nakładanie ziaren w granular
}

export interface BufferPlaybackAnchor {
  sourceSeconds: number;
  atMs: number;
  rate: number;
  reverse: boolean;
  playing: boolean;
}

export interface BufferRenderPlan {
  range: BufferRenderRange;
  sourceSeconds: number;   // L = (to - from) / cps
  prerollCycles: number;
  tailSeconds: number;
  offlineSeconds: number;  // preroll + L + tail
}

function resolveBufferRenderPlan(
  range: BufferRenderRange,
  totalLength: number,
  cps: number,
): { ok: true; plan: BufferRenderPlan; renderStartCycle: number } | { ok: false; error: string };
function normalizeBufferTransform(input: Partial<BufferTransform>): BufferTransform;
function bufferCycleToSeconds(cycle: number, range: BufferRenderRange, cps: number): number;
function bufferSecondsToCycle(seconds: number, range: BufferRenderRange, cps: number): number;
function clampBufferCycle(cycle: number, range: BufferRenderRange): number;
function bufferCacheKey(
  signature: string,
  cpm: number,
  range: BufferRenderRange,
  sampleRate: number,
): string;
function foldTailIntoLoop(
  loop: readonly Float32Array[],
  tail: readonly Float32Array[],
  loopSamples: number,
): void;
function normalizeBufferPeak(
  channels: readonly Float32Array[],
  targetPeak?: number,
): { peak: number; scale: number };
function extrapolateBufferCycle(
  anchor: BufferPlaybackAnchor,
  nowMs: number,
  cps: number,
  range: BufferRenderRange,
): number;
```

Zasady:

- `resolveBufferRenderPlan` wymaga skończonych liczb całkowitych `0 ≤ from < to ≤ total`, dodatniego skończonego `cps`, długości `L ≤ BUFFER_RENDER_MAX_SECONDS`; zwraca błąd po polsku z zakresem i limitem. `prerollCycles` wynika z okien historii efektów (plan 07) i ogona źródłowego (plan 06), ale jest ograniczony do `BUFFER_RENDER_PREROLL_SECONDS`; `renderStartCycle = max(0, from - prerollCycles)`. Dla `from = 0` pre-roll wynosi 0. `tailSeconds` to maksymalny horyzont efektów/źródeł ograniczony do `BUFFER_RENDER_TAIL_SECONDS`.
- `normalizeBufferTransform` przycina `rate` do zakresu zależnego od trybu (`tape` 0.25–2, `stretch`/`granular` 0.5–2), `grainMs` do 20–120 ms, `density` do całkowitego 2–8; dla `stretch` ustawia stałe 60 ms i nakładanie 4, dla `tape` ignoruje parametry ziaren. Wartości niefinitne wracają do bezpiecznych domyślnych.
- `bufferCycleToSeconds` i `bufferSecondsToCycle` mapują liniowo cykl na sekundy względem `from` i `cps`; `clampBufferCycle` przycina do `[from, to)` z ostrożnością na prawą granicę (żeby `to` nie zawinęło na początek). `extrapolateBufferCycle` dodaje do ostatniego raportu workletu upływ czasu pomnożony przez `rate` i znak kierunku, zawija modulo `L` i zwraca cykl w zakresie; służy tylko do płynnego playheada, nie do audio.
- `foldTailIntoLoop` dodaje ogon do okresu modulo liczba próbek `L`; próbki ogona poza horyzontem są wcześniej wyciszane fade-outem. `normalizeBufferPeak` liczy szczyt i skalę; jeśli szczyt przekracza `0.98`, cały bufor jest skalowany (zachowanie proporcji), a wynik zapisujemy w metadanych.
- Wspólne stałe startowe (strojenie w spike'u): próg normalizacji `0.98`, fade wygładzania parametrów ok. 20 ms, fade seeku/stopu ok. 15 ms, deterministyczny jitter ziaren `±0.25 * grain`, korelacja WSOLA liczona co 4 próbki, maksymalny czas trwania bufora 120 s. Wartości nie trafiają do formatu pliku.

## DSP i odtwarzanie z bufora

Nowy czysty moduł `src/audio/bufferReader.ts` (importowany przez worklet i testy) oraz cienki `src/audio/bufferPlayer.worklet.ts`:

```ts
interface BufferChannels {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

class BufferReader {
  constructor(channels: BufferChannels, transform: BufferTransform, startSeconds: number);
  setTransform(transform: BufferTransform): void; // płynna zmiana na granicy bloków
  seek(seconds: number): void;
  render(left: Float32Array, right: Float32Array): void;
  positionSeconds(): number;
}
```

- **Wspólny kontrakt:** długość źródła `sourceSamples` to długość bufora; odczyt zawsze zawija się modulo `sourceSamples`, więc pętla jest ciągła. Pozycja raportowana jest w sekundach źródła; nie zależy od `AudioContext.currentTime`. Brak danych/zerowa długość bufora daje ciszę i nie rzuca wyjątku.
- **Tape:** dla każdej próbki wyjściowej kursor przesuwa się o `direction * rate`, gdzie `direction = reverse ? -1 : 1`; odczyt przez interpolację Hermite'a (dla `rate = 1` w przód można użyć bezpośredniego indeksu). `rate` jest wygładzane, a zmiana kierunku startuje nowy strumień od bieżącej pozycji z crossfade'em ok. 20 ms.
- **Time-stretch (WSOLA):** ziarna o stałej długości 60 ms, okno Hanna, nakładanie 4 (hop 15 ms). Pozycja analizy przesuwa się o `rate * hop` na ziarno (w tył dla `reverse`), a każde ziarno jest odczytywane z jednostkową prędkością, więc wysokość nie zależy od `rate`. Przed startem ziarna wyszukiwane jest przesunięcie w oknie ±10 ms maksymalizujące znormalizowaną korelację z kontynuacją poprzedniego ziarna; korelacja jest liczona deterministycznie co 4 próbki. Suma okien jest normalizowana, żeby nakładanie nie zmieniało poziomu; dla `rate = 1` w przód można ominąć OLA i czytać ciągle, jeśli testy potwierdzą lepszą wierność.
- **Granulacja:** to samo OLA bez korelacji, z ziarnem `grainMs` i nakładaniem `density` (2–8); pozycja bazowa przesuwa się o `rate * hop` na ziarno, a każda pozycja ziarna dostaje deterministyczne odchylenie z funkcji skrótu indeksu ziarna w zakresie `±jitter * grainSamples`. Brak `Math.random`, więc ten sam bufor i parametry dają ten sam przebieg; przy `reverse` zarówno pozycje, jak i odczyt ziaren idą wstecz. Normalizacja sumy okien jak w WSOLA.
- **Przejścia i stabilność:** zmiana `rate` jest rampowana; zmiana trybu/kierunku/ziarna tworzy nowy strumień od bieżącej pozycji i crossfade'uje go ze starym w ok. 20 ms; seek robi crossfade w ok. 15 ms, a stop wycisza w ok. 15 ms. Wartości wyjściowe są ograniczane do skończonych liczb (NaN/Inf trafia jako cisza), a testy sprawdzają brak kliknięć i brak przekroczeń po normalizacji.
- **Worklet:** `bufferPlayer.worklet.ts` rejestruje `AudioWorkletProcessor`, odbiera przez `port` komunikat `load` z kopiami kanałów (transfer `Float32Array`), `transform`, `seek`, `stop` i wysyła co ok. 50 ms raport pozycji. Bufor jest kopiowany do workletu przy starcie (nie transferujemy kanałów `AudioBuffer`, żeby cache mógł być użyty ponownie); rozmiar kopii wliczamy w budżet pamięci. Moduł workletu jest ładowany przez `audioWorklet.addModule` raz na kontekst; ładowanie w dev i buildzie Vite musi potwierdzić spike (w razie problemów worklet będzie samodzielnym plikiem/assetem, bez zależności od importów runtime).

## Runtime i silnik

`src/audio/types.ts`:

```ts
export interface BufferRenderOptions {
  cps: number;
  fromCycle: number;
  toCycle: number;
  isCancelled?: () => boolean;
}

export interface RenderedTimelineBuffer {
  buffer: AudioBuffer;
  sampleRate: number;
  range: BufferRenderRange;
  sourceSeconds: number;
  peak: number;
  renderMs: number;
}

export interface BufferPlaybackOptions {
  startCycle: number;
  transform: BufferTransform;
}

export interface BufferPlaybackAnchor {
  sourceSeconds: number;
  atMs: number;
  rate: number;
  reverse: boolean;
  playing: boolean;
}

export interface StrudelRuntime {
  // dotychczasowe metody bez zmian
  renderTimelineBuffer(
    pattern: unknown,
    options: BufferRenderOptions,
  ): Promise<RenderedTimelineBuffer | null>;
  startBufferPlayback(
    buffer: RenderedTimelineBuffer,
    options: BufferPlaybackOptions,
  ): Promise<unknown>;
  updateBufferPlayback(transform: BufferTransform): void;
  seekBufferPlayback(cycle: number): void;
  stopBufferPlayback(): void;
  getBufferPlaybackPosition(): BufferPlaybackAnchor | null;
}
```

`src/audio/runtime.ts`:

- **Wspólny sandbox offline:** wydzielić z planu 07 pomocnik serializujący podmianę globali `superdough` na `OfflineAudioContext` i zawsze przywracający je w `finally` (wspólna kolejka dla historii ogonów i renderu bufora). `renderTimelineBuffer` używa pełnomiksowego kontrolera/orbitów: źródła, per-note `FX` i orbitalne wysyłki trafiają normalnie do `offline.destination`, bez bramy historii; czekamy na gotowość sampli, soundfontów i IR, a dopiero potem uruchamiamy `startRendering`. Podmiana globali trwa tylko w fazie schedulowania; wywołanie live/scrub w trakcie może poczekać na zwolnienie blokady lub anulować render tokenem, ale nigdy nie trafi na offline'owy kontekst.
- **Zakres i zdarzenia:** `renderTimelineBuffer` buduje offline plan przez `resolveBufferRenderPlan`, pyta bazowy pattern o zdarzenia od `renderStartCycle` do `to` (z zapasem na ogon), dla zdarzeń aktywnych przed `renderStartCycle` używa `prepareEventSlice`, a zdarzenia zaczynające się w oknie scheduluje oryginalnymi sklonowanymi wartościami i z zachowaniem cyklu dla faz modulacji. Zdarzenia wystające poza `to` są przycinane do `to` (krótszy gate, naturalny release/ogon), żeby wycinek był poprawną pętlą. Limit `BUFFER_RENDER_MAX_EVENTS` i token anulowania są sprawdzane między zdarzeniami.
- **Przycięcie, zwinięcie ogona i normalizacja:** z wyniku offline odcinamy `prerollSeconds`, bierzemy `L` sekund źródła i `tailSeconds` ogona, aplikujemy fade-out do końca ogona, zwijamy ogon modulo `L` przez `foldTailIntoLoop`, normalizujemy szczyt przez `normalizeBufferPeak` i tworzymy `AudioBuffer` w `sampleRate` żywego kontekstu (lub kopiujemy kanały do nowego bufora). Metadane zawierają zakres, `sourceSeconds`, szczyt i czas renderu; cisza w buforze jest dopuszczalna (track może być pusty). Po `startRendering` i po każdym `await` sprawdzamy token; anulowany/późny wynik zwraca `null` i nie trafia do cache. Błąd renderu jest logowany i zwracany jako błąd trybu bufora.
- **Głos bufora:** `startBufferPlayback` ładuje moduł workletu (raz na kontekst), tworzy `AudioWorkletNode` z dwukanałowym wyjściem i podłącza go przez dedykowany gain do wyjścia master kontrolera (bez orbitowych wysyłek, bo są już w buforze). Kanały `AudioBuffer` są kopiowane do `Float32Array` i przekazywane workletowi z pozycją startową i znormalizowanym przekształceniem. Runtime trzyma jeden aktywny głos bufora i jego generację; `updateBufferPlayback` wysyła nowe parametry (i od razu koryguje lokalny anchor pozycji), `seekBufferPlayback` mapuje cykl na sekundy przez `bufferCycleToSeconds` i wysyła seek, `stopBufferPlayback` wycisza gain, rozłącza węzeł po fade i unieważnia generację, więc spóźnione komunikaty/ładowanie nie zostawiają dźwięku. `getBufferPlaybackPosition` zwraca ostatni anchor z `performance.now()`; po seeku/zmianie parametrów runtime aktualizuje anchor optymistycznie, a raporty workletu go korygują.
- **Błędy i brak środowiska:** nieudane `addModule`, brak `AudioWorkletNode`/`OfflineAudioContext`, błąd `startRendering`, zerowy lub niepoprawny bufor kończą się wyjątkiem/logiem i `null` zależnie od etapu; `stopBufferPlayback` i `renderTimelineBuffer` są bezpieczne także bez inicjalizacji. `resetOrbitEffects`/`stopEffectTails` z planu 07 nie są wołane przez głos bufora, ale przełączenie z/na live nadal czyści starą pamięć orbit w silniku.
- W `src/types/strudel.d.ts` dopisujemy typy do `AudioWorkletNode`/`AudioWorkletProcessor` (lub korzystamy z typów DOM), globalnego `sampleRate` workletu i pól potrzebnych do podłączenia głosu do wyjścia master.

`src/audio/engine.ts`:

```ts
export interface BufferPlaybackConfig {
  range?: BufferRenderRange; // brak = cały track
  transform: BufferTransform;
}

export interface PlayTrackOptions {
  startCycle?: number;
  buffer?: BufferPlaybackConfig; // obecność włącza tryb bufora
}

class AudioEngine {
  // dotychczasowe metody
  updateTrackTransform(transform: BufferTransform): void;
  clearBufferCache(): void;
}
```

- **Sesja i cache:** `TrackSession` dostaje wariant `mode: 'live' | 'buffer'`; w trybie bufora przechowuje zakres, znormalizowane przekształcenie i `RenderedTimelineBuffer` (lub odwołanie do wpisu cache). Cache w silniku jest kluczowany przez `bufferCacheKey(signature, cpm, range, sampleRate)` i ograniczony liczbą wpisów oraz budżetem pamięci; wpis aktualnie używany nie jest usuwany. `ensurePrepared` pozostaje wspólne: zmiana kodu/CPM/klipów daje nową sygnaturę i naturalny cache miss, a stare wpisy są zwalniane. `clearBufferCache` jest wołane przy zmianie/załadowaniu workspace'u i zmianie tracka; Stop zachowuje cache i przygotowaną sesję do szybkiego ponownego Play.
- **`playTrack` z `buffer`:** po `ensurePrepared` waliduje zakres i pozycję startową (`startCycle` musi należeć do zakresu; domyślny start to `from`, jeśli App nie poda innego), sprawdza cache, a przy braku wpisu woła `renderTimelineBuffer` z tokenem `playToken`. W trybie bufora **nie** przygotowuje catch-upu ani ogonów efektów, nie buduje `timelinePattern` i nie woła `playPattern`; zamiast tego zatrzymuje żywy transport, czyści pamięć orbit (`resetOrbitEffects`), startuje `startBufferPlayback` i zapisuje sesję. Po każdym `await` sprawdza token; Stop/nowy Play/seek/edycja anulują render i nie mogą uruchomić starego bufora.
- **`seekTrack` w trybie bufora:** waliduje/przycina cykl do zakresu, woła `seekBufferPlayback` i aktualizuje `startCycle` w sesji; nie renderuje ponownie, nie zmienia CPM i nie eval'uje bloków. `getTrackPosition` w trybie bufora czyta anchor z runtime i liczy cykl przez `extrapolateBufferCycle` (z `cpmToCps(prepared.cpm)`), a w trybie live działa bez zmian. `updateTrackTransform` aktualizuje przekształcenie w aktywnej sesji i wysyła je do runtime tylko w trybie bufora; poza sesją jest bezpiecznym no-opem (App i tak przekaże nowe ustawienie przy następnym Play).
- **Stop, scrub i race:** `stop` zatrzymuje głos bufora, czyści sesję i anuluje token. `beginScrub` w trybie bufora zatrzymuje głos bufora (z fade), zachowuje sesję i cache, a scrub działa jak dotąd na żywym patternie; po zakończeniu gestu `seekTrack` wznawia bufor z tego samego cache (lub ponownie renderuje, jeśli sygnatura się zmieniła). Rozpoczęcie scrubu/nowy Play/edycja w trakcie renderu bufora anulują render; testy sprawdzają, że nie zostaje dźwięk ani aktywny worklet. `play(code)` bloku solo i `playTrack` bez `buffer` zatrzymują głos bufora i wracają do ścieżki live.

## App, TrackEditor, Timeline i PlayerBar

- `App` dostaje ulotny stan ustawień bufora dla otwartego tracka (`enabled`, `scope`, `fromCycle`, `toCycle`, `transform`, `rendering`) i przekazuje wyliczony `BufferPlaybackConfig` do `audioEngine.playTrack` tylko wtedy, gdy tryb jest włączony i plan/start są poprawne. Zmiana `rate`/`reverse`/trybu/ziarna/gęstości w trakcie gry woła `audioEngine.updateTrackTransform` bez zatrzymywania; zmiana zakresu/scope zatrzymuje grę i czyści gotowość bufora. Przy starcie z listy tracków (poza edytorem) i po przełączeniu tracka/widoku tryb bufora nie jest aktywny; ustawienia nie trafiają do `TrackDraft` ani pliku.
- Nowy `BufferPanel` (zwijany, w `TrackEditor` obok startu/seek) zawiera: przełącznik „Odsłuch z bufora”, wybór „Cały track”/„Wycinek”, pola `od`/`do` (cykle całkowite, `do` na wyłączność), przełącznik `W przód`/`Wstecz`, suwak prędkości z zakresem zależnym od trybu, wybór trybu `Taśma`/`Time-stretch`/`Granulacja`, suwaki ziarna (20–120 ms) i gęstości (2–8) aktywne w granulacji; pokazuje walidację zakresu i informację o gotowym/wymaganym buforze. W trybie bufora start/seek są przycinane do zakresu, a przy błędnym zakresie Play jest zablokowane z komunikatem w panelu (bez nowego dialogu). W trybie live kontrolki bufora są nieaktywne, a dotychczasowe sterowanie działa bez zmian.
- `TrackEditor` przekazuje nowe callbacki `onBufferConfigChange`/`onBufferTransformChange` do `App` i nie miesza ich z walidacją zapisu tracka. `Timeline` dostaje opcjonalny `bufferRange` i rysuje subtelne tło zakresu na linijce (bez zmian maszyny pointerów, drag/resize, scrubu i klawiatury); podświetlanie aktywnych klipów i playhead działają z pozycji bufora. Scrub nadal korzysta z dotychczasowych callbacków i żywego patternu.
- `PlayerBar` dostaje w `PlayingState` informację o trybie bufora (tryb, prędkość, kierunek) i pokazuje badge `bufor` oraz zwięzły opis, np. `taśma 0.75× wstecz`; podczas pierwszego renderu busy ma etykietę „Renderuję bufor...” zamiast „Uruchamianie...”. Stop jest aktywny przez cały render i grę z bufora i anuluje zarówno render, jak i głos. Brak nowych `aria-live` aktualizowanych co ramkę; komunikaty błędów korzystają z istniejącego miejsca.
- Testy integracyjne App z atrapą silnika sprawdzają: włączenie trybu i render przy Play, przekazanie właściwego zakresu/przekształcenia, live update prędkości/kierunku bez ponownego Play, zatrzymanie i komunikat przy błędzie renderu, anulowanie przez Stop/edycję, przycinanie seeku do zakresu, powrót do live po wyłączeniu oraz brak zmian w testach scrubu i live.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/bufferPlayback.ts` | Nowy moduł: walidacja/plan zakresu, limit czasu, mapowanie cykl-sekundy, normalizacja przekształceń, klucz cache, zwijanie ogona, normalizacja szczytu, ekstrapolacja pozycji |
| `src/audio/bufferReader.ts` | Nowy czysty rdzeń DSP: interpolacja, tape varispeed, WSOLA, granulacja, reverse, pętla, seek, crossfade |
| `src/audio/bufferPlayer.worklet.ts` | Nowy cienki `AudioWorkletProcessor` komunikujący się z runtime i raportujący pozycję |
| `src/audio/types.ts` | `BufferRenderOptions`, `RenderedTimelineBuffer`, `BufferPlaybackOptions`, `BufferPlaybackAnchor`, nowe metody `StrudelRuntime` |
| `src/audio/runtime.ts` | Wspólny sandbox offline, render pełnego miksu z pre-rollem/ogonem, zwijanie/normalizacja, głos workletu, cache/pozycja/anulowanie |
| `src/audio/engine.ts` | Tryb bufora w sesji, cache, render na Play, seek/transform bez re-renderu, interakcje Stop/scrub/race, `clearBufferCache` |
| `src/App.tsx` | Ulotny stan ustawień bufora, przekazywanie konfiguracji do silnika, obsługa busy/error/stop/edit |
| `src/ui/BufferPanel.tsx` | Nowy panel ustawień i walidacji zakresu/przekształceń |
| `src/ui/TrackEditor.tsx` | Wpięcie panelu, callbacków i zakresu bufora; zachowanie startu/seek/scrubu |
| `src/ui/Timeline.tsx` | Opcjonalne tło zakresu bufora bez zmian gestów |
| `src/ui/PlayerBar.tsx`, `src/ui/types.ts` | Badge/opis trybu bufora, etykieta renderu, rozszerzenie `PlayingState` |
| `src/styles.css` | Styl zwijanego panelu, aktywnych kontrolek, tła zakresu i badge |
| `src/types/strudel.d.ts` | Typy potrzebne do workletu i podłączenia głosu do wyjścia master |
| `README.md`, `doc/index.md` | Opis trybu bufora, przekształceń, pętli/ogonów, ograniczeń i wpis planu 08 |
| Testy | Nowe testy `bufferPlayback`, `bufferReader`, runtime render/player, engine, App/UI; aktualizacja atrap `StrudelRuntime` |

## Etapy

- [ ] **1. Spike i kontrakt bufora** — w Chromium i testem wzorca potwierdzić: pełnomiksowy render offline w `OfflineAudioContext` przez `superdough` z orbitami i efektami działa bez psucia żywego audio, dzieli bezpieczny sandbox z planem 07, zdarzenia przycięte do `to` i ogon zwinięty modulo `L` dają ciągłą pętlę bez kliknięcia; sprawdzić normalizację szczytu i koszt/pamięć dla 120 s. Potwierdzić ładowanie `AudioWorklet` w Vite dev/build, transfer kanałów, CPU WSOLA/granulacji przy 48 kHz, jakość wysokości/time-stretchu, crossfade na zmianę trybu/kierunku/seeku oraz działanie anulowania renderu (m.in. `OfflineAudioContext.suspend`). Ustalić stałe, limity, zakresy i typy.
- [ ] **2. Czysta logika planu i przekształceń** — dodać `src/domain/bufferPlayback.ts` i testy walidacji zakresu (cały track, wycinek, granice `0`/`total`, zakresy ułamkowe/ujemne/puste, limit 120 s), normalizacji przekształceń dla trzech trybów, mapowania cykl-sekundy i clampu na prawej granicy, ekstrapolacji pozycji z zawijaniem, zwijania ogona (krótszy/dłuższy od okresu, wiele zawinięć), normalizacji szczytu i klucza cache.
- [ ] **3. Rdzeń DSP i worklet** — dodać `bufferReader.ts` i testy: identyczność dla tape `rate = 1` w przód, interpolacja i zmiana wysokości przy `rate`, reverse, zawijanie pętli, seek; WSOLA dla `rate` 0.5/2 z pomiarem częstotliwości (wysokość zachowana), długość/time-stretch, determinizm korelacji, normalizacja poziomu; granulacja z ziarnem/gęstością/jitterem, determinizm, reverse; płynne przejścia parametrów, brak NaN/kliknięć, ograniczenie amplitudy; następnie cienki worklet i jego ładowanie w runtime.
- [ ] **4. Runtime: render i głos bufora** — wdrożyć wspólny sandbox offline, `renderTimelineBuffer` (pre-roll, zdarzenia aktywne, przycięcie do `to`, ogon, zwinięcie, normalizacja, anulowanie, błędy, przywracanie globali), `startBufferPlayback`/`updateBufferPlayback`/`seekBufferPlayback`/`stopBufferPlayback`/`getBufferPlaybackPosition`, kopiowanie kanałów, sprzątanie głosu i wyścigi generacji; testy z atrapą `OfflineAudioContext`/workletu: brak mutacji hapów, jednorazowy render, zwinięcie ogona, anulowanie, błąd, brak wycieku głosu i podmiany kontekstu.
- [ ] **5. Silnik i integracja App/UI** — dodać tryb bufora i cache w `AudioEngine`, render na Play, seek/transform bez re-renderu, Stop/scrub/edycja/nowy Play i tokeny; dodać `BufferPanel`, stan w `App`, propsy `TrackEditor`/`Timeline`/`PlayerBar`, walidację i przycinanie zakresu; testy silnika z atrapą runtime (kolejność, cache, anulowanie, wyścigi, scrub→powrót do bufora) oraz testy UI/App (panel, busy, badge, tło zakresu, live bez regresji).
- [ ] **6. Dopracowanie, dokumentacja i smoke** — opisać w README tryb bufora, trzy przekształcenia, pętlę/ogony, snapshot/losowość, limity, obsługę scrubu i brak zapisu w tracku; zaktualizować `doc/index.md`; pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: render całego tracka i wycinka, `0.5×`/`2×` na taśmie (pitch podąża) i w time-stretch (pitch zostaje), granulacja z różnym ziarnem/gęstością, rewers w trakcie gry, pętla przez granicę z ogonem, seek w trakcie gry w przód i w tył, zmiana parametrów bez re-renderu, Stop i ponowne Play z cache, edycja/nowy Play/zmiana zakresu w trakcie renderu, wyczerpanie limitu dla długiego tracka, sukcesywny render i zwalnianie pamięci, wyłączenie trybu i powrót do live, scrub przerywający bufor i wznawiający go, reload bez zapamiętania trybu.

## Kryteria ukończenia

- Cały track albo poprawny wycinek cykli renderuje się offline do bufora stereo zawierającego źródła, efekty i naturalne ogony; bufor ma długość zakresu, a ogon jest zwinięty do pętli bez wydłużania okresu i bez słyszalnego kliknięcia na granicy; zakresy przekraczające limity i błędne dane są odrzucane z komunikatem.
- Tryb bufora odtwarza dźwięk tylko z bufora (bez żywego schedulera, catch-upu i rekonstrukcji ogonów), a seek działa natychmiast w dowolnym miejscu zakresu, w przód i w tył, z pozycją playheada zsynchronizowaną z kursorem bufora.
- `tape` zmienia tempo i wysokość razem (varispeed), `time-stretch` zmienia tempo z zachowaniem wysokości, `granular` pozwala zmieniać ziarno i gęstość, a `reverse` odtwarza bufor i ziarna wstecz; zmiany tych parametrów działają podczas gry bez ponownego renderu i bez trzasków.
- Render jest anulowalny, cache ograniczony i unieważniany przy zmianie planu/CPM/zakresu/workspace'u; spóźniony render, Stop, nowy Play, edycja i scrub nie zostawiają dźwięku ani nie mieszają starego bufora z nowym; powrót do live działa jak dotychczas.
- Panel bufora waliduje zakres/start, pokazuje busy i błędy, a `PlayerBar`/`Timeline` czytelnie oznaczają tryb i zakres; format `.track.yaml`, workspace, scrub i wygląd poza nowym panelem/oznaczeniami pozostają bez regresji.
- Nowe funkcje mają testy jednostkowe DSP, runtime, silnika i integracyjne UI; `pnpm test`, `pnpm lint` i `pnpm build` przechodzą, a README opisuje możliwości i ograniczenia (limit czasu, ucięty ogon, jakość time-stretchu/granulacji, brak zapisu ustawień).

## Ryzyka i otwarte kwestie

- **Koszt i opóźnienie renderu offline:** pełny miks z efektami i długim ogonem może być wolny i zajmować dużo pamięci; limit 120 s i wycinki ograniczają problem, ale długie tracki wymagają świadomego wyboru zakresu. Spike musi zmierzyć czas renderu i pamięć dla sampli, soundfontów, delay/reverb i wielu orbit; jeśli 120 s jest zbyt dużo, zmniejszymy limit lub dodamy rekomendację krótszych wycinków. Brak natywnego postępu renderu w `OfflineAudioContext` oznacza status nieokreślony; anulowanie przez token nie musi natychmiast zatrzymać pracy CPU, o ile wynik jest odrzucany i zasoby są zwalniane po zakończeniu.
- **Jakość time-stretchu i granulacji:** WSOLA/OLA w JS nie jest jakością studyjną; przy dużych zmianach tempa, transjentach i bogatym materiale mogą pojawić się artefakty/phasiness. Sprawdzimy słuchem w smoke, dobierzemy domyślne ziarno/nakładanie i zakresy; jeśli WSOLA okaże się zbyt kosztowna lub słaba, pozostawimy ją jako tryb eksperymentalny, ale nie będziemy udawać idealnego time-stretchu.
- **Kompatybilność i ładowanie workletu:** `AudioWorklet` jest dostępny w Chromium, ale ładowanie modułu TS w dev/buildzie Vite, CSP i transfer danych wymagają weryfikacji w spike'u. Brak workletu kończy się czytelnym błędem trybu bufora; nie dodajemy pełnego fallbacku na `AudioBufferSourceNode`, bo nie obsłużyłby wszystkich trybów i mógłby dawać myląco różne zachowanie.
- **Globalny kontekst `superdough` i współbieżność:** render bufora i historia ogonów planu 07 korzystają z podmiany globali; wspólna kolejka/blokada i zatrzymanie żywego schedulera muszą zagwarantować, że live/scrub nie użyje offline'owego kontekstu. Trzeba sprawdzić anulowanie w trakcie schedulowania, zachowanie `reverbGen` i brak zawieszenia po błędzie; w razie problemów sandbox zostanie zawężony do krótszych, serializowanych okien.
- **Pętla i zwijanie ogona:** zwinięcie ogona modulo `L` zakłada powtarzalność wycinka i dobrze działa dla pełnego tracka oraz pętli wycinka, ale dla wycinka z `from > 0` stan sprzed `from` (pre-roll) jest tylko wejściem w pierwszy przebieg i nie powtarza się w kolejnych pętlach. Trzeba to opisać i sprawdzić słuchem; ogon dłuższy niż horyzont jest ucinany fade-outem, a normalizacja szczytu może zmienić poziom względem live.
- **Pamięć i cache:** bufor 120 s stereo przy 48 kHz to kilkadziesiąt MB, a worklet dostaje jego kopię; dwa wpisy cache plus aktywna kopia mogą być odczuwalne. Budżet pamięci, LRU i zwalnianie po zmianie workspace'u/tracka muszą być pokryte testami i smoke; ewentualnie zmniejszymy limit wpisów lub maksymalny czas.
- **Synchronizacja UI i audio:** pozycja playheada pochodzi z raportów workletu i jest ekstrapolowana; przy zmianach prędkości, seeku i zawinięciu pętli może chwilowo odbiegać od rzeczywistej próbki. Testy czystej ekstrapolacji i smoke mają potwierdzić, że błąd jest niewidoczny i wraca do właściwej pozycji po raporcie; nie używamy tej pozycji do sterowania audio poza workletem.
- **Zakres funkcji:** niezależny pitch shift, formanty, phase vocoder, eksport pliku, render całego długiego tracka bez limitu, scrub z bufora, per-klipowe przekształcenia i zapis ustawień to osobne pozycje; MVP ma dostarczyć spójny, ograniczony odsłuch z bufora bez rozciągania zakresu na mikser/eksport.

## Poza zakresem (kolejny backlog)

- Eksport/pobieranie wyrenderowanego bufora do pliku audio, wsadowy render całych długich tracków, render w tle z postępem procentowym i cache trwały w IndexedDB.
- Niezależna zmiana wysokości (pitch shift) bez zmiany tempa, korekcja formantów, phase vocoder i inne algorytmy wysokiej jakości.
- Tape-style scratch i odtwarzanie scrubu z bufora (scrub nadal używa wycinków zdarzeń z planów 05–06).
- Zapis trybu bufora, zakresu, prędkości ani przekształceń w `.track.yaml`/workspace; per-klipowe lub per-sekcyjne przekształcenia, automatyzacja parametrów i miks/master.
- Automatyczne re-renderowanie po edycji w trakcie gry, render strumieniowy/chunkowany z bezszwowym sklejaniem oraz reverse/varispeed w żywym schedulerze bez bufora.
- Synchronizacja z zewnętrznym MIDI/clockiem, wielokanałowy render, eksport stemów i overrides per orbita.
