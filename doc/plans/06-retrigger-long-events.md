# Plan 06 — Retrigger długich zdarzeń i ogonów od środka oraz pełne odtwarzanie wycinka

## Cel

Sprawić, żeby pozycja na timelineie była pełnoprawnym punktem wejścia w dźwięk: start tracka, live seek oraz scrub w środku długiego zdarzenia lub jego ogona mają natychmiast odtworzyć właściwą, pozostałą część dźwięku od dokładnego offsetu, zamiast czekać na następny onset albo odtwarzać wycinek od początku zdarzenia.

Zakres MVP: wspólny model „wycinka zdarzenia od pozycji” dla seeku/startu i scrubu, dogrywanie zdarzeń aktywnych i ogonów przy starcie od dowolnego cyklu, sample-accurate offset dla źródeł sample'owych (sample i soundfonty), przybliżony retrigger fazy obwiedni dla syntezatorów, pełny pozostały wycinek w scrubie z jednym aktywnym głosem, testy jednostkowe/runtime/silnika/integracyjne, README oraz smoke w Chromium. Format `.track.yaml`, workspace, klawiatura i wygląd timeline'u pozostają bez zmian.

## Decyzje

- **Jeden prymityw „wycinek zdarzenia”:** dla zdarzenia i pozycji `P` liczymy fazę w cyklach/s (`elapsed`), pozostałą część gate'u, pozostały ogon oraz offset w źródle dźwięku. Z tego samego opisu korzysta dogrywanie przy starcie/seeku oraz scrub. Dzięki temu obie ścieżki mają identyczną semantykę granic, ogonów i offsetu sampla.
- **Pozycja w zdarzeniu, nie tylko onset:** `whole.begin`/`whole.end` hapa wyznaczają pełny czas zdarzenia, a `part` tylko przycięcie zapytania. Zapytanie punktowe w cyklu `S` zwraca również hapy bez onsetu (`hasOnset() === false`), czyli zdarzenia rozpoczęte wcześniej i wciąż trwające. Ogon wymaga dodatkowego zapytania wstecz, bo zdarzenie zakończone przed `S` nie przecina już punktu `S`.
- **Start/seek dogrywa tylko zdarzenia z onsetem przed `S`:** zdarzenia z onsetem dokładnie w `S` nadal obsługuje przesunięty pattern (`.early(S)`) i scheduler, więc nie mogą zostać zdublowane. Dla każdego zdarzenia z `onset < S`, którego koniec słyszalny wypada po `S`, tworzymy jednorazowy hap-catch-up. Zdarzenia z onsetem po `S` i przyszłe pętle działają bez zmian.
- **Catch-up idzie przez scheduler, nie obok niego:** przygotowane wycinki są wkładane jako syntetyczne hapy o onsiecie w surowym cyklu `0` do przesuniętego patternu timeline'u. Dzięki temu korzystają z normalnego `webaudioOutput`, latencji, tempa, orbit i kolejności zdarzeń. Hapy catch-up istnieją tylko w pierwszym przebiegu od surowego cyklu `0` — nie powtarzają się w kolejnych pętlach, gdzie naturalny onset pojawi się już z patternu.
- **Ograniczony zakres ogonów:** „ogon” to źródłowy ogon zdarzenia: pozostały `release`, naturalne wybrzmienie sampla/soundfontu po zakończeniu gate'u oraz ich suma. Ogon jest wykrywany w oknie wstecz `RETRIGGER_MAX_TAIL_SECONDS` (startowo ok. 8 s, przeliczanym przez `cps`); zdarzenia starsze niż okno nie są reanimowane. Nie rekonstruujemy pamięci delay/reverb orbity po całkowitym wygaśnięciu źródła — ponowny trigger wysyła pozostały wycinek przez te same efekty, ale nie odtwarza „historii” pogłosu sprzed `S`. To świadome ograniczenie MVP, opisane w README.
- **Sample-accurate dla źródeł sample'owych:** dla sampli i soundfontów offset wynika z upływu czasu zdarzenia przeliczonego przez `speed`, `transpose`, `unit` i długość bufora. Dla sampla ustawiamy odpowiednie `begin`/pętlę (z zachowaniem `end`, reverse i loop), a dla soundfontu startujemy bufor strefy z obliczonym offsetem/loopingiem strefy. Pierwsze załadowanie bufora jest asynchroniczne i cache'owane; nieudane lub spóźnione ładowanie nie może zagrać nieaktualnego wycinka.
- **Syntezatory bez udawania bufora:** źródła generatywne nie mają pozycji w samplu, więc retrigger odtwarza pozostały czas gate'u, ustawia krótki fade-in antyklik (ok. 3–5 ms) i przybliża bieżący poziom obwiedni amplitudy (atak/decay/sustain/release), a `release` liczy od nowej pozycji. Fazy LFO, vibrato, envelope pitch/filtra i inne modulacje startują od początku; to przybliżenie jest udokumentowane i sprawdzane słuchem w smoke.
- **Pełny wycinek w scrubie:** zamiast wyłącznie onsetów i limitu ~170 ms scrub odtwarza od pozycji kursora pozostałą część zdarzenia lub ogona — dla sampla od dokładnego sampla wewnątrz bufora, dla syntezatora od obliczonej fazy obwiedni. Ruch w przód i w tył przekracza bieżące zdarzenie w obu kierunkach.
- **Jeden aktywny głos scrubu:** nowy wycinek scrubu dostaje własny głos/magistralę (świeży wysokonumerowany orbit + gain), a poprzedni jest wyciszany krótkim fade (ok. 15 ms) i odpinany. Dzięki temu pełny, długi wycinek nie nakłada się na kolejne wycinki przy ruchu kursora, a `endScrubBus`/Stop/gesture cancel mogą bezpiecznie uciąć wszystko. Jeżeli spike pokaże zbyt duży koszt orbitów per trigger, runtime może użyć małej puli głosów bez zmiany kontraktu.
- **Wybór zdarzenia w scrubie:** jeśli kursor jest wewnątrz zdarzenia lub ogona, wybieramy zdarzenie pod kursorem (przy nakładaniu — najpóźniejszy onset), a wycinek startuje w pozycji kursora. Jeśli kursor jest w ciszy, ale odcinek ruchu przekroczył onset, zachowujemy dotychczasowe zachowanie i odtwarzamy najbliższy przekroczony onset od jego początku. Przy zaczepieniu w ciszy działa dotychczasowe zaczepienie ostatniego onsetu z ostatniego pół cyklu; zaczepienie wewnątrz zdarzenia od razu gra od kursora. Wejście w ciszę wycisza bieżący wycinek.
- **Granice bez podwójnych zdarzeń:** przy dogrywaniu obowiązuje ścisłe `onset < S < audibleEnd` (dla ogona dopuszczalne `S` równe końcowi źródłowemu, jeśli słyszalny ogon jeszcze trwa). Zdarzenie kończące gate dokładnie w `S` może mieć jeszcze ogon — wtedy gra tylko ogon, bez ponownego ataku. Po pełnym okresie tracka wracają normalne onsety z patternu.
- **Determinizm i limity:** przy wielu nakładających się zdarzeniach dogrywamy wszystkie (posortowane po pierwotnym onsiecie, stabilnie), z limitem bezpieczeństwa `RETRIGGER_MAX_EVENTS` (startowo 64) i ostrzeżeniem w konsoli po przekroczeniu. Pojedynczy brakujący sample lub błąd przygotowania wycinka jest logowany i pomijany; nie przerywa seeku ani gestu.
- **Poza formatem pliku i UI:** offset, ogony i wycinki nie trafiają do `.track.yaml`, workspace ani stanu transportu. `Timeline`, `TrackEditor` i `PlayerBar` zachowują dotychczasowe zachowanie i wygląd; zmiana jest w silniku/runtime i w testach. Po odświeżeniu liczy się tylko bieżąca pozycja transportu.

