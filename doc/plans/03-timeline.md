# Plan 03 — Timeline z dowolnym startem/stopem klipów

## Cel

Rozszerzenie tracków o timeline: każda sekcja staje się klipem z absolutnym startem i długością na wspólnej osi czasu. Klipy mogą zaczynać się w dowolnym momencie (z przerwami), kończyć w dowolnym momencie i nakładać na siebie, a bloki w nakładających się klipach grają równocześnie. Track nadal zapisuje się jako `tracks/<id>.track.yaml`, zapętla po długości timeline'u i odtwarza tym samym silnikiem audio.

Zakres MVP: pozycjonowanie i nakładanie sekcji-klipów w cyklach, odsłuch złożonego timeline'u, edycja wizualna i liczbowa, zgodność odczytu ze starym formatem tracka. Bez przewijania/seekowania odtwarzania, podświetlania aktywnego klipu, override'ów per klip, miksera i eksportu.

## Decyzje

- **Jednostka czasu:** cykle (jak w planie 02), liczby całkowite. `start >= 0`, `length >= 1`; stop jest wyznaczany jako `start + length` i jest wyłączny (`[start, stop)`). Ułamkowe pozycje, swing i off-grid są poza MVP.
- **Model:** sekcja = klip. Wszystkie bloki w klipie startują i kończą razem; dowolny start/stop pojedynczego bloku uzyskujemy przez umieszczenie go w osobnym, nakładającym się klipie. Nie wprowadzamy osobnej listy klipów obok `sections` — to najmniejsza zmiana zgodna z obecnym formatem i UI sekcji.
- **Pole `start`:** opcjonalne w pliku, wymagane w modelu. Gdy go brak, parser przyjmuje koniec poprzedniej sekcji (`0` dla pierwszej), więc stare pliki czytają się bez zmian i zachowują dotychczasowe sekwencyjne znaczenie. Serializer zapisuje `start` jawnie w każdej sekcji (deterministyczna migracja przy pierwszym zapisie).
- **Nakładanie i przerwy:** dozwolone bez ostrzeżeń. Kolejność sekcji w pliku nie wpływa na odtwarzanie — znaczenie ma wyłącznie `start`. Ten sam blok może występować w wielu klipach, również nakładających się; każdy klip gra własną instancję od swojego startu. Duplikat tego samego bloku w jednym klipie pozostaje błędem walidacji.
- **Długość timeline'u:** `total = max(start + length)` po wszystkich sekcjach. Pusta przerwa na początku/końcu i między klipami jest ciszą. Track zapętla się po `total`; odtwarzanie zawsze startuje od cyklu 0.
- **Semantyka wzorca w klipie:** blok jest powtarzany w swoim naturalnym tempie przez cały czas trwania klipu i startuje z fazą 0 w chwili `start` klipu (jak obecnie na granicy sekcji). Klip nie może wybrzmiewać po swoim `stop` ani przeciekać do następnej pętli.
- **Odtwarzanie:** bez zmian w `AudioEngine` po stronie kontraktu — nadal gra najwyżej jeden blok albo jeden track, `setcps(cpm / 60)`, Stop i przełączanie działają czysto. Zmienia się wyłącznie sposób składania sekcji w jeden `Pattern`.
- **Zapis i problemy:** nadal `js-yaml` + własny parser/serializer, nieznane pola tracka i sekcji są zachowywane. Brakujący blok lub błąd walidacji blokuje odsłuch całego tracka z czytelnym komunikatem.

## Format tracka

Przykład z nakładaniem się klipów i przerwą:

```yaml
id: set-02
name: Set 02
cpm: 32
sections:
  - name: Bass
    start: 0
    length: 16
    blocks:
      - bass-acid-01
  - name: Drums
    start: 4
    length: 12
    blocks:
      - drums-break-02
  - name: Lead
    start: 8
    length: 8
    blocks:
      - lead-arp-01
  - name: Cisza
    start: 20
    length: 4
    blocks: []
```

Zasady:

- `start` — nieujemna liczba całkowita cykli; brak oznacza koniec poprzedniej sekcji (pierwsza sekcja: `0`).
- `length` — dodatnia liczba całkowita cykli; bez zmian względem planu 02.
- `blocks` — jak dotychczas: lista id bloków grających równocześnie w klipie, może być pusta; duplikat w jednej sekcji to błąd.
- Nakładanie, przerwy i sekcje podane w pliku w dowolnej kolejności są poprawne. `total` liczymy jako maksimum `start + length`.
- `validateTrackForSave` sprawdza `start` (całkowita, `>= 0`), `length`, duplikaty bloków w sekcji, wymagane pola i co najmniej jeden blok w całym tracku (bez zmian).
- Stare tracki bez `start` parsują się tak jak dotychczas; po zapisie dostają jawne `start` w każdej sekcji. Round-trip nowych plików zachowuje kolejność sekcji i nieznane pola.

## Kompilacja i odsłuch

`buildTrackPlayback` zwraca plan z klipami zamiast sekcji:

```ts
interface TrackPlaybackClip {
  start: number;
  length: number;
  blockIds: string[];
}

interface TrackPlaybackPlan {
  cpm: number;
  blocks: TrackPlaybackBlock[];
  clips: TrackPlaybackClip[];
  totalLength: number;
}
```

Kompilacja po stronie runtime:

1. Silnik ustawia tempo tracka (`setcps(cpm / 60)`).
2. Każdy unikalny blok jest transpilowany i ewaluowany do `Pattern` dokładnie raz (`evaluatePattern`), z zachowaniem obecnej obsługi błędów wskazującej nazwę i id bloku.
3. Dla każdego klipu budujemy `stack(...patterns)` bloków obecnych w klipie (pusty klip to `silence`) i umieszczamy go na osi czasu w przedziale `[start, start + length)` z powtarzaniem wzorca i fazą liczoną od `start`.
4. Wszystkie klipy składamy przez `stack`, a całość skalujemy do pętli o długości `totalLength`.
5. Błąd w bloku przerywa start tracka; aktywny wcześniej dźwięk zostaje zatrzymany; `playToken` nadal chroni przed wyścigiem ze Stopem.

Wybór implementacji `timelinePattern(clips, totalLength)`:

- Preferowany kandydat to `seqPLoop([start, stop, clipPattern], ...)` z `@strudel/core`, ale przed implementacją robimy spike, bo helper ma dwa istotne zachowania: długość pętli bierze z `stop` ostatniego elementu oraz używa `compress`, które może rozciągać wzorzec zamiast go powtarzać.
- Wymagana semantyka: wzorzec powtarza się w naturalnym tempie przez długość klipu, faza restartuje się na `start` klipu, nakładające się klipy sumują się przez `stack`, a ostatni klip nie wybrzmiewa po `stop` ani po zawinięciu pętli.
- Jeśli `seqPLoop` nie daje tej semantyki wprost, opakowujemy je lub budujemy timeline własnym `stack` z powtarzaniem/kompresją i przycinaniem do przedziału. Szczegóły i wynik spike'u zapisujemy w sekcji „Wynik spike'u audio”.
- Wejściowe klipy sortujemy/normalizujemy przed kompilacją tak, aby nie zależeć od mutowania tablic przez `seqPLoop` ani od kolejności w pliku.

## Architektura i moduły

| Warstwa | Zmiana |
| --- | --- |
| `src/domain/track.ts` | `TrackSection.start`, parser z domyślnym startem, serializer z jawnym `start`, walidacja startu i `total`, `TrackPlaybackClip`/`TrackPlaybackPlan.clips`/`totalLength`, `buildTrackPlayback` |
| `src/audio/types.ts` | `PatternClip` i `timelinePattern` w `StrudelRuntime` (zastępuje lub uzupełnia `arrangePattern`) |
| `src/audio/runtime.ts` | `timelinePattern` z poprawną semantyką powtarzania, fazy, nakładania i pętli |
| `src/audio/engine.ts` | `playTrack` kompiluje klipy/timeline zamiast sekwencyjnego `arrangePattern`; bez zmian w obsłudze Stop/tokenów |
| `src/ui/trackDraft.ts` | `startText` w szkicu sekcji, parsowanie startu, dodawanie klipu na końcu timeline'u, duplikowanie za oryginałem, aktualizacja podsumowania |
| `src/ui/Timeline.tsx` | Nowy komponent: linijka cykli, tory/klipy na wspólnej osi, wizualizacja nakładania i przerw, zaznaczanie klipu |
| `src/ui/TrackEditor.tsx` | Pola start/długość/stop dla klipu, podsumowanie `total`, integracja timeline'u, walidacja i komunikaty |
| `src/ui/TrackList.tsx` | Łączna długość liczona jako `total` timeline'u, a nie suma długości sekcji |
| `src/App.tsx` | Odsłuch tracka z draftu i z listy korzysta z nowego planu; bez zmian w `PlayingState` |
| `src/styles.css` | Styl timeline'u, klipów, nakładania, punktów uchwytu i ruler'a |

