# Plan 04 — Pozycja odtwarzania, seek/start od dowolnego cyklu i podświetlanie aktywnego klipu

## Cel

Pokazać pozycję odtwarzania tracka na timeline i w pasku odtwarzacza, podświetlać klipy aktywne w danej chwili oraz pozwolić uruchomić track i przeskoczyć w trakcie gry od dowolnego całkowitego cyklu. Seek ma zachować fazę wzorca w klipie, tempo, pętlę i nie zostawiać dźwięku ze starej pozycji.

Zakres MVP: odczyt pozycji z działającego silnika, znacznik pozycji i podświetlanie aktywnych klipów (także nakładających się), start od wybranego cyklu przed zagraniem i live seek podczas odtwarzania, sterowanie myszą i klawiaturą, walidacja pozycji, aktualizacja README i testy. Bloki odtwarzane solo pozostają bez zmian — nie mają skończonej długości ani sensownego seeku.

## Decyzje

- **Pozycja:** pozycja tracka to absolutny cykl na timelineie w przedziale `[0, total)`. Do rysowania znacznika używamy wartości ułamkowej, do wyboru aktywnego klipu i etykiety — części całkowitej (`floor`). Po przekroczeniu `total` pozycja zawija się do `0`.
- **Pętla po seeku:** start od cyklu `S` gra sekwencję `S..total-1`, potem `0..S-1` i powtarza ją z okresem `total`. To zwykłe przesunięcie pozycji w pętli, a nie jednorazowy dobieg do końca i powrót do normalnej pętli od zera.
- **Faza w klipie:** pozycja na timelineie jest czasem absolutnym. Jeśli klip trwa `[8, 16)`, a start/seek wypada w cyklu `12`, jego wzorzec jest w fazie `12 - 8 = 4` cykli od początku klipu. Klipy, które jeszcze się nie zaczęły, milczą do swojego `start`; klipy zakończone przed `S` nie grają. Start w początku klipu daje fazę 0.
- **Implementacja przesunięcia:** pełny pattern timeline'u budujemy jak obecnie, a następnie przesuwamy go w lewo o `S` przez `.early(S)` (`timelinePattern(clips, totalLength, startCycle)`). Nie zmieniamy fazy w `restartJoin` ani nie kompilujemy klipów od nowa. Wstępny test w Node potwierdził, że `early(S)` zachowuje fazę klipu, przerwy i zawijanie pętli; etap 1 dopina to testami w runtime.
- **Długie zdarzenia na starcie seeka:** jeśli w chwili `S` trwa zdarzenie rozpoczęte wcześniej (np. `s("bd").slow(4)`), po przesunięciu jego onset wypada przed cyklem 0 i scheduler Strudela go nie odpali. Dźwięk pojawi się od następnego onsetu. MVP akceptuje to jako właściwość modelu patternów Strudela; zapisujemy ograniczenie w README i testem dokumentujemy zachowanie. Retriggerowanie aktywnych długich zdarzeń od środka to osobna pozycja.
- **Zakres cyklu:** poprawny start/seek to liczba całkowita z zakresu `0..total-1`. Wartości `total` i spoza zakresu są odrzucane w polu liczbowym czytelnym komunikatem; kliknięcie linijki jest ograniczane do tego zakresu. Po zmianie długości timeline'u, gdy track nie gra, zapamiętany start jest ograniczany do nowego zakresu.
- **Sesja odtwarzania:** track gra z migawki planu (`TrackPlaybackPlan`), a nie z aktualnie edytowanego szkicu. Silnik przechowuje skompilowane patterny i bieżący `startCycle` w sesji tracka; live seek korzysta z tej sesji i nie eval'uje ponownie bloków. `PlayingState` dla tracka dostaje długość timeline'u i sygnaturę planu potrzebną do sprawdzenia, czy otwarty szkic odpowiada grającej wersji.
- **Edycja w trakcie gry:** zmiana pól wpływających na dźwięk (CPM, start/długość klipu, lista bloków) w trakcie odtwarzania z edytora zatrzymuje odtwarzanie, żeby znacznik i podświetlanie nie kłamały. Zmiana nazwy lub id nie zatrzymuje gry. Gdy track gra z listy, a otwarty szkic ma inną sygnaturę planu, edytor nie pokazuje znacznika ani podświetlenia dla tej sesji.
- **Live seek:** seek zatrzymuje bieżący scheduler i uruchamia przesunięty pattern od nowa, bez ponownego kompilowania bloków i bez zmiany CPM. Po sukcesie odtwarzanie trwa dalej; błąd zatrzymuje sesję i pokazuje komunikat. Szybkie seeki i Stop muszą być bezpieczne wyścigowo — spóźniona operacja nie może wyciszyć nowszej pozycji.
- **Bloki solo:** bez zmian. Nie mają skończonej długości, więc nie dostają znacznika pozycji, seeku ani pól cyklu w PlayerBarze.
- **Poza formatem pliku:** pozycja startu, seek i playhead nie są zapisywane w `.track.yaml` ani w workspace. Resetują się przy zmianie tracka, zamknięciu aplikacji i ponownym otwarciu.