## Semantyka i matematyka

Nowy, czysty moduł `src/domain/retrigger.ts` (obok istniejącego `scrub.ts`):

```ts
interface AudibleEvent {
  onset: number;
  gateEnd: number;    // onset + duration
  audibleEnd: number; // gateEnd + ogon źródła
}

type EventPhase = 'upcoming' | 'active' | 'tail' | 'past';

interface EventSliceState {
  phase: 'active' | 'tail';
  elapsedCycles: number;
  remainingGateCycles: number;
  remainingTailCycles: number;
  remainingCycles: number;
}

function eventPhase(event: AudibleEvent, cycle: number): EventPhase;
function sliceStateAt(event: AudibleEvent, cycle: number): EventSliceState | null;
function selectCatchUpEvents(events: readonly AudibleEvent[], cycle: number): AudibleEvent[];
function selectScrubTarget(events: readonly AudibleEvent[], from: number, to: number): {
  event: AudibleEvent;
  position: number;
  mode: 'inside' | 'onset';
} | null;
```

Sample offset (czysta funkcja, testowana bez Web Audio):

```ts
interface SampleOffsetInput {
  bufferDuration: number;
  elapsedSeconds: number;
  speed: number;
  transpose: number;
  unit?: string;
  begin?: number;
  end?: number;
  loop?: boolean;
  loopBegin?: number;
  loopEnd?: number;
}

function samplePositionAt(input: SampleOffsetInput): {
  begin: number;      // nowe znormalizowane begin
  durationSeconds: number;
  ended: boolean;
} | null;
```

