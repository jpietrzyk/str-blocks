# Informacje dla Agentów

Szybkie info na temat projektu i jego struktury

## Docs

W katalogu `doc/` znajdują się pliki `Markdown` zawierające przydatne informacje dotyczące tego co tutaj budujemy. Pełna lista z opisem znajduje się w `doc/index.md`.

## Zasady

Starajmy się popdążać utartymi ścieżkami i nie odkrywać koła od nowa.
Dobierajmy narzędzia do problemu, nie wybierajmy technologii tylko dla tego że jest ostatnio popularna.
Stack technologiczny dobierzemy na początkowym etapie - wtedy uzupełnimy.

## Stack

- Frontend: React + Vite + TypeScript
- Edytor kodu: CodeMirror 6
- Audio: `@strudel/web` (Web Audio API)
- Format bloków: `.strudel.md` (YAML frontmatter + blok kodu), parsowanie przez `js-yaml` i własny podział frontmattera
- Przechowywanie: File System Access API + IndexedDB (`idb-keyval`) na uchwyt katalogu
- Testy: Vitest + Testing Library
- Lint: ESLint

## Skrypty

- `npm run dev` — serwer developerski
- `npm test` — testy
- `npm run lint` — lint
- `npm run build` — typecheck i build produkcyjny
