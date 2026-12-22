interface LandingProps {
  supported: boolean;
  rememberedName: string | null;
  busy: boolean;
  error: string | null;
  onPick: () => void;
  onOpenRemembered: () => void;
}

export function Landing({ supported, rememberedName, busy, error, onPick, onOpenRemembered }: LandingProps) {
  return (
    <main className="landing">
      <div className="landing-card">
        <h1>str-blocks</h1>
        <p className="lead">Biblioteka bloków kodu Strudel z odsłuchem solo.</p>
        <p className="muted">
          Bloki zapisują się jako pliki <code>.strudel.md</code> w podfolderze <code>blocks/</code> wybranego
          katalogu. Katalog możesz wersjonować Gitem.
        </p>
        {!supported && (
          <p className="alert" role="alert">
            Ta przeglądarka nie obsługuje File System Access API. Otwórz aplikację w Chromium (Chrome, Edge, Opera).
          </p>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="landing-actions">
          {rememberedName && (
            <button type="button" className="primary" onClick={onOpenRemembered} disabled={!supported || busy}>
              Otwórz folder: {rememberedName}
            </button>
          )}
          <button
            type="button"
            className={rememberedName ? '' : 'primary'}
            onClick={onPick}
            disabled={!supported || busy}
          >
            {rememberedName ? 'Wybierz inny folder' : 'Wybierz folder'}
          </button>
        </div>
        {busy && <p className="muted">Otwieranie folderu...</p>}
      </div>
    </main>
  );
}