Zasady:

- `elapsedCycles = cycle - onset`, `elapsedSeconds = elapsedCycles / cps`. Gate kończy się w `gateEnd = onset + duration`; ogon źródłowy liczymy z `release`, długości sampla/soundfontu i ewentualnego `FXrelease`, a `audibleEnd` to koniec tego ogona.
- Dla sampla `playbackRate = |speed| * 2^(transpose / 12)` (dla `unit === 'c'` dodatkowo razy długość bufora). Postęp w buforze to `elapsedSeconds * playbackRate`; nowe `begin = stare begin + postęp / bufferDuration`. Bez pętli pozycja poza `end` oznacza brak dalszego dźwięku; z pętlą pozycję zawijamy w obszarze pętli. Reverse liczymy w odwróconym buforze (lustrzana współrzędna), a spowolnienie/przyspieszenie wpływa na tempo przesuwania pozycji.
- Dla ogona: jeśli `S` wypada po `gateEnd`, ale przed `audibleEnd`, startujemy od punktu w ogonie (np. próbka od pozycji odpowiadającej `elapsedSeconds`, obwiednia od bieżącego poziomu release) i odtwarzamy tylko resztę ogona. `remainingCycles` jest sumą pozostałego gate'u i ogona i steruje długością syntetycznego hapa catch-up.
- `selectCatchUpEvents` zwraca zdarzenia z `onset < cycle < audibleEnd`, bez zdarzeń z onsetem równym `cycle`. `selectScrubTarget` preferuje zdarzenie obejmujące pozycję docelową; w ciszy może wrócić do najbliższego przekroczonego onsetu (tryb `onset`) albo `null`.
- Wspólne stałe startowe: okno ogonów 8 s, limit zdarzeń catch-up 64, fade-in retriggeru 3–5 ms, fade głosu scrubu 15 ms, limit triggerów scrubu i próg gestu z planu 05. Wartości nie trafiają do formatu pliku i są strojone w spike'u.

## Runtime i silnik

`src/audio/types.ts`:

```ts
interface PatternEvent {
  at: number;            // absolutny cykl onsetu na timeline
  durationCycles: number;
  handle: unknown;       // hap z whole/part/value
}

interface RetriggerOptions {
  cps: number;
  atCycle: number;       // pozycja timeline, od której zaczynamy wycinek
  leadSeconds?: number;
  newVoice?: boolean;    // scrub: nowy głos, stary wyciszany
  drySends?: boolean;    // scrub: room/delay = 0 jak w planie 05
}

interface PreparedEventSlice {
  event: PatternEvent;
  value: Record<string, unknown>; // sklonowany i przekształcony hap.value
  holdCycles: number;             // długość syntetycznego hapa catch-up
  audibleEndCycles: number;
}

interface StrudelRuntime {
  // dotychczasowe metody bez zmian
  queryScrubEvents(pattern: unknown, fromCycle: number, toCycle: number, cps: number): ScrubEvent[];
  queryEvents(pattern: unknown, fromCycle: number, toCycle: number, cps: number): PatternEvent[];
  prepareEventSlice(event: PatternEvent, options: RetriggerOptions): Promise<PreparedEventSlice | null>;
  timelinePattern(
    clips: PatternClip[],
    totalLength: number,
    startCycle?: number,
    catchUp?: PreparedEventSlice[],
  ): unknown;
  playEventSlice(slice: PreparedEventSlice, options: RetriggerOptions): Promise<unknown>;
  beginScrubBus(): number; // zwraca token/generację głosów scrubu
  endScrubBus(): void;
}
```

