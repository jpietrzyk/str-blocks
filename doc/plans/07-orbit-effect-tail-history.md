# Plan 07 — Rekonstrukcja historii ogonów delay/reverb orbity po wygaśnięciu źródła

## Cel

Sprawić, żeby start tracka i live seek w pozycji `S` odtwarzały nie tylko aktywne źródła i ich ogony źródłowe (plan 06), ale też resztkowy, mokry ogon delay/reverb orbity pochodzący od zdarzeń sprzed `S`, nawet gdy ich bezpośrednie źródła już całkowicie wygasły.

Zakres MVP: ograniczona historia efektu renderowana w izolowanym `OfflineAudioContext` przez te same ścieżki `superdough`, osobne stem-y per orbita, brama historii odcinająca dopływ po `S`, syntetyczny głos odtwarzany razem z transportem, czyszczenie i priming pamięci orbit, testy, README oraz smoke w Chromium. Format `.track.yaml`, workspace, `Timeline`, klawiatura i wygląd bez zmian; scrub pozostaje suchy.

## Decyzje

- **Renderujemy tylko historię efektu, nie cały timeline:** dla pozycji `S` bierzemy zdarzenia z ograniczonego okna sprzed `S`, przepuszczamy ich źródła przez te same łańcuchy `superdough` i orbit w `OfflineAudioContext`, ale przechwytujemy wyłącznie mokre wyjście `delay`/`reverb` orbity. Nie piszemy własnego syntezatora ani konwolucji w JS i nie renderujemy pełnego timeline’u ani eksportu audio. To wąski, ograniczony czasowo pre-roll historii.
- **Pamięć efektu jest wspólna dla orbity, więc liczona jest jako superpozycja:** wierny podział to „mokry ogon od wejścia sprzed `S`” plus „mokry ogon od wejścia po `S`”. Historia jest wypiekana w bufor, a przyszłe źródła (catch-up z planu 06 i normalne zdarzenia z patternu) trafiają do świeżej orbity po `S`; ich wysyłki sumują się z wypieczonym ogonem. Dzięki temu nie dublujemy mokrego sygnału, gdy zdarzenie z onsetem przed `S` trwa jeszcze po `S`.
- **Brama historii na granicy `S`:** w offline’owym orbitcie wstawiamy gain zamykany dokładnie w `S` (czas offline = `H`), który odcina wysyłki do `delay`/`reverb` od źródeł nadal grających po `S`, ale pozwala węzłom efektu dalej wybrzmiewać. Źródła są schedulowane normalnie (bez sztucznego skracania i wywoływania `release` w `S`), więc ich przebieg przed `S` jest identyczny z ciągłą grą; ogon po `S` pochodzi wyłącznie z wejścia sprzed `S`.
- **Stan efektu jest odtwarzany z profilu na `S` i współdzielony z żywą orbitą:** offline render kończy się z efektywnymi parametrami orbity (czas/feedback delay, długość/IR reverb, wysyłki). Przed startem transportu stara pamięć orbity jest czyszczona przez podmianę na świeży `Orbit`, a nowy orbit dostaje ten sam profil i ten sam bufor IR. Dzięki temu przyszłe zdarzenia, które nie podają jawnie `roomsize`/`roomfade`/`ir`, zachowują się jak w ciągłej grze, a ogon wypieczony i ogon przyszły używają spójnego pogłosu. Zmiana profilu przez przyszłe zdarzenie nie jest już przenoszona na wypieczony ogon (patrz ograniczenia).
- **Braki historii nie są „domyślane” z bieżącej pamięci:** `hush()` w Strudeli zatrzymuje scheduler, ale nie czyści pamięci delay/reverb na orbicie ani nie zatrzymuje już zaplanowanych źródeł. Start/seek robi więc własny, kontrolowany reset pamięci efektów; resztki z poprzedniej pozycji nie mieszają się z rekonstrukcją, a ewentualny stary głos jest wyciszany krótkim fade przed odpięciem.
- **Ograniczone okno i horyzont:** historia oraz pozostały ogon są liczone z parametrów efektu i ograniczane do `EFFECT_TAIL_MAX_SECONDS` (startowo 16 s). Dla delay liczy się liczbę słyszalnych ech z `delayfeedback` do progu około -60 dB (`0.001`) i czas `delaytime`/`delaysync`; dla reverb generowanego długość IR to ok. `1.5 * roomsize` (domyślnie 3 s), a dla `ir` z sampla czysta funkcja używa konserwatywnego capa, który runtime może zawęzić po odczycie długości bufora. Starsze echo lub dłuższy pogłos są ucinane z fade-out na końcu horyzontu i opisane w README.
- **Tylko orbity, tylko transport:** rekonstrukcja dotyczy top-level wysyłek `room`/`delay` na orbitę, dla startu/seeku tracka. Per-note łańcuchy `FX` nadal kształtują źródło w renderze historii, ale nie mają osobnej rekonstrukcji pamięci. Scrub pozostaje suchy i nie renderuje historii, żeby nie zwiększać kosztu gestu i zachować kontrakt z planów 05–06.
- **Brak zapisu przeszłości i brak zawijania pętli:** historia jest wyliczana deterministycznie z zapytania patternu w `[max(0, S - H), S)`, bez rejestrowania faktycznie zagranej historii i bez sięgania do poprzedniego przebiegu pętli. Po naturalnym przejściu przez koniec tracka pamięć żywej orbity działa już normalnie; rekonstrukcja dotyczy pierwszego wejścia w `S`.
- **Determinizm i odporność:** zdarzenia są schedulowane w czasie rosnącym, stabilnie, z zachowaniem `cps` i cyklu do faz modulacji. Limit historii `EFFECT_TAIL_MAX_EVENTS` (startowo 256), limit orbit `EFFECT_TAIL_MAX_ORBITS` (startowo 4) i brak efektów w oknie pozwalają pominąć render dla suchych tracków. Błąd renderu, brak obsługi `OfflineAudioContext` lub przerwanie tokenem loguje ostrzeżenie i wraca do zachowania z planu 06, nie blokując startu ani seeku.
- **Poza formatem i UI:** pozycja, okno historii, bufory i profile nie trafiają do pliku, workspace ani transportu. Jedyna zmiana UI to istniejący stan „Uruchamianie...” również dla seeku/wznowienia w trakcie przygotowania historii; `Timeline` i `TrackEditor` nie zmieniają maszyny gestów.