## Matematyka pozycji

Nowy, czysty moduł `src/domain/playback.ts`:

```ts
interface PlaybackPosition {
  cycle: number;
  totalLength: number;
}

function normalizeCycle(cycle: number, totalLength: number): number;
function timelinePosition(startCycle: number, schedulerCycle: number, totalLength: number): number;
function isValidStartCycle(cycle: number, totalLength: number): boolean;
function clampStartCycle(cycle: number, totalLength: number): number;
function activeClipIndices(
  clips: ReadonlyArray<{ start: number; length: number }>,
  cycle: number,
): number[];
```

Zasady:

- `timelinePosition(S, raw, total) = ((S + raw) mod total + total) mod total` — scheduler po restarcie zawsze zaczyna od zera, więc surowy cykl trzeba przeliczyć na pozycję timeline'u.
- `activeClipIndices` używa `floor(position)` i przedziałów półotwartych `[start, start + length)`. Na granicy `stop` klip przestaje być aktywny, a następny zaczyna; przy `total` pozycja wraca do `0`. Nakładające się klipy zwracają wszystkie indeksy. Pusty klip (cisza) też jest aktywnym zakresem, ale bez bloków.
- Wszystkie funkcje są czyste i testowane bez Reacta oraz Web Audio; UI i silnik korzystają z tych samych reguł.

## Runtime i silnik

`src/audio/types.ts`:

```ts
interface PlayTrackOptions {
  startCycle?: number;
}

interface StrudelRuntime {
  timelinePattern(clips: PatternClip[], totalLength: number, startCycle?: number): unknown;
  currentCycle(): number | null;
  // pozostałe metody bez zmian
}
```

- `timelinePattern` dokłada `.early(startCycle)` do złożonego timeline'u, gdy offset jest niezerowy; dla `0` wynik ma być identyczny jak dotychczas. Wejściowe klipy nadal nie są mutowane.
- `currentCycle()` zwraca `scheduler.now()` tylko gdy scheduler jest uruchomiony; po Stopie lub przed startem zwraca `null`. W `src/types/strudel.d.ts` dopisujemy `early` i pole `started`/potrzebny dostęp do stanu schedulera.

`src/audio/engine.ts`:

```ts
playTrack(plan: TrackPlaybackPlan, options?: PlayTrackOptions): Promise<PlayResult>;
seekTrack(cycle: number): Promise<PlayResult>;
getTrackPosition(): PlaybackPosition | null;
```

- `playTrack` waliduje `startCycle` (domyślnie `0`), kompiluje bloki jak obecnie, zapisuje sesję `{ plan, patterns, startCycle }` i uruchamia `timelinePattern(..., startCycle)`.
- `seekTrack` sprawdza aktywną sesję i zakres cyklu, woła `hush`, buduje przesunięty timeline z zapisanych patternów i uruchamia go przez `playPattern`; nie woła ponownie `evaluatePattern` ani nie zmienia CPM.
- `getTrackPosition` czyta `currentCycle()` z runtime i mapuje przez `timelinePosition(startCycle, raw, totalLength)`. Zwraca `null`, gdy nie ma aktywnej sesji tracka albo scheduler nie działa. Po `stop`, `play` bloku lub nieudanym starcie sesja jest czyszczona.
- Operacje start/seek/stop muszą mieć bezpieczny token/ownership: jeśli starszy start lub seek kończy się po nowszym, nie może wyciszyć nowszej sesji. Testujemy dwa szybkie seeki, Stop w trakcie startu i seek w trakcie kompilacji.