Nowe zależności nie są potrzebne — timeline rysujemy na zwykłych elementach React/CSS, a kompozycję opieramy na `@strudel/core`.

## UI

- **Timeline:** pozioma oś czasu w cyklach (z podziałką co cykl i wyróżnionymi taktami 4/4), przewijana w poziomie. Klipy to prostokąty o `left = start * skala` i `width = length * skala`. Nakładające się klipy trafiają na osobne tory (zachłanne pakowanie torów), więc żaden nie zasłania innego; widać też przerwy i pustą końcówkę.
- **Pola klipu:** start, długość i wyliczony stop (edycja stopu przelicza długość). Wartości liczbowe są źródłem prawdy i pozostają dostępne także bez przeciągania; walidacja pokazuje błędy przy konkretnym klipie.
- **Operacje:** dodanie klipu ustawia start na końcu timeline'u; duplikat startuje za oryginałem (`start + length`); usuwanie bez zmian. Przyciski przesuwania sekcji w liście znikają lub przestają zmieniać czas — o pozycji decyduje timeline, a nie kolejność w pliku.
- **Interakcja:** kliknięcie klipu zaznacza odpowiadającą mu sekcję; w etapie końcowym przeciąganie korpusu zmienia `start`, a prawej krawędzi `length`, ze snapowaniem do całych cykli i ograniczeniem `start >= 0`, `length >= 1`. Klawiatura i pola liczbowe pozostają pełnoprawną alternatywą.
- **Podsumowanie i problemy:** łączna długość timeline'u, liczba klipów, ostrzeżenia o brakujących blokach i błędach startu/długości; braki nadal blokują odsłuch.
- **Player:** bez zmian — dalej pokazuje blok albo track i Stop; podświetlanie aktywnego klipu/pozycji odtwarzania jest poza zakresem.

## Etapy