## Semantyka i matematyka

Nowy, czysty moduł `src/domain/effectTail.ts`:

```ts
export const EFFECT_TAIL_MAX_SECONDS = 16;
export const EFFECT_TAIL_SOURCE_LOOKBACK_SECONDS = 8;
export const EFFECT_TAIL_MAX_EVENTS = 256;
export const EFFECT_TAIL_MAX_ORBITS = 4;
export const EFFECT_TAIL_DECAY_THRESHOLD = 0.001;
export const EFFECT_TAIL_FADE_IN_SECONDS = 0.004;
export const EFFECT_TAIL_FADE_OUT_SECONDS = 0.05;

interface OrbitEffectProfile {
  orbit: number;
  hasDelay: boolean;
  delaySeconds: number;
  delayFeedback: number;
  hasRoom: boolean;
  reverbSeconds: number; // oszacowanie z roomsize/IR do wyboru okna i budżetu
}

interface OrbitEffectWindow {
  orbit: number;
  historyStartCycle: number;
  historySeconds: number;
  tailSeconds: number;
}

function orbitEffectProfile(value: Record<string, unknown>, cps: number): OrbitEffectProfile | null;
function delayEchoes(feedback: number, threshold?: number): number;
function orbitEffectWindows(
  profiles: readonly OrbitEffectProfile[],
  atCycle: number,
  cps: number,
): OrbitEffectWindow[];
function selectEffectHistoryEvents<T extends { at: number; durationCycles: number }>(
  events: readonly T[],
  fromCycle: number,
  atCycle: number,
): T[];
```

Zasady:

- `orbit` to `value.orbit` sprowadzone do skończonej liczby całkowitej (domyślnie `1`); profil powstaje tylko, gdy `delay > 0` z poprawnym `delaytime`/`delaysync` i `delayfeedback > 0` albo `room > 0`. `delayfeedback` jest clampowany do `0..0.98` jak w `superdough`; `delaySeconds = delaytime ?? (delaysync / cps)`.
- `delayEchoes(feedback)` dla `0 < feedback < 0.98`: `ceil(log(threshold) / log(feedback))`; echo poza progiem traktujemy jako niesłyszalne. Dla `feedback <= 0` wynik to `0`, dla bardzo małego feedbacku liczba ech jest ograniczana przez cap czasu.
- `historySeconds` to maksimum z `k * delaySeconds` (historia potrzebna do dojścia do `S` z ogonem delay) i długości pogłosu; `tailSeconds` to maksimum z `(k + 1) * delaySeconds` i długości pogłosu. Oba są clampowane do `EFFECT_TAIL_MAX_SECONDS`; `historyStartCycle = max(0, atCycle - historySeconds * cps)`. Ogon może wyjść poza koniec timeline’u i tam wybrzmiewać normalnie.
- `selectEffectHistoryEvents` bierze zdarzenia z onsetem ściśle przed `atCycle` (`onset < atCycle - eps`), w oknie `[fromCycle, atCycle)`; zdarzenia z onsetem równym `S` zostają wyłącznie dla żywego schedulera. Osobne okno źródłowe `EFFECT_TAIL_SOURCE_LOOKBACK_SECONDS` pozwala znaleźć zdarzenia rozpoczęte przed `historyStartCycle`, których naturalny ogon sampla wciąż wchodzi w okno historii.
- Próg, fade’y, limity i okna są stałymi startowymi strojonymi w spike’u; nic z tego nie trafia do formatu tracka ani workspace.

## Runtime i silnik

`src/audio/types.ts`:

```ts
interface EffectTailRenderOptions {
  cps: number;
  atCycle: number;
  isCancelled?: () => boolean;
}

interface PreparedEffectTail {
  orbit: number;
  buffer: AudioBuffer;
  tailSeconds: number;
  holdCycles: number;       // tailSeconds * cps
  audibleEndCycles: number; // atCycle + holdCycles
  profile: OrbitEffectProfile;
}

interface StrudelRuntime {
  // dotychczasowe metody bez zmian
  renderEffectTails(
    pattern: unknown,
    options: EffectTailRenderOptions,
  ): Promise<PreparedEffectTail[]>;
  resetOrbitEffects(profiles?: readonly OrbitEffectProfile[]): void;
  stopEffectTails(): void;
  timelinePattern(
    clips: PatternClip[],
    totalLength: number,
    startCycle?: number,
    catchUp?: PreparedEventSlice[],
    effectTails?: PreparedEffectTail[],
  ): unknown;
}
```

`src/audio/runtime.ts`:

- `renderEffectTails` pyta bazowy pattern o zdarzenia w oknie z zapasem na ogon źródłowy, wybiera zdarzenia z wysyłkami przez czyste funkcje z `effectTail.ts` i dla każdej orbity (posortowanej stabilnie, z limitem) uruchamia render w sandboxie `OfflineAudioContext` o `sampleRate` żywego kontekstu:
  - tymczasowo podmienia globalny kontekst/kontroler `superdough` na offline’owy, bez zamykania żywego kontekstu (inaczej niż `renderPatternAudio`), w bloku `finally` zawsze przywraca poprzednie wartości i nie zostawia podmiany przy anulowaniu/błędzie;
  - używa własnego kontrolera/orbitu, który nie podłącza surowego wejścia do wyjścia, a zamiast tego przechwytuje tylko `delayGain`/`reverbNode` docelowej orbity do bufora offline; brama gain zamyka wysyłki w czasie `H = (S - historyStartCycle) / cps`;
  - zdarzenia onsetem w oknie scheduluje oryginalne sklonowane wartości, a zdarzenia rozpoczęte przed oknem przygotowuje przez `prepareEventSlice` na początku okna (jeśli wycinek już wygasł, pomija); zdarzenia aktywne po `S` grają dalej, ale ich wysyłki są już odcięte bramą;
  - wywołuje `superdough` w kolejności czasu rosnącego z `cps` i oryginalnym cyklem/offsetem, czeka na gotowość IR (generator `reverbGen` jest asynchroniczny) i nie uruchamia `startRendering`, dopóki bufory/IR nie są gotowe;
  - wycina ramki `[H, H + R]`, upewnia się, że wynik nie jest ciszą, skraca końcową ciszę, nakłada fade-in/fade-out i zwraca `PreparedEffectTail` wraz z profilem oraz efektywnym buforem IR użytym w renderze. Bufor jest tworzony w kontekście żywym/niezależnym od offline’owego, żeby dało się go odtworzyć po przywróceniu kontekstu.