`src/audio/runtime.ts`:

- `queryEvents` pyta bazowy pattern timeline'u (offset `0`, bez `.early`) w domkniętym zakresie i zwraca wszystkie hapy z poprawnym `whole` (także te bez onsetu), posortowane po `whole.begin`. Dzięki temu zapytanie punktowe w `S` znajduje długie zdarzenia rozpoczęte wcześniej, a zapytanie wstecz znajduje kandydatów na ogony. `queryScrubEvents` zostaje jako zgodny wrapper/filtr onsetów dla dotychczasowych ścieżek i testów.
- `prepareEventSlice` klonuje `hap.value` (bez mutacji wyniku `queryArc`), wyznacza typ źródła przez `getSound(s)?.data.type` i przygotowuje wycinek:
  - sample: ładuje/cache'uje długość bufora i ustawia nowe `begin`/pętlę oraz pozostały czas;
  - soundfont: wyznacza strefę, playbackRate/looping i offset bufora (lub bezpiecznie pomija, jeśli strefy nie da się przygotować);
  - synth/inne: przycina czas do pozostałego gate'u, ustawia fade-in i przybliżoną obwiednię od bieżącego poziomu, zachowuje `release`/parametry barwy;
  - ogon: ustawia stan „tylko pozostały ogon”, zeruje/ skraca atak, odtwarza resztę release lub sampla.
  Wartości i długości są liczone z `cps`; dla scrubu `drySends` wyłącza `room`/`delay` (spójnie z planem 05), a catch-up zachowuje oryginalne wysyłki i orbitę.
- `timelinePattern(..., catchUp)` buduje dotychczasowy przesunięty timeline i, gdy `catchUp` jest niepuste, dokłada syntetyczne hapy tylko dla zapytania obejmującego surowy cykl `0`: `whole = [0, holdCycles]`, `part` przycięty do zapytania, `value` ze przygotowanego wycinka. Hapy są sortowane po pierwotnym onsiecie; kolejne zapytania schedulera (cykl > 0) i kolejne pętle ich nie dostają. Wrapper korzysta z `Pattern`/`Hap`/`TimeSpan` z `@strudel/core`, więc catch-up przechodzi przez normalne `webaudioOutput`.
- `playEventSlice` służy scrubowi i bezpośrednio woła `superdough` z czasem `now + lead` (bez `setPattern`/`seekTrack`/`setcps`). Każdy wycinek dostaje nowy głos na osobnym, wysokonumerowanym orbicie z gainem; poprzedni głos jest wyciszany fade'em i odpinany po fade, a `endScrubBus` unieważnia generację i wycisza wszystkie głosy. Spóźnione `prepareEventSlice` po zmianie pozycji/gestu nie może zagrać — token jest sprawdzany przed triggerem i w `playEventSlice`.
- Błędy pojedynczego wycinka (brak sampla, błąd dekodowania, nieznany dźwięk) są logowane i zwracają `null`/pusty wynik; nie przerywają seeku ani scrubu. Brak inicjalizacji runtime'u pozostaje bezpieczny.
- W `src/types/strudel.d.ts` dopisujemy typy do `Pattern`/`Hap`/`TimeSpan`/`State`, `getSound`, `getSampleBufferSource`/`getSampleBuffer` (lub używanych pomocników superdough) oraz do metadanych `data.type`/stref soundfontów.

`src/audio/engine.ts`:

- Wspólny helper `prepareCatchUp(prepared, cycle, isCancelled)`:
  1. dla `cycle === 0` zwraca pustą listę;
  2. pyta `queryEvents` w punkcie `cycle` o zdarzenia aktywne oraz w oknie wstecz `cycle - ceil(RETRIGGER_MAX_TAIL_SECONDS * cps)` o kandydatów na ogony;
  3. filtruje `onset < cycle < audibleEnd` (z wyjątkiem samego końca źródłowego przy ogonie), deduplikuje po tożsamości hapa/zdarzenia i ogranicza do limitu;
  4. dla każdego kandydata woła `prepareEventSlice` i zbiera gotowe wycinki; przygotowanie jest anulowalne przez token operacji.