- [x] **1. Spike audio** — sprawdzić `seqPLoop` i wariant własnego `stack` w headless Chromium/Node: powtarzanie vs rozciąganie wzorca, faza od startu klipu, nakładanie, przerwy, brak wybrzmiewania po stopie, zawijanie pętli, mutacja wejścia i długość liczba z ostatniego stopu. Wybrać implementację i zapisać wynik tutaj.
- [x] **2. Format i model timeline'u** — rozszerzyć `TrackSection` o `start`, parser (domyślny start dla starych plików), serializer z jawnym `start`, walidację, `total` oraz plan odtwarzania z klipami; testy starego formatu, nakładania, przerw, kolejności, błędnych wartości i round-tripu.
- [x] **3. Kompilacja i odsłuch** — `timelinePattern` w runtime, `PatternClip` w typach, `playTrack` na klipach; testy silnika z atrapą runtime i realnym `Pattern` (nakładanie, długość klipu, pętla, błąd bloku, Stop w trakcie kompilacji).
- [x] **4. Logika szkicu** — `startText`, operacje dodawania/duplikowania/usuwania klipów, podsumowanie `total`, dirty-state; testy `trackDraft`.
- [x] **5. Timeline UI** — komponent `Timeline`, linijka, tory i klipy, pola start/długość/stop, komunikaty walidacji, aktualizacja edytora i listy; testy renderowania pozycji, edycji liczbowej, zaznaczania i podsumowania.
- [x] **6. Przeciąganie i dopracowanie** — drag/resize ze snapowaniem i ograniczeniami, obsługa klawiatury, dopracowanie stylów i responsywności; testy logiki przeliczania pozycji + ręczny smoke.
- [x] **7. Dokończenie** — aktualizacja README (format timeline'u, nakładanie, semantyka pętli i fazy, migracja starych tracków), pełne `pnpm test`, `pnpm lint`, `pnpm build` oraz ręczny smoke w Chromium: nakładające się klipy, przerwy, zapis/odczyt, pętla, Stop, przełączanie blok/track i brakujący blok.

### Wynik smoke w Chromium

Smoke wykonany w headless Chrome na buildzie dev z folderem roboczym w OPFS (podmieniony `showDirectoryPicker`) i trackiem: `Bass` start 0/8 cykli, `Lead` start 4/8 cykli (nakładanie), `Cisza` start 16/4 cykle z pustymi blokami (przerwa 12–16 i cisza do końca timeline'u), łącznie 20 cykli przy 120 CPM:

- timeline renderuje klipy na osi czasu i osobnych torach (`Bass` tor 0, `Lead` tor 1, `Cisza` tor 0 od cyklu 16), edycja startu `Lead` na 2 przesuwa klip na `left: 80px` bez zmiany toru, a zapis zapisuje `start: 2` do pliku YAML;
- track gra jako `Gra: Set 1`, po przekroczeniu granicy pętli (10 s przy 120 CPM) nadal gra jako `Gra: Set 1` bez błędu, a Stop wraca do `Nic nie gra`;
- przełączenie na Bloki i odtworzenie bloku daje `Gra: Bas`, Stop zatrzymuje dźwięk;
- brakujący blok i komunikaty walidacji są pokryte testami UI (`App.test.tsx`), a pełny zestaw testów, lint i build przechodzą.

### Wynik spike'u audio

Spike wykonany w Node 22 z `@strudel/core` 1.3.0 na prawdziwych `Pattern` i `queryArc` (mini-notation przez `miniAllStrings`).

Ustalenia dotyczące `seqPLoop`:

- **Faza nie restartuje się na starcie klipu.** `seqPLoop` używa `innerJoin`, który zachowuje globalną fazę wzorca. Przykłady: klip `[1, 5)` z dwucyklowym wzorcem `bd sd` zaczął się od `sd` zamiast `bd`; klip `[2, 6)` z czterocyklowym `bd sd hh cp` zaczął się od `hh` zamiast `bd`. To łamie wymaganą semantykę fazy od `start`.
- **Długość pętli pochodzi z `stop` ostatniego elementu.** Dla `[[1,4,hh],[0,2,bd]]` pętla miała długość 2, a `hh` wypadło jako `silence`; kolejność wejścia ma znaczenie i wymaga normalizacji.
- **Mutuje dwuelementowe części.** `seqPLoop([0,2,pat], ...)` z tablicą dwuelementową dokłada `start` przez `unshift`, zmieniając wejściową tablicę.
- **Zero-długościowy klip wywala kompilację.** `[0, 0, silence]` powoduje `Division by Zero` w `compress`, więc takie klipy trzeba odfiltrować przed kompilacją (walidacja i tak ich nie dopuszcza).
- **Powtarzanie wzorca działa naturalnie** wewnątrz okna (`[0,2]` z `s("bd sd")` daje 4 hapki w cyklach 0..2), a nakładanie przez `stack` sumuje hapki poprawnie. Problemem jest wyłącznie faza przy niezerowym starcie.

Wybrany wariant: **własna kompozycja z `restartJoin` zamiast `seqPLoop`**:

```ts
const total = Math.max(...clips.map((clip) => clip.stop));
const timeline = stack(
  ...clips.map((clip) =>
    pure(clip.pattern).compress(Fraction(clip.start).div(total), Fraction(clip.stop).div(total)),
  ),
)
  .slow(total)
  .restartJoin();
```

Weryfikacja tego wariantu w spike'u:

- klip `[1,5)` z `bd sd` (okres 2) gra od `bd`: `bd@1, sd@2, bd@3, sd@4`, a w kolejnej pętli znów od `bd`;
- klip `[2,6)` z 4-cyklowym `bd sd hh cp` gra `bd, sd, hh, cp` od cyklu 2, czyli fazę 0 niezależnie od `start` i długości pętli (sprawdzone też dla pętli o długości 5);
- nakładające się klipy `[0,3)` i `[2,5)` dają wspólne hapki w cyklu 2, a przerwy są ciszą;
- długie zdarzenie (`s("bd").slow(4)`) jest przycinane do okna klipu (`[1,3)` daje hap `1..3`, brak wybrzmiewania po `stop` i brak przecieku do następnej pętli);
- wejściowe klipy nie są mutowane, a `total` jest jawnie liczony jako maksimum `stop`;
- `restartJoin` używa absolutnego początku zewnętrznego hapka, więc każda kolejna pętla też startuje z fazą 0 klipu.

Konsekwencja dla etapu 3: `timelinePattern` nie wywołuje `seqPLoop`; potrzebne będą eksporty `pure` i `Fraction` oraz metoda `restartJoin` w typach `@strudel/core` (`src/types/strudel.d.ts`). Klipy z `start === stop` oraz wszystkie puste klipy będą normalizowane/odfiltrowywane przed kompozycją.

## Kryteria ukończenia

- Stary track bez `start` nadal gra sekwencyjnie i daje się zapisać; nowy track z jawnymi startami zapisuje się i wczytuje bez utraty pól.
- Klipy mogą startować i kończyć się w dowolnych całkowitych cyklach, nakładać się i pozostawiać przerwy; `total` to maksimum końców, a pętla wraca do cyklu 0 bez przecieków.
- Nakładające się klipy grają równocześnie, a bloki w klipie są zsynchronizowane i powtarzają się w naturalnym tempie od startu klipu.
- Błędy walidacji i brakujące bloki są czytelne i blokują odsłuch; Stop i przełączanie źródeł dźwięku działa czysto.
- Parser, walidacja, kompilacja, szkic i UI mają testy; `pnpm lint`, `pnpm test` i `pnpm build` przechodzą.

## Ryzyka i otwarte kwestie

- **Semantyka `seqPLoop`** — `compress` może rozciągać wzorzec do długości klipu zamiast go powtarzać, a `total` pochodzi z ostatniego stopu. Spike musi to rozstrzygnąć; w razie potrzeby własna kompozycja `stack` jest bezpiecznym fallbackiem.
- **Faza i nakładanie tego samego bloku** — dwa klipy z tym samym blokiem mogą grać tę samą fazę lub względem siebie przesunięte; przyjmujemy fazę liczoną od startu każdego klipu i dokumentujemy, że nakładanie tego samego bloku jest celowym zagraniem dwóch instancji.
- **Granice pętli i wybrzmienia** — dźwięki z ogonami (reverb, długie sample) mogą wykraczać poza `stop` lub wracać na początku pętli; przycinanie hapków do przedziału trzeba sprawdzić w spike'u i opisać ograniczenia.
- **Migracja zapisu** — serializer dopisze `start` do starych plików; starsze wersje aplikacji zignorują to pole i zagrają track sekwencyjnie. To akceptowalne, ale warto odnotować w README.
- **Złożoność UI** — drag/resize i wiele nakładających się klipów mogą być trudne dostępnościowo; dlatego pola liczbowe są zawsze dostępne, a etap 6 jest oddzielony od podstawowego timeline'u.
- **Wydajność** — przy wielu klipach używających tych samych bloków nadal ewaluujemy każdy blok tylko raz na start tracka; jeśli kompozycja okaże się kosztowna, można cache'ować `Pattern` w obrębie sesji.

## Poza zakresem (kolejny backlog)

- Pozycja odtwarzania, seek/start od dowolnego cyklu i podświetlanie aktywnego klipu
- Override'y per klip/blok (gain, mute/solo, transpose, efekty) i mikser
- Klipy na poziomie pojedynczego bloku z niezależnym startem/stopem bez tworzenia sekcji
- Ułamkowe pozycje, swing, quantization poza siatkę całych cykli
- Automatyzacja parametrów, eksport audio/JSON, wersjonowanie tracka
- Automatyczna propagacja rename/delete bloków do tracków