- `resetOrbitEffects` tworzy świeże `Orbit` dla orbit transportowych (pomija wysokonumerowane orbit-y scrubu i głosów pomocniczych), wycisza stare wyjścia krótkim fade i odpina je po fade, a nowe orbit-y priminguje profilem z ostatniego renderu, w tym tym samym buforem IR. Dzięki temu znika stara pamięć delay/reverb i przyszłe zdarzenia bez jawnych parametrów pogłosu nie generują innego pokoju.
- Nowy wewnętrzny dźwięk `__str_blocks_effect_tail` (rejestrowany jak `__str_blocks_retrigger`) odtwarza przygotowany bufor jako `AudioBufferSourceNode` z gainem przez normalny `superdough` na docelowej orbicie, z `room: 0` i `delay: 0` (bez podwójnych wysyłek). Dzięki temu głos przechodzi przez wyjście orbity, więc przyszłe `duckorbit`/gain orbity nadal na niego działają.
- `timelinePattern(..., catchUp, effectTails)` dokłada syntetyczne hapy ogonów tylko do zapytania obejmującego surowy cykl `0`, z `whole = [0, holdCycles]` i `part` przyciętym do zapytania (wspólny mechanizm z catch-up z planu 06). Hapy ogonów nie powtarzają się w kolejnych pętlach ani w późniejszych zapytaniach schedulera. Stare wywołania z czterema argumentami działają bez zmian.
- `stopEffectTails` wycisza krótkim fade i zatrzymuje aktywne głosy wypieczonych ogonów, usuwa je z listy i sprząta węzły; naturalne zakończenie bufora też je usuwa. `renderEffectTails` sprawdza token anulowania między zdarzeniami, przed `startRendering`, po nim i przed zwróceniem wyniku; późny render nie może już zagrać ani podmienić pamięci orbity.
- W `src/types/strudel.d.ts` dopisujemy typy do pól `Orbit` (`delayNode`, `reverbNode`, `getDelay`, `getReverb`, `sendDelay`, `sendReverb`), kontrolera offline, rejestracji dźwięku i ewentualnych pomocników `superdough` używanych w sandboxie.

`src/audio/engine.ts`:

- Wspólny helper `prepareEffectTails(prepared, cycle, isCancelled)`:
  1. dla `cycle <= 0` zwraca pustą listę (nie ma historii efektu przed początkiem);
  2. pyta runtime `renderEffectTails(basePattern, { cps, atCycle: cycle, isCancelled })`;
  3. sprawdza token po każdym await i zwraca pustą listę przy anulowaniu lub błędzie.
- `performPlayTrack` i `performSeekTrack` po `prepareCatchUp` przygotowują ogony efektów. Przed `playPattern` wołają `resetOrbitEffects(profile)` oraz `timelinePattern(prepared.clips, prepared.totalLength, cycle, catchUp, effectTails)`. Dla `cycle === 0` nadal resetują pamięć starych orbitów, ale nie renderują historii ani nie dodają syntetycznych ogonów. `ensurePrepared` i reuse skompilowanej sesji pozostają bez zmian; seek nadal nie eval’uje bloków ani nie zmienia CPM.
- `stop`, nowy `play`/`playTrack`, `seekTrack` i `beginScrub` wołają `stopEffectTails()` oraz unieważniają trwający render tak, żeby stary głos ani spóźniony wynik nie został po zmianie pozycji. Szybki seek/Stop w trakcie renderu historii nie może uruchomić starego patternu ani zostawić podmienionego kontekstu.
- Scrub w `beginScrub`/`updateScrub`/`endScrub` pozostaje suchy i nie renderuje historii efektów; `beginScrub` nadal zatrzymuje transportowy ogon i czyści stare głosy. Błąd renderu historii jest logowany i traktowany jak brak ogonów — start/seek działa z mechanizmem planu 06.
- Testy z atrapą runtime sprawdzają: render historii dla `cycle > 0`, brak renderu dla `cycle === 0` i suchych tracków, przekazanie `effectTails` do `timelinePattern`, reset orbitów przy starcie/seeku, brak renderu w scrubie, fallback przy odrzuconym renderze, kolejność `prepareCatchUp`/`prepareEffectTails`/`playPattern` oraz wyścigi seek/Stop/nowy play/beginScrub/edycja w trakcie renderu. W testach runtime dochodzą: filtrowanie zdarzeń wysyłek, brama zamykana w `S`, schedulowanie aktywnego zdarzenia przed oknem, brak mutacji hapów, wycinanie i fade bufora, jeden raz w surowym cyklu `0`, wywołanie tylko dla orbity docelowej, odtworzenie błędu i przywrócenie globalnego kontekstu.

