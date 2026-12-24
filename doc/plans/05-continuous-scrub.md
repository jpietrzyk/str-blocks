# Plan 05 — Ciągłe scrubowanie playheadem i odsłuch „scratch”

## Cel

Dać użytkownikowi odsłuch pozycji timeline'u podczas przeciągania playheada: ruch w przód i w tył ma natychmiast odtwarzać dźwięki mijanych zdarzeń („scratch”), a chwytając playhead lub znacznik startu można odsłuchać dowolne miejsce również wtedy, gdy track nie gra.

Po zwolnieniu gestu track, który grał, wznawia odtwarzanie od nowej zaokrąglonej pozycji; track zatrzymany tylko zmienia cel startu. Zwykłe kliknięcie linijki nadal robi seek lub ustawia start, a przeciąganie klipów nadal służy wyłącznie edycji.

Zakres MVP: scrub gdy track gra i gdy nie gra, leniwe przygotowanie patternów dla zatrzymanego tracka, własna magistrala odsłuchu, obsługa myszy/pena z pointer capture, anulowanie przez Escape/pointercancel, podświetlanie aktywnych klipów i status w PlayerBarze, testy oraz README. Bloki solo pozostają bez zmian.

## Decyzje

- **Scratch to odsłuch zdarzeń, nie render strumienia audio:** podczas przeciągania nie uruchamiamy ponownie transportu ani nie przewijamy wyrenderowanego bufora. Silnik pyta bazowy pattern timeline'u o onsety przekroczone między poprzednią a nową pozycją kursora i natychmiast odtwarza krótki wycinek każdego wybranego zdarzenia od jego onsetu. Ruch w tył przekracza te same zdarzenia ponownie, co daje efekt „scratch”. Nie ma zmiany tempa, odtwarzania wstecz, time-stretch ani renderowania offline.
- **Bez odtwarzania od środka:** scrub nigdy nie startuje długiego zdarzenia od środka. Zdarzenie, którego onset minęliśmy wcześniej niż w oknie zaczepienia, jest niesłyszalne do następnego onsetu — to spójne z ograniczeniem seeku z planu 04, a pełny retrigger pozostaje osobną pozycją.
- **Zaczepienie daje natychmiastowy dźwięk:** przy rozpoczęciu gestu odtwarzamy raz najpóźniejszy onset z ostatniego pół cyklu przed kursorem (bez zawijania przez koniec timeline'u). Dzięki temu złapanie playheada w środku klipu od razu gra, a potem dźwięk pojawia się tylko przy przekraczaniu kolejnych onsetów.
- **Jeden onset na odcinek ruchu:** dla odcinka `prev → next` wybieramy onset najbliższy nowemu kursorowi w kierunku ruchu. Przy gęstym wzorcu lub szybkim przeciąganiu dodatkowo ograniczamy odtwarzanie do jednego dźwięku na około 35–40 ms. Kursor zatrzymany nie generuje dźwięku poza wybrzmieniem ostatniego wycinka. Zmiana kierunku może od razu ponownie odtworzyć onset, na który wracamy.
- **Granice przekroczenia:** przy ruchu w przód onset jest zaliczany, gdy `prev < at <= next`; przy ruchu w tył, gdy `next <= at < prev`. Pozycja startowa odcinka nie jest liczona ponownie, pozycja docelowa jest. Dzięki temu granice klipów, przerwy i cofanie się nie dublują zdarzeń w tym samym kierunku.
- **Kształt wycinka:** zdarzenie gra od onsetu przez `min(czas zdarzenia, ok. 170 ms)`, z `release` ograniczonym do ok. 30 ms. Zachowujemy instrument/sample, bank, gain i filtry, ale wyłączamy wysyłki `room`/`delay`, żeby odsłuch był krótki i suchy, a powtarzane wycinki nie zamulały miksu. Wartości są punktem startowym do strojenia w spike'u i smoke.
- **Osobna magistrala scratch:** dźwięki scrubu trafiają na dedykowany, wysokonumerowany orbit z własnym gainem, niezależnym od transportu. Każdy gest dostaje nowy orbit; zakończenie gestu robi krótki fade (ok. 15 ms) i odcina magistralę. Dzięki temu zaplanowane dźwięki i wolno ładujące się sample ze starego gestu nie wyciekną do nowego ani po Stopie. Nie wołamy w tym celu `setPattern`, `playPattern`, `seekTrack` ani `setcps`.
- **Cykl podczas przeciągania:** znacznik i kursor scrubu używają pozycji ułamkowej w przedziale `[0, total)`, bez zawijania; wyjście poza krawędź canvasu jest clampowane. Pozycja w nagłówku i PlayerBarze to `floor`, jak dziś. Po zwolnieniu pozycja jest zaokrąglana do najbliższego całkowitego cyklu z zakresu `0..total-1`; nie rozszerzamy transportu o ułamkowy seek.
- **Tryb „gra”:** rozpoczęcie scrubu zatrzymuje bieżący scheduler (`hush`), ale zachowuje skompilowaną sesję tracka. Po zwolnieniu App woła `seekTrack` z zaokrągloną pozycją i odtwarzanie trwa dalej. Jeśli złapany playhead należał do tracka z listy, ale otwarty szkic ma inną sygnaturę planu, traktujemy to jak odtwarzanie innego źródła: zatrzymujemy je i nie wznawiamy po geście.
- **Tryb „nie gra”:** przeciąganie znacznika startu lub linijki odtwarza scratch, ale po zwolnieniu track pozostaje zatrzymany, a nowa zaokrąglona pozycja staje się celem kolejnego startu. Patterny są kompilowane leniwie przy pierwszym scrubie; gdy track był już grany albo przygotowany, korzystamy z gotowej sesji.
- **Anulowanie gestu:** Escape, `pointercancel` lub utrata pointer capture przerywa scrub. Gdy track grał, wznawiamy go od pozycji złapanej w chwili rozpoczęcia przeciągania (zaokrąglonej), więc anulowanie nie przeskakuje na miejsce porzucone kursorem. Gdy track nie grał, cel startu zostaje bez zmian.
- **Kliknięcie kontra przeciąganie:** kliknięcie linijki lub pustego toru nadal działa jak dotychczas. Gest staje się scrubem po przekroczeniu progu ruchu (ok. 4 px); złapanie uchwytu playheada lub znacznika startu zaczyna scrub od razu. Klipy, ich resize i klawiatura linijki zachowują obecne zachowanie.
- **Przygotowanie i błędy:** start scrubu przy zatrzymanym tracku może chwilę potrwać, jeśli trzeba skompilować bloki; PlayerBar pokazuje wtedy stan przygotowania, a pierwsze ruchy są buforowane i odtwarzane po gotowości, o ile gest nadal trwa. Brakujący blok lub pusty plan oznacza brak odsłuchu, ale nie blokuje samego ustawiania pozycji; błąd kompilacji kończy scrub komunikatem w istniejącym miejscu na błędy odtwarzania.
- **Poza formatem pliku:** pozycja scrubu, zaznaczenie i sposób wejścia nie są zapisywane w `.track.yaml` ani w workspace. Po odświeżeniu, zmianie tracka lub zamknięciu aplikacji liczy się tylko dotychczasowy stan transportu.

## Semantyka i matematyka

Nowy, czysty moduł `src/domain/scrub.ts`:

```ts
function clampScrubCycle(cycle: number, totalLength: number): number; // [0, total)
function snapScrubCycle(cycle: number, totalLength: number): number; // najbliższy całkowity z 0..total-1
function scrubDirection(from: number, to: number): -1 | 0 | 1;
function selectScrubOnset<T extends { at: number }>(
  onsets: readonly T[],
  from: number,
  to: number,
  direction: -1 | 1,
): T | null;
function selectGrabOnset<T extends { at: number }>(
  onsets: readonly T[],
  cycle: number,
  lookbehind: number,
): T | null;
```

Zasady:

- `clampScrubCycle` mapuje piksel kursora na cykl i ogranicza go do `[0, total)`; wartość na samej prawej krawędzi musi pozostać w zakresie, żeby `floor` dawał ostatni cykl, a nie zawinięcie do `0`.
- `snapScrubCycle` używa `Math.round` i clampu do `total - 1`; np. `11.9` przy `total = 12` daje `11`, a `4.5` daje `5`.
- `selectScrubOnset` przyjmuje onsety zwrócone dla domkniętego przedziału `[min(from, to), max(from, to)]`, odrzuca pozycję startową i wybiera najbliższą pozycji docelowej. `selectGrabOnset` wybiera najpóźniejszy onset w `[cycle - lookbehind, cycle]`, obcięty do `0..cycle`.
- Wspólne stałe startowe: próg gestu `4 px`, okno zaczepienia `1/2 cyklu`, minimalny odstęp triggerów `35–40 ms`, maksymalny czas wycinka `160–180 ms`, maksymalny release `30 ms`, lead wyzwalania `25–30 ms`, fade magistrali `15 ms`. Nic z tego nie trafia do formatu pliku; wartości możemy dostroić w spike'u bez zmiany kontraktu.

## Runtime i silnik

`src/audio/types.ts`:

```ts
interface ScrubEvent {
  at: number; // absolutny cykl onsetu na timeline
  durationCycles: number;
  handle: unknown; // nieprzezroczysty uchwyt hapa dla runtime
}

interface ScrubPlayOptions {
  cps: number;
  maxDurationSeconds: number;
  releaseSeconds: number;
  leadSeconds: number;
}

interface StrudelRuntime {
  // dotychczasowe metody bez zmian
  queryScrubEvents(
    pattern: unknown,
    fromCycle: number,
    toCycle: number,
    cps: number,
  ): ScrubEvent[];
  beginScrubBus(): void;
  playScrubEvent(event: ScrubEvent, options: ScrubPlayOptions): Promise<unknown>;
  endScrubBus(): void;
}
```

`src/audio/runtime.ts`:

- `queryScrubEvents` pyta bazowy pattern timeline'u (offset `0`, bez `.early(startCycle)`) przez `queryArc` i zwraca tylko hapy z onsetem, posortowane rosnąco po cyklu onsetu. Zakres jest domknięty z obu stron — kontrakt „cel wliczony” wymaga potwierdzenia w spike'u i testach granic. Zapytanie nie zmienia tempa ani stanu transportu.
- `playScrubEvent` klonuje wartość hapa przed nadaniem `orbit`, `release`, `room: 0`, `delay: 0`, żeby nie mutować wyniku zapytania. Wywołuje `superdough` bezpośrednio z czasem `audioContext.currentTime + lead` i długością wycinka w sekundach; nie używa schedulera ani repl.
- `beginScrubBus` tworzy świeży orbit w wysokim zakresie i wpina go przez własny gain do wyjścia audio. `endScrubBus` wycisza gain i po fade odłącza stary orbit; kolejny gest używa nowego numeru, więc spóźnione `superdough` ze starego gestu nie mogą już niczego odegrać.
- Błędy pojedynczego triggera (np. sample jeszcze się ładuje) są logowane i nie przerywają gestu. Brak inicjalizacji runtime'u jest bezpieczny: `endScrubBus` nic nie robi.
- W `src/types/strudel.d.ts` dopisujemy typy do `Pattern.queryArc`, hapa, `superdough` oraz kontrolera/orbitu potrzebnego do magistrali.

`src/audio/engine.ts`:

```ts
beginScrub(plan: TrackPlaybackPlan, cycle: number): Promise<PlayResult>;
updateScrub(cycle: number): void;
endScrub(): void;
```

- Sesja jest rozdzielona na **przygotowany track** (`signature`, `clips`, `basePattern`, `totalLength`, `cpm`) i **aktywną sesję odtwarzania** (`prepared`, `startCycle`). `playTrack` i `beginScrub` korzystają ze wspólnego `ensurePrepared`: jeśli sygnatura planu się zgadza, patterny nie są kompilowane ponownie; zmiana CPM, klipów, bloków lub kodu bloku wymusza nową kompilację. `playTrack` dodatkowo ustawia `setcps` i startuje scheduler, a scrub używa `prepared.cps` tylko do wycinka.
- `beginScrub` unieważnia trwające play/seek (token), woła `hush`, zachowuje aktywną sesję tracka, jeśli plan się zgadza, i uruchamia nową magistralę scratch. Gdy przygotowanie jest gotowe od razu, odtwarza zaczepienie; w przeciwnym razie czeka na wspólną kompilację, buforując najnowszy kursor. Wynik `Promise` informuje App o gotowości lub błędzie, ale kolejne `updateScrub` nie czekają na kompilację.
- `updateScrub` jest synchroniczne i nie trafia do kolejki operacji: clampuje kursor, liczy odcinek względem poprzedniego kursora, pobiera onsety z runtime, wybiera jeden przez czystą funkcję, sprawdza limit czasu i wywołuje `playScrubEvent` bez czekania na wynik. To musi być tanie, bo pochodzi z gestu użytkownika.
- `endScrub` unieważnia token scrubu i odcina magistralę. Nie startuje transportu i nie czyści przygotowanego tracka; decyzję o `seekTrack` podejmuje App. Spóźnione zakończenie przygotowania po `endScrub` nie może odegrać dźwięku.
- `stop` i `play` bloku zatrzymują także magistralę scratch i unieważniają przygotowanie scrubu; blok solo nie korzysta z nowych metod.
- Testy z atrapą runtime sprawdzają brak wywołań `playPattern`/`setPattern` i brak ponownej ewaluacji przy ruchu, współdzielenie przygotowanej sesji, wybór pojedynczego onsetu w obu kierunkach, limit triggerów, zaczepienie, błędny plan, błąd kompilacji oraz wyścigi: `beginScrub` w trakcie `playTrack`, `endScrub` w trakcie przygotowania, Stop w trakcie gestu i nowy play w trakcie scrubu.

## App, TrackEditor, PlayerBar i Timeline

- `App` prowadzi sesję scrubu: przy starcie zapamiętuje, czy grał track odpowiadający otwartemu szkicowi edytora, oraz zaokrągloną pozycję do wznowienia po anulowaniu, buduje plan przez `buildTrackPlayback` i woła `beginScrub`. Gdy w tym momencie grał inny track lub blok, zatrzymuje go i wyłącza z późniejszego wznowienia. `handleScrubMove` przekazuje kursor do `updateScrub` i aktualizuje status PlayerBara tylko przy zmianie części całkowitej, żeby przeciąganie nie renderowało całego App co ramkę.
- Po zwolnieniu gestu `App` woła `endScrub`, zaokrągla pozycję i — jeśli track grał — uruchamia `seekTrack`; błąd seeku czyści stan gry i pokazuje `playError`. Gdy track nie grał, zostaje tylko nowy cel startu. Anulowanie nie zmienia celu startu i wznawia grę od pozycji sprzed gestu.
- `Timeline` dostaje callbacki scrubu przez `TrackEditor`. Po zakończeniu gestu `TrackEditor` aktualizuje lokalne pole „Start / szukaj (cykl)” zaokrąglonym cyklem (poza anulowaniem), a `App` robi seek/wznowienie. Podczas przeciągania pole może pokazywać ostatnią zatwierdzoną wartość; podgląd widać w nagłówku, znaczniku i PlayerBarze.
- `PlayerBar` dostaje metadane scrubu (nazwa, `totalLength`, bieżący cykl, przygotowanie) i ma priorytet nad zwykłym „Gra”/„Nic nie gra”. Pokazuje `Scratch: Nazwa` oraz `cykl N / total`; przy przygotowaniu pokazuje stan oczekiwania. Przycisk Stop jest aktywny także wtedy, gdy scrub trwa na zatrzymanym tracku, i anuluje gest.
- `Timeline` zamienia obsługę kliknięcia canvasu na stan maszyny pointerów. Pointerdown na uchwycie playheada lub znacznika startu od razu zaczyna scrub z zachowaniem przesunięcia względem uchwytu; pointerdown na linijce lub pustym torze zapamiętuje kandydata i po przekroczeniu progu ruchu zaczyna scrub, a bez ruchu wykonuje dotychczasowe kliknięcie. Klipy i ich uchwyty resize nadal zatrzymują propagację i nie wywołują scrubu. Po przeciągnięciu nie może dodatkowo polecieć zdarzenie `click` wywołujące seek.
- Pointer capture działa poza granicami canvasu; kursor jest clampowany. Ruch jest coalescowany do jednego wywołania na `requestAnimationFrame`, a `pointerup` najpierw domyka ostatnią pozycję, potem kończy gest. `Escape`, `pointercancel` i utrata capture anulują gest; `touch-action: none` na strefie gestu zapobiega przewijaniu strony.
- Podczas scrubu `Timeline` rysuje płynny podglądowy znacznik w miejscu kursora (także dla zatrzymanego tracka, zamiast znacznika startu), podświetla aktywne klipy według `floor(preview)` i pokazuje w nagłówku `Scratch: cykl N / total`. Po zakończeniu wraca do playheadu z `usePlayhead` lub znacznika startu. Hook pozycji nie musi być aktywny podczas scrubu.
- Klawiatura linijki pozostaje dyskretna (bez ciągłego scrubu klawiszowego). Atrybuty `aria-current` i fokusowość slidera zostają; nie dodajemy `aria-live` aktualizowanego co ramkę. Uchwyty dostają czytelny cursor, większy obszar trafienia i `title`, a stan przeciągania jest widoczny wizualnie.
- Edycja planu, Stop, zmiana tracka, przeładowanie workspace'u lub rozpoczęcie odtwarzania w trakcie scrubu kończą gest i czyszczą magistralę, żeby nie został zawieszony dźwięk ani nieaktualny podgląd.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/scrub.ts` | Nowy moduł: clamp/zaokrąglanie cyklu, kierunek, wybór onsetu z odcinka i zaczepienia |
| `src/domain/track.ts` | Sygnatura planu odtwarzania (`TrackPlaybackPlan`) do współdzielenia przygotowanej sesji |
| `src/audio/types.ts` | `ScrubEvent`, opcje triggera i nowe metody `StrudelRuntime` |
| `src/audio/runtime.ts` | Zapytania o onsety po `queryArc`, bezpośrednie `superdough`, magistrala scratch z osobnym orbitem |
| `src/audio/engine.ts` | Przygotowany track, `beginScrub`/`updateScrub`/`endScrub`, limit i wybór onsetu, tokeny i sprzątanie |
| `src/types/strudel.d.ts` | Typy `queryArc`, hapa, `superdough` i kontrolera audio/orbitu |
| `src/App.tsx` | Orkiestracja scrubu, wznowienie/anulowanie, przygotowanie planu, obsługa Stop/edycji/zmiany tracka |
| `src/ui/TrackEditor.tsx` | Połączenie callbacków scrubu z Timeline i aktualizacja celu startu po zwolnieniu |
| `src/ui/Timeline.tsx` | Stan maszyny gestu pointerem, uchwyty, coalescing rAF, podgląd znacznika i aktywnych klipów, Escape/anulowanie |
| `src/ui/PlayerBar.tsx` | Status `Scratch`, pozycja i stan przygotowania, Stop aktywne także dla scrubu na pauzie |
| `src/styles.css` | Uchwyty, kursor, stan scrubowania, znacznik podglądu, responsywność |
| `README.md` | Opis gestów, semantyki „scratch”, ograniczeń i różnicy względem seeku |

## Etapy

- [x] **1. Spike i kontrakt scratch** — w Chromium i testem wzorca potwierdzić: `queryArc` zwraca onsety w potrzebnym zakresie i na granicach, `whole`/`part` dają właściwą pozycję onsetu, zapytanie na bazowym timeline działa bez offsetu; bezpośrednie `superdough` na osobnym orbicie gra z akceptowalnym opóźnieniem, fade odcina dźwięk, a wolne ładowanie sample ze starego gestu nie trafia do nowego. Ustalić działające wartości lead/limit/długości wycinka i dopisać brakujące typy.
- [x] **2. Czysta logika scrubu** — dodać `src/domain/scrub.ts` i testy clampu na krawędziach, zaokrąglania, kierunku, wyboru onsetu w przód i w tył, granic `prev`/`next`, zaczepienia bez zawijania i pustych wyników.
- [x] **3. Runtime i silnik** — dodać zapytania scrubu i magistralę w runtime oraz przygotowany track i metody scrubu w `AudioEngine`; testy z atrapą runtime: reuse kompilacji, brak schedulera przy ruchu, trigger tylko wybranego onsetu, limit czasu, gotowość po kompilacji, błędy, Stop i wyścigi tokenów.
- [x] **4. Orkiestracja App i PlayerBar** — obsłużyć start/ruch/koniec/anulowanie gestu, wznowienie po grze, pozostanie na pauzie, przygotowanie i błędy, zatrzymanie innych źródeł, edycję/Stop w trakcie scrubu; dodać status w PlayerBarze i testy integracyjne z atrapą silnika.
- [x] **5. Timeline i gesty** — dodać uchwyty i stan maszyny pointerów z progiem kliknięcia, pointer capture, coalescing rAF, podgląd znacznika i aktywnych klipów, nagłówek `Scratch`, Escape/anulowanie i style; zachować dotychczasowe klikanie, klawiaturę i drag/resize klipów; testy renderowania i gestów.
- [x] **6. Dopracowanie, dokumentacja i smoke** — opis w README, pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: scrub na pauzie i w trakcie gry, ruch w przód i w tył, zaczepienie w środku klipu, granice klipów/przerwy/nakładanie, szybkie przeciąganie, klik kontra drag, Escape/pointercancel, Stop i edycja w trakcie gestu, pierwszy scrub niegranego tracka, reuse po Stopie i brak wycieków dźwięku.

## Kryteria ukończenia

- Przeciąganie playheada podczas gry oraz znacznika startu/linijki przy zatrzymanym tracku odtwarza scratchowe wycinki mijanych onsetów w obu kierunkach, z natychmiastowym zaczepieniem i bez uruchamiania ponownego transportu ani kompilowania patternów przy każdym ruchu.
- Po zwolnieniu gestu grający track wznawia odtwarzanie od zaokrąglonej pozycji, a zatrzymany track pozostaje zatrzymany z nowym celem startu; anulowanie przywraca grę od pozycji sprzed gestu i nie zmienia celu startu.
- Zwykłe kliknięcie linijki, klawiatura, zaznaczanie i przeciąganie/resize klipów działają bez zmian; gest scrubu nie wywołuje przypadkowego seeku po zakończeniu.
- Podczas scrubu znacznik, nagłówek, aktywne klipy i PlayerBar pokazują podglądową pozycję; stan przygotowania i błędy są czytelne, a Stop działa również dla scrubu na pauzie.
- Szybkie gesty, zmiany kierunku, Escape, Stop, edycja planu i zmiana tracka nie zostawiają dźwięku ani nie pozwalają spóźnionemu przygotowaniu odegrać czegokolwiek po zakończeniu gestu.
- Nowe funkcje mają testy jednostkowe i integracyjne, a `pnpm test`, `pnpm lint` i `pnpm build` przechodzą.

## Ryzyka i otwarte kwestie

- **Semantyka „scratch” a oczekiwania audio:** to odsłuch zdarzeń z przyciętym wycinkiem, nie tape-style varispeed ani ciągły render. Przy rzadkich wzorcach lub pozycji daleko za onsetem długiego zdarzenia scrub może milczeć; jeśli w smoke okaże się to mylące, osobna decyzja może rozszerzyć zaczepienie lub dodać render fragmentu, ale nie mieszamy tego z MVP.
- **Bezpośrednie `superdough` i wewnętrzne API:** magistrala korzysta z kontrolera/orbitów i `superdough` z przypiętej wersji 1.4.0. Spike musi potwierdzić, że odpinanie orbitów i nachodzenie na wolne ładowanie sample działa stabilnie; brak tej weryfikacji blokuje etap 3.
- **Opóźnienie i barwa:** lead 25–30 ms może być niewystarczający dla pierwszego triggera po ładowaniu sample; zbyt długi lead będzie wrażliwy na szybkie ruchy. Kolejność i głośność przy gęstych wzorcach trzeba ocenić słuchem, a nie tylko testem liczby wywołań.
- **Pierwszy scrub zatrzymanego tracka:** kompilacja bloków może być zauważalna i zależy od liczby bloków oraz sieci; UI musi jasno pokazywać przygotowanie i nie odtwarzać zaległych ruchów po zwolnieniu. Reuse przygotowanej sesji trzeba konsekwentnie unieważniać po zmianie kodu bloku, nie tylko po zmianie sekcji.
- **Stan i wyścigi:** App musi rozróżnić „grał odpowiadający track” od „gra inny”, a przerwanie gestu nie może zostawić aktywnego tokenu, który wznowi seek albo wyśle dźwięk po Stopie. Przypadki te mają pokryć testy z atrapą silnika i ręczny smoke.
- **Pointer capture i dostępność:** na niektórych urządzeniach zgubienie capture może przyjść bez `pointercancel`; gest trzeba anulować również na `lostpointercapture`/`blur`. Scrub pozostaje funkcją wskaźnika — klawiatura nadal oferuje dyskretny seek, bez nowego trybu ciągłego.

## Poza zakresem (kolejny backlog)

- Retriggerowanie długich zdarzeń i ogonów od środka oraz pełne odtwarzanie wycinka od dowolnego sample wewnątrz zdarzenia.
- Tape-style varispeed, odtwarzanie wstecz, time-stretch, granulacja i render offline timeline'u do bufora scrubowego.
- Automatyczne przewijanie timeline'u za playheadem i podczas scrubu.
- Ułamkowy seek/start transportu, zapis pozycji i gestów w tracku, współdzielenie transportu i multiplekser.
- Ciągły scrub z klawiatury, overrides per klip/blok, mikser i eksport audio.