- `performPlayTrack` i `performSeekTrack` budują `catchUp` przed `timelinePattern(..., startCycle, catchUp)` i uruchamiają pattern normalnym `playPattern`. Dzięki temu seek/start w środku długiego zdarzenia od razu gra pozostałą część, a zdarzenia z onsetem w `S` nie są dublowane. `ensurePrepared` i reuse skompilowanej sesji pozostają bez zmian; seek nadal nie eval'uje bloków ani nie zmienia CPM.
- `stop`, `play` bloku i `playTrack` nadal unieważniają przygotowanie scrubu i sprzątają magistralę; `playEventSlice` jest pomijany, gdy token scrubu/sesji nie jest już aktualny. Szybki seek/Stop w trakcie ładowania sampla do catch-up nie może uruchomić starego patternu ani zostawić dźwięku.
- Scrub w silniku:
  - `beginScrub` po przygotowaniu pyta o zdarzenia w pozycji startowej (punkt + ewentualny fallback onsetu z pół cyklu), przygotowuje wycinek od tej pozycji i od razu go odtwarza.
  - `updateScrub` pozostaje synchroniczne: clampuje kursor, wybiera cel przez `selectScrubTarget` (aktywne/długie/ogon albo przekroczony onset), sprawdza limit triggerów, unieważnia poprzedni token wycinka i asynchronicznie przygotowuje/odtwarza nowy wycinek. Wynik jest odrzucany, jeśli w międzyczasie kursor się zmienił, gest się skończył lub bus został zamknięty.
  - `endScrub` unieważnia token generacji, zamyka magistralę i nie startuje transportu; decyzję o wznowieniu nadal podejmuje `App`.
- Testy z atrapą runtime sprawdzają: brak podwójnego triggera przy `onset === S`, dogrywanie aktywnych i ogonów, kolejność i limit, wywołanie `timelinePattern` z `catchUp`, reuse przygotowanej sesji, błędy przygotowania pojedynczego zdarzenia, scrub od środka w przód i w tył, wybór zdarzenia przy nakładaniu, ciszę poza zdarzeniami, unieważnianie spóźnionego `prepareEventSlice` oraz wyścigi seek/Stop/nowy play/endScrub.

## App, Timeline i PlayerBar