## App, Timeline i PlayerBar

- `App` nie dostaje nowych stanów muzycznych ani pól w tracku. `handleSeekTrack` i `resumeTrackPlayback` ustawiają istniejący `playBusy` na czas oczekiwania na `seekTrack` (żeby PlayerBar pokazał „Uruchamianie...” podczas renderu historii) i zdejmują go po odpowiedzi, z zachowaniem dotychczasowych tokenów `playRequestRef`/`scrubRequestRef`; Stop w trakcie przygotowania nadal anuluje operację.
- `Timeline` i `TrackEditor` nie zmieniają maszyny pointerów, podglądu znacznika ani callbacków; scrub nadal używa swojej magistrali i suchego odsłuchu.
- `PlayerBar` zachowuje dotychczasowe statusy; nowy jest tylko fakt, że busy może się pojawić również podczas seeku/wznowienia. Nie dodajemy nowych kontrolek ani `aria-live` aktualizowanego co ramkę.
- Testy integracyjne App z atrapą silnika sprawdzają busy przy seeku z długim oczekiwaniem, jego zdjęcie po sukcesie/błędzie, anulowanie przez Stop i brak zmiany wyglądu/gestów UI.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/effectTail.ts` | Nowy moduł: profile orbit, liczba ech i horyzont delay/reverb, okna historii, selekcja zdarzeń wysyłek, stałe i limity |
| `src/audio/types.ts` | `EffectTailRenderOptions`, `PreparedEffectTail`, nowe metody `StrudelRuntime`, opcjonalny `effectTails` w `timelinePattern` |
| `src/audio/runtime.ts` | Sandbox offline, kontroler/orbit przechwytujący mokre wyjście i brama historii, ekstrakcja i fade buforów, reset/priming orbit, syntetyczny dźwięk ogona i sprzątanie |
| `src/audio/engine.ts` | `prepareEffectTails` dla startu/seeku, reset orbitów, przekazanie ogonów do timeline’u, anulowanie i sprzątanie przy Stop/play/scrub |
| `src/types/strudel.d.ts` | Typy wnętrza `Orbit`, kontrolera offline i pomocników potrzebnych do renderu historii |
| `src/App.tsx` | Busy dla seeku/wznowienia w trakcie przygotowania historii, bez nowych stanów muzycznych |
| `README.md` | Opis rekonstrukcji ogonów efektu, ograniczeń okna/profilu/pętli i scrubu; usunięcie ograniczenia „brak rekonstrukcji pamięci delay/reverb” |
| `doc/index.md` | Wpis o planie 07 |
| Testy | Nowe testy `effectTail`, runtime (fake offline audio), engine i App; aktualizacja atrap `StrudelRuntime` |

## Etapy

- [ ] **1. Spike i kontrakt renderu historii** — w Chromium i testem wzorca potwierdzić: render historii w `OfflineAudioContext` przez `superdough` działa bez zamykania żywego kontekstu i bez trwałego podmienienia globali; `activeSoundSources`/polyphony i worklety nie psują żywego audio; `reverbGen` zdąży ustawić IR przed `startRendering`; własny orbit/controller przechwytuje tylko mokre `delay`/`reverb`, brama w `S` odcina przyszłe wysyłki, a wycięty ogon zgadza się z renderem referencyjnym; można współdzielić/primingować ten sam bufor IR na żywej orbicie; syntetyczny hap ogona startuje razem z catch-up i podlega duckingowi orbity. Zmierzyć koszt 16 s + 16 s dla 1–4 orbit i ustalić stałe, fade’y, limity oraz typy.
- [ ] **2. Czysta logika historii efektu** — dodać `src/domain/effectTail.ts` i testy profili (delay/room, aliasy, domyślne `delaysync`/feedback, clamp), liczby ech i progów, okien i capów, clampu historii do `0`, zdarzeń na granicach `onset = S`, zdarzeń bez wysyłek, długich źródeł wchodzących w okno, wielu orbit i limitów, pustych/błędnych danych.
- [ ] **3. Runtime i render historii** — dodać sandbox offline, bramę i przechwytywanie mokrych stemów, ekstrakcję/fade, `renderEffectTails`, reset/priming orbitów, rejestrację dźwięku ogona, `stopEffectTails` i obsługę `effectTails` w `timelinePattern`; przetestować wycinanie, brak mutacji, jednorazowość w cyklu `0`, brak powtarzania w pętli, błędy, anulowanie i sprzątanie bez wycieku kontekstu.
- [ ] **4. Silnik** — wpiąć `prepareEffectTails` i reset orbitów w `playTrack`/`seekTrack`, sprzątanie w `stop`/`play`/`beginScrub`, brak renderu dla `cycle === 0` i scrubu, fallback do planu 06; dodać testy z atrapą runtime dla kolejności, limitów, błędów i wyścigów seek/Stop/nowy play/scrub.
- [ ] **5. Integracja, UI i dokumentacja** — dodać busy dla seeku/wznowienia i testy App, sprawdzić brak regresji `Timeline`/`TrackEditor`/formatu, opisać w README nową semantykę i ograniczenia oraz usunąć z ograniczeń „brak rekonstrukcji pamięci delay/reverb po wygaśnięciu źródła”.
- [ ] **6. Dopracowanie i smoke** — pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: krótki dźwięk z długim `room` i `delay` zapytany po wygaśnięciu źródła, porównanie z naturalnym wybrzmieniem, delay z różnym feedbackiem, sample/synth/soundfont, długie zdarzenie przechodzące przez `S`, wiele orbit i ducking, granice `cycle = 0`/początek tracka/koniec pętli, suchy track bez opóźnienia, scrub nadal suchy, szybkie seeki/Stop/edycja w trakcie renderu, pierwszy seek i powtarzalność, brak starych ogonów po zmianie pozycji.

## Kryteria ukończenia

- Start/seek w pozycji `S` odtwarza resztkowy mokry ogon `delay`/`reverb` orbity pochodzący ze zdarzeń sprzed `S`, również gdy ich źródła całkowicie wygasły; ogon jest zsynchronizowany z transportem i nie zawiera surowego źródła ani dodatkowego pogłosu z przyszłych zdarzeń.
- Zdarzenia z onsetem w `S` nie są dublowane, zdarzenia aktywne po `S` mają tylko jedną ścieżkę wysyłki (przeszłość z wypieczonego ogona, przyszłość z żywej orbity), a ich ogony źródłowe z planu 06 działają bez zmian.
- Dla generowanego i próbkowego pogłosu oraz delay z `delaytime`/`delaysync`/feedbackiem rekonstrukcja jest słyszalna, poziomowo spójna i ograniczona do skonfigurowanego okna; profile i IR są spójne między wypieczonym ogonem a żywą orbitą.
- Reset pamięci orbitów i sprzątanie głosów zapobiegają mieszaniu starego pogłosu/delayu po seeku, Stopie, nowym play, edycji i rozpoczęciu scrubu; spóźniony render nie odtwarza dźwięku ani nie podmienia kontekstu.
- Tracki bez efektów i pozycja `cycle = 0` nie płacą za render historii; błąd renderu nie blokuje startu/seeku i kończy się zachowaniem z planu 06.
- Scrub pozostaje suchy, a format plików, workspace, `Timeline`, `TrackEditor`, klawiatura i wygląd `PlayerBar` pozostają bez regresji; `pnpm test`, `pnpm lint` i `pnpm build` przechodzą, README opisuje nowe możliwości i ograniczenia.

## Ryzyka i otwarte kwestie

- **Globalny kontekst `superdough` i współbieżność:** `superdough` korzysta z modułowych globali (`getAudioContext`, kontroler, `activeSoundSources`). Spike musi potwierdzić bezpieczne podmienienie ich na czas renderu, przywracanie w `finally`, brak wpływu na polyphony/żywe źródła oraz to, że Stop/endScrub/scenariusz anulowania w trakcie renderu nie użyją offline’owego kontekstu. Jeśli sandbox okaże się zbyt ryzykowny, trzeba zawęzić go do pojedynczego, serializowanego kroku albo przenieść render do izolowanego środowiska.
- **Losowość i asynchroniczność IR:** `reverbGen` generuje IR z `Math.random` i przez callback/nested `OfflineAudioContext`. Bez współdzielenia/primingu living orbit mógłby mieć inny pogłos niż bufor historii. Sprawdzić reużycie bufora IR i sposób oczekiwania na gotowość; w razie braku stabilnej ścieżki udokumentować tolerancję barwową albo ograniczyć rekonstrukcję.
- **Wydajność i opóźnienie:** render historii (do 2 × 16 s, konwolucja, sample/soundfonty, kilka orbit) może wydłużyć pierwszy seek/start. Limity, capy, pomijanie suchych tracków, adaptacyjne okna i ewentualny mały cache ostatnich wyników trzeba ocenić w spike’u; jeśli opóźnienie będzie odczuwalne, priorytetem jest skrócenie okna/horyzontu i feedback, a nie rezygnacja z tokenów i poprawności.
- **Zamrożony profil i zmiany po `S`:** jeśli przyszłe zdarzenie zmieni `delaytime`/`delayfeedback`/`roomsize`/`ir`, wypieczony ogon nie przejdzie przez tę zmianę. MVP używa profilu z `S`; w smoke trzeba ocenić, czy zmiana brzmi akceptowalnie, czy potrzebne jest wcześniejsze wygaszenie wypieczonego ogona przy zmianie profilu.
- **Długie ogony i przycięcie:** feedback bliski `0.98`, duże `roomsize` lub długie sample mogą przekroczyć limit 16 s. Fade-out na końcu horyzontu jest świadomym ucięciem; trzeba sprawdzić słuchem brak kliknięcia i opisać limit w README.
- **Wierność historii i wzorce niedeterministyczne:** historia jest wyliczana z patternu, więc `rand`/`irand`/losowe sample mogą przy seeku dać inną, ale poprawną dla zapytania przeszłość; nie odtwarzamy faktycznie zagranej historii. Podobnie źródła aktywne przed początkiem okna są przycinane wycinkiem retriggeru aproksymującym modulacje syntezatora. Ograniczenia te należy opisać i uwzględnić w smoke.
- **Pamięć i sprzątanie:** bufory ogonów i stare węzły orbity muszą być zwalniane po zakończeniu, seeku, Stopie i błędzie; długie bufory w cache mogą szybko rosnąć. Testy i smoke powinny sprawdzić brak wycieku dźwięku oraz rozsądny rozmiar pamięci po wielokrotnych seekach.

## Poza zakresem (kolejny backlog)

- Mokre ogony i rejestracja historii dla scrubu — scrub nadal gra sucho i bez renderu historii.
- Rekonstrukcja historii z poprzedniego przebiegu pętli przy seeku blisko początku tracka oraz zapisywanie/rejestrowanie faktycznie zagranej historii.
- Osobna rekonstrukcja pamięci per-note łańcuchów `FX` (poza orbitalnymi wysyłkami `room`/`delay`), pełny render offline timeline’u, eksport audio, time-stretch, granulacja i varispeed.
- Automatyczne śledzenie zmian parametrów efektu w przyszłości, overrides/mikser per orbita/klip, zapis profilu lub okna w tracku, kontrola UI parametrów rekonstrukcji.