## Sesja w App i PlayerBar

- `PlayingState` dla tracka rozszerzamy o `totalLength` i sygnaturę planu (CPM + `clips` z `start`, `length`, `blockIds`). Pełny plan i skompilowane patterny pozostają w silniku; App potrzebuje tylko danych do dopasowania edytora i wyświetlenia pozycji.
- `playTrack(track, source, startCycle)` przekazuje `startCycle` do `playTrack` silnika. Z listy tracków startujemy od `0`; z edytora od lokalnego celu startu.
- `TrackEditor` trzyma lokalny `startCycle` (reset przy zmianie tracka, ograniczany przy zmianie `total`). Pole „Start / szukaj (cykl)” oraz „▶ Zagraj” korzystają z tego stanu. Gdy track gra, zatwierdzenie pola lub „Przejdź” woła `onSeek(cycle)`; gdy nie gra, tylko zmienia cel kolejnego startu.
- Live seek w App: `playRequestRef` chroni przed wyścigiem UI, `audioEngine.seekTrack(cycle)` wykonuje seek na sesji, a `PlayingState` pozostaje bez zmiany źródła. Błąd seeku czyści stan gry i pokazuje `playError`.
- Pozycję odczytuje hook `usePlayhead` oparty o `requestAnimationFrame`, aktywny tylko podczas gry tracka i ograniczony do około 30 Hz. App trzyma bieżący `cycle` i przekazuje go do `PlayerBar`, `TrackEditor` i `Timeline`; po Stopie/unmount hook i stan są czyszczone. Aktualizacja tekstu `cykl N / total` może następować tylko przy zmianie części całkowitej, a znacznik na timeline może płynąć częściej.
- `PlayerBar` dla tracka pokazuje `Gra: Nazwa` oraz `cykl N / total`; dla bloku wygląda jak dziś. Nie dodajemy tam seek-slidera — seek jest przy timeline, a PlayerBar zawsze pokazuje pozycję, nawet gdy timeline jest przewinięty lub nieaktywny.

## Timeline i interakcja

- **Znacznik pozycji:** pionowa linia z uchwytem na linijce, `left = cycle * TIMELINE_PX_PER_CYCLE`, nad torami klipów, rysowana tylko gdy gra odpowiadający track. Po zawinięciu pętli wraca do lewej krawędzi. Gdy track nie gra, w pozycji celu startu pokazujemy delikatny znacznik „start” (inny styl niż aktywny playhead).
- **Aktywne klipy:** wszystkie klipy zwracające indeks z `activeClipIndices` dostają klasę `active` i `aria-current="true"`. Styl aktywnego klipu jest wyraźnie inny od `selected` (zaznaczenie do edycji), więc oba stany mogą występować razem. Puste klipy aktywne w danym zakresie też są zaznaczane, z oznaczeniem ciszy.
- **Kliknięcie linijki / pustego toru:** mapuje `clientX` względem początku canvasu na cykl przez `floor(x / pxPerCycle)`, ogranicza do `0..total-1` i:
  - gdy track nie gra — ustawia cel startu (znacznik „start”);
  - gdy track gra — natychmiast robi live seek.
  Kliknięcia i przeciąganie klipów nie wywołują seeku; wybór klipu i drag/resize zachowują obecne zachowanie.