- `App` nie potrzebuje nowych stanów ani pól: start/seek nadal przechodzą przez `playTrack`/`seekTrack`, a scrub przez `beginScrub`/`updateScrub`/`endScrub`. `handleSeekTrack` i `resumeTrackPlayback` korzystają z tych samych tokenów `playRequestRef`/`scrubRequestRef`, więc przedłużone przygotowanie catch-upu (ładowanie sampla) jest bezpiecznie anulowane przez Stop, zmianę tracka, edycję planu lub nowy seek.
- `Timeline` i `TrackEditor` zachowują dotychczasowy stan maszyny pointerów, podgląd znacznika i callbacki; zmienia się wyłącznie dźwięk wywoływany przez silnik. Gest w środku długiego zdarzenia nadal od razu pokazuje podgląd kursora i podświetla aktywne klipy; po zwolnieniu track wraca do zaokrąglonej pozycji jak dotąd.
- `PlayerBar` zachowuje statusy `Scratch: ...` i `Przygotowuję odsłuch...`; nie dodajemy nowych kontrolek ani `aria-live` aktualizowanego co ramkę.
- Testy integracyjne App z atrapą silnika sprawdzają, że start/seek ze środka długiego zdarzenia i scrub od środka wywołują nowe ścieżki silnika, a anulowanie/Stop/edycja nie zostawiają aktywnego wycinka ani nie wznawiają starej pozycji.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/retrigger.ts` | Nowy moduł: faza zdarzenia, wycinek, aktywny/ogon, offset sampla, wybór celu scrubu, selekcja catch-up |
| `src/domain/scrub.ts` | Wspólne stałe triggerów/fade'u; ewentualne przeniesienie selekcji scrubu do `retrigger.ts` bez zmiany API testów |
| `src/audio/types.ts` | `PatternEvent`, `RetriggerOptions`, `PreparedEventSlice`, nowe metody `StrudelRuntime`, opcjonalny `catchUp` w `timelinePattern` |
| `src/audio/runtime.ts` | `queryEvents`, przygotowanie wycinka (sample/soundfont/synth/ogon), catch-up wrapper w `timelinePattern`, głosy scrubu i sprzątanie |
| `src/audio/engine.ts` | `prepareCatchUp` dla startu/seeku, nowa semantyka scrubu od pozycji, tokeny, limity i obsługa błędów |
| `src/types/strudel.d.ts` | Typy `Pattern`, `Hap`, `TimeSpan`, `State`, `getSound`, pomocników sampli/soundfontów i metadanych dźwięków |
| `README.md` | Opis retriggeru od środka, offsetu sampla, ogonów, pełnego wycinka w scrubie i ograniczeń (synteza, pamięć efektów) |
| `doc/index.md` | Wpis o planie 06 |
| Testy | Nowe testy `retrigger`, runtime, engine, App; aktualizacja atrap i testów scrubu bez zmiany oczekiwań UI |

## Etapy

- [ ] **1. Spike i kontrakt retriggeru** — w Chromium i testem wzorca potwierdzić: zapytanie punktowe zwraca aktywne hapy z pełnym `whole`, zapytanie wstecz zwraca zakończone hapy z ogonami, syntetyczny hap tylko w surowym cyklu `0` jest schedulowany bez dubli i nie powtarza się po pętli, a catch-up trafia w czas startu transportu. Sprawdzić offset sampla przez `begin`/`end`/loop/reverse/speed/unit na `superdough` 1.4.0 oraz soundfonty (strefa/loop/offset); ustalić wartości fade-in, okna ogonów, limitu i koszt głosów scrubu; dopisać typy.
- [ ] **2. Czysta logika wycinka** — dodać `src/domain/retrigger.ts` i testy faz na granicach onset/koniec gate'u/ogon, wyboru catch-up bez podwójnych zdarzeń, scrubu w przód i w tył, priorytetu zdarzenia pod kursorem, fallbacku onsetu, ciszy, nakładania, offsetu sampla (liniowo, pętla, reverse, `unit: 'c'`, speed/transpose, koniec bufora) oraz pustych/błędnych danych.
- [ ] **3. Runtime i przygotowanie wycinków** — dodać `queryEvents`, `prepareEventSlice`, catch-up w `timelinePattern`, `playEventSlice` i zarządzanie głosami scrubu; przetestować transformacje wartości (sample/soundfont/synth/ogon), brak mutacji hapów, jednorazowość catch-upu, sprzątanie głosów, anulowanie tokenem i zachowanie przy błędach/brakującym samplu.
- [ ] **4. Silnik** — wpiąć `prepareCatchUp` w `playTrack`/`seekTrack` oraz nową semantykę scrubu w `beginScrub`/`updateScrub`/`endScrub`; dodać limity, deduplikację, tokeny i testy z atrapą runtime (seek od środka długiego zdarzenia i ogona, brak dubli przy `onset === S`, scrub od środka w obu kierunkach, zmiana pozycji w trakcie ładowania, Stop/nowy play/endScrub/seek race).
- [ ] **5. Integracja, testy i dokumentacja** — zaktualizować testy App/atrapy, sprawdzić brak regresji UI (klik, klawiatura, drag/resize, podgląd znacznika), opisać w README nową semantykę i ograniczenia oraz usunąć z ograniczeń „brak retriggerowania długich zdarzeń” i „odtwarzanie od środka w scrubie”.
- [ ] **6. Dopracowanie i smoke** — pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: start od cyklu 0 i ze środka długiego `slow`, seek w trakcie i na pauzie w długie sample/soundfonty, ogony `release`, ogon naturalny sampla, scrub w środku zdarzenia w przód i w tył, sample z reverse/speed/loop, nakładające się klipy, szybki ruch i zatrzymanie kursora, przejście w ciszę, Stop/Escape, ładowanie sampla przy pierwszym użyciu oraz brak wycieku dźwięku po zakończeniu gestu.

## Kryteria ukończenia

- Start tracka i live seek z dowolnego cyklu `S` natychmiast odtwarzają wszystkie zdarzenia aktywne w `S` oraz ich słyszalne ogony od właściwego offsetu; zdarzenia z onsetem w `S` nie są dublowane, a po pełnym okresie wracają normalne onsety i pętla.
- Sample i soundfonty startują z pozycji odpowiadającej pozycji w zdarzeniu (z uwzględnieniem speed/transpose/unit/reverse/loop), a syntezatory grają pozostały czas i obwiednię bez kliknięcia; ograniczenia fazy modulacji są udokumentowane.
- Scrub zaczepiony lub poruszany wewnątrz długiego zdarzenia/ogona gra pełny wycinek od pozycji kursora w obu kierunkach, w tym sample od dowolnego miejsca w buforze; ruch w ciszy wycisza poprzedni wycinek, a nowy wycinek zastępuje poprzedni bez nakładania długich ogonów.
- Spóźnione przygotowanie sampla, szybki seek, Stop, Escape, edycja planu i nowy play nie zostawiają dźwięku ani nie odtwarzają nieaktualnego wycinka.
- Dotychczasowe zachowanie timeline'u, klawiatury, drag/resize klipów, podglądu i PlayerBara pozostaje bez regresji; format plików i workspace bez zmian.
- Nowe funkcje mają testy jednostkowe, runtime, silnika i integracyjne, a `pnpm test`, `pnpm lint` i `pnpm build` przechodzą.

## Ryzyka i otwarte kwestie

- **Offset sampli i soundfontów na wewnętrznym API:** `superdough` 1.4.0 nie wystawia prostego „start at offset” dla soundfontów, a pętle/reverse/`unit` sampli mają subtelną semantykę. Spike musi potwierdzić ścieżkę `begin`/strefy i wydajność ładowania; brak stabilnego rozwiązania dla soundfontów może ograniczyć sample-accurate do sampli i wymagać jawnego fallbacku.
- **Ogony efektowe:** pamięć reverb/delay na orbicie nie jest częścią zdarzenia i nie da się jej wiernie odtworzyć po seeku bez renderowania historii. MVP reanimuje ogon źródłowy i wysyłki od pozycji `S`; pełne odtworzenie ogona samego efektu po wygaśnięciu źródła może zostać osobną pozycją.
- **Wierność syntezy:** retrigger syntezatora odtwarza czas/obwiednię amplitudy, ale LFO, vibrato, envelope filtrów i pitch startują na nowo, więc brzmienie w środku długiego dźwięku może się różnić. Trzeba ocenić to słuchem w smoke i opisać w README.
- **Koszt głosów scrubu:** nowy orbit/gain na każdy trigger upraszcza pełny wycinek i sprzątanie, ale przy szybkim ruchu może obciążać Web Audio. Spike porówna go z pulą głosów lub ponownym użyciem magistrali; ewentualna zmiana nie może zostawić starych głosów ani spóźnionych triggerów.
- **Opóźnienie pierwszego sampla:** przygotowanie catch-upu może czekać na dekodowanie bufora, co wydłuża pierwszy seek; scrub może pominąć pierwszy wycinek, dopóki sample się ładuje (jak dotychczas). Cache metadanych i tokeny muszą zapobiegać grze nieaktualnej pozycji.
- **Wydajność zapytań i gęste wzorce:** okno ogonów i limit catch-upu ograniczają koszt, ale nakładające się długie zdarzenia mogą generować wiele wycinków przy starcie; testy i smoke muszą sprawdzić limity, polyphony i brak zawieszeń.
- **Granice i pętle:** jednorazowość syntetycznych hapów tylko w surowym cyklu `0`, zdarzenia kończące się dokładnie w `S`, pętla po `total` oraz stan po seeku z ostatniego cyklu wymagają testów integracyjnych na prawdziwym schedulerze, nie tylko na atrapie.

## Poza zakresem (kolejny backlog)

- Rekonstrukcja historii ogonów delay/reverb orbity po całkowitym wygaśnięciu źródła.
- Render offline timeline'u lub wycinków do bufora, granulacja, time-stretch, tape-style varispeed i odtwarzanie wstecz.
- Zapisywanie offsetów/pozycji w tracku, overrides per klip/blok, mikser i eksport audio.
- Automatyczne przewijanie timeline'u za playheadem i podczas scrubu.
- Ciągły scrub z klawiatury oraz seek/pozycja dla bloków solo.