- **Klawiatura i pole liczby:** linijka jest fokusowalna i obsługuje strzałki (`±1` cykl, z Shift `±4`), Home/End oraz Enter zatwierdzający pozycję; gdy track nie gra, zmiana od razu ustawia cel. Pełnoprawną alternatywą jest pole „Start / szukaj (cykl)” w edytorze z walidacją i Enter/„Przejdź”. Błędna wartość pokazuje komunikat przy polu i nie uruchamia seeku.
- **Status słowny:** aktywny klip ma `aria-current`, a nagłówek timeline może pokazywać zwięźle `Pozycja: cykl N / total` i nazwy aktywnych klipów. Nie używamy `aria-live` aktualizowanego co ramkę, żeby nie spamować czytników ekranu.
- **Bez auto-scrolla:** timeline nie przewija się sam za znacznikiem. Gdy playhead wyjdzie z widoku, pozycję nadal widać w PlayerBarze i w nagłówku timeline; automatyczne podążanie za playheadem jest poza zakresem.
- **Stylowanie:** znacznik, znacznik startu, aktywny klip, aktywny+selected, klip ciszy i responsywność w `src/styles.css`, bez nowych zależności.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/playback.ts` | Nowy moduł: normalizacja cyklu, mapowanie pozycji, walidacja/clamp startu, aktywne klipy |
| `src/audio/types.ts` | `PlayTrackOptions`, `startCycle` w `timelinePattern`, `currentCycle`, `PlaybackPosition` |
| `src/audio/runtime.ts` | `.early(startCycle)` w `timelinePattern`, `currentCycle` z `scheduler.now()` i sprawdzeniem startu |
| `src/types/strudel.d.ts` | `Pattern.early`, dostęp do `scheduler.started` (lub równoważnego stanu) |
| `src/audio/engine.ts` | Sesja tracka, `playTrack` z offsetem, `seekTrack`, `getTrackPosition`, bezpieczne tokeny |
| `src/ui/types.ts` | Metadane sesji tracka w `PlayingState` (`totalLength`, sygnatura planu) |
| `src/ui/usePlayhead.ts` | Nowy hook RAF czytający `getTrackPosition` tylko dla grającego tracka |
| `src/ui/Timeline.tsx` | Znacznik pozycji/startu, klasy aktywne, klik linijki, klawiatura |
| `src/ui/TrackEditor.tsx` | Cel startu, pole liczby, `onPlay(startCycle)`, `onSeek`, przekazanie pozycji/aktywności |
| `src/ui/PlayerBar.tsx` | `cykl N / total` dla tracka |
| `src/App.tsx` | Start z wybranego cyklu, live seek, polling, dopasowanie sesji/szkicu, zatrzymanie przy edycji planu |
| `src/styles.css` | Playhead, znacznik startu, aktywne klipy i stany zaznaczenia |
| `README.md` | Opis pozycji, seeku, fazy, pętli po seeku i ograniczenia długich zdarzeń |

## Etapy

- [x] **1. Spike i kontrakt seek/clock** — testami `timelinePattern` potwierdzić `.early(S)`: start w środku klipu zachowuje fazę, przerwy i nakładanie działają, pętla wraca do `S` po `total`, start w ciszy nie gra; opisać zachowanie długich zdarzeń. Sprawdzić `currentCycle()` na starcie, Stopie i restarcie schedulera oraz dopisać brakujące typy Strudela.
- [x] **2. Czysta logika pozycji** — dodać `src/domain/playback.ts` i testy normalizacji, zawijania, walidacji/clamp startu oraz aktywnych klipów na granicach, nakładaniu i pustych klipach.
- [x] **3. Runtime i silnik** — rozszerzyć `timelinePattern`, dodać `currentCycle`, sesję i `seekTrack`/`getTrackPosition` w `AudioEngine`; testy z atrapą runtime (start z offsetem, brak ponownej ewaluacji bloków przy seeku, mapa pozycji, Stop, błędny zakres, wyścigi seek/stop).
- [x] **4. Sesja w App i PlayerBar** — dodać metadane sesji, start z `startCycle`, live seek przez `seekTrack`, hook `usePlayhead`, wyświetlanie `cykl N / total`, zatrzymanie przy zmianie planu, dopasowanie szkicu do grającej wersji; testy integracyjne App i aktualizacja atrap silnika.
- [x] **5. Timeline UI** — znacznik playhead i startu, podświetlanie aktywnych klipów (także wielu i ciszy), klik linijki, obsługa klawiatury, pole „Start / szukaj (cykl)”, style i atrybuty dostępności; testy renderowania, klików, walidacji i zaznaczenia.
- [x] **6. Dopracowanie, dokumentacja i smoke** — README, pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: start od cyklu 0 i ze środka klipu, live seek w trakcie gry, zawinięcie pętli, nakładające się klipy, przerwa, Stop, powtórny start, edycja szkicu w trakcie gry, track bez bloków/błędny oraz brak zmian dla bloków solo.

## Kryteria ukończenia

- Track można uruchomić z cyklu 0 i z dowolnego cyklu `0..total-1`; start w środku klipu gra z poprawną fazą, a pętla po seeku ma okres `total` i nie gubi ani nie dubluje zdarzeń.
- Live seek w trakcie odtwarzania przeskakuje bez ponownej kompilacji bloków, nie zostawia dźwięku ze starej pozycji i działa bezpiecznie przy szybkich kliknięciach oraz Stopie.
- Timeline pokazuje płynny znacznik pozycji, PlayerBar pokazuje `cykl N / total`, a wszystkie klipy obejmujące bieżący cykl (także nakładające się i puste) są podświetlone; zaznaczenie edycyjne pozostaje rozróżnialne.
- Seek i start działają myszą, z klawiatury i z pola liczbowego; wartości spoza zakresu są czytelnie odrzucane, a kliknięcia/przeciąganie klipów nie wywołują przypadkowego seeku.
- Edycja planu w trakcie gry zatrzymuje nieaktualną sesję; bloki solo działają bez zmian.
- Nowe funkcje mają testy jednostkowe i integracyjne, a `pnpm test`, `pnpm lint` i `pnpm build` przechodzą.

## Ryzyka i otwarte kwestie

- **Opóźnienie dźwięku a znacznik:** `scheduler.now()` wyznacza pozycję z zegara, a scheduler planuje dźwięk z pewnym wyprzedzeniem/latencją wyjścia. Znacznik może być minimalnie przesunięty względem usłyszanego ataku; w MVP nie kompensujemy tego globalnie, a smoke w Chromium ocenia, czy przesunięcie jest akceptowalne.
- **Długie zdarzenia i ogony:** zdarzenie trwające przez punkt seeku nie dostanie onsetu po przesunięciu; pogłosy i długie sample mogą też nie być odtwarzane od środka. Zachowanie dokumentujemy i testujemy; pełny retrigger to osobna funkcja.
- **Wydajność pollingu:** aktualizacja App 30 razy na sekundę nie może powodować zauważalnych zacięć listy ani edytora; w razie potrzeby polling zostaje w dedykowanym komponencie/hooku przy Timeline i PlayerBarze, a nie w całym `App`.
- **Spójność szkicu i sesji:** trzeba konsekwentnie porównywać sygnaturę planu (CPM + klipy), a nie nazwę/id; inaczej zmiana nazwy tracka mogłaby niepotrzebnie zatrzymywać grę albo edycja klipu zostawiłaby nieaktualne podświetlenie.
- **Strudel `early` na granicach:** trzeba przetestować wartości `S = total - 1`, klipy kończące się dokładnie na `total`, start w przerwie i przycinanie długich zdarzeń, żeby nie powstały zdarzenia widmo ani ujemne czasy.
- **Równoległe operacje:** obecny `playToken` po starym `playPattern` potrafi wyciszyć nowszy start; przy seeku trzeba to uporządkować i pokryć testami wyścigu, inaczej szybkie klikanie w linijkę będzie przerywać odtwarzanie.

## Poza zakresem (kolejny backlog)

- Ciągłe scrubowanie dźwięku podczas przeciągania playheada i odsłuch „scratch”.
- Retriggerowanie długich zdarzeń i ogonów rozpoczętych przed pozycją seeku.
- Automatyczne przewijanie timeline'u za playheadem.
- Seek i pozycja odtwarzania dla pojedynczych bloków solo.
- Zapis pozycji startu/playheada w tracku, współdzielenie transportu między trackami i multiplekser.
- Override'y per klip/blok, mikser i eksport audio.
