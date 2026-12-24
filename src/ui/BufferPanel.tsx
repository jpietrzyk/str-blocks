import { normalizeBufferTransform, type BufferTransform } from '../domain/bufferPlayback';
import {
  BUFFER_DENSITY_LIMITS,
  BUFFER_GRAIN_LIMITS,
  type BufferPlaybackUiState,
} from './bufferUi';

interface BufferPanelProps {
  state: BufferPlaybackUiState;
  totalLength: number;
  error: string | null;
  onChange: (next: BufferPlaybackUiState) => void;
}

function formatRate(rate: number): string {
  return `${rate.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}×`;
}

export function BufferPanel({ state, totalLength, error, onChange }: BufferPanelProps) {
  const transform = state.transform;
  const minRate = transform.mode === 'tape' ? 0.25 : 0.5;
  const grainDisabled = transform.mode !== 'granular';

  function updateTransform(patch: Partial<BufferTransform>) {
    onChange({
      ...state,
      transform: normalizeBufferTransform({ ...transform, ...patch }),
    });
  }

  function handleScopeChange(scope: 'whole' | 'excerpt') {
    const nextTo =
      scope === 'excerpt' && state.toText.trim() === ''
        ? String(Math.max(1, Math.floor(totalLength)))
        : state.toText;
    const nextFrom = scope === 'excerpt' && state.fromText.trim() === '' ? '0' : state.fromText;
    onChange({ ...state, scope, fromText: nextFrom, toText: nextTo });
  }

  return (
    <details className="buffer-panel" open={state.enabled || undefined}>
      <summary>Odsłuch z bufora — taśma, time-stretch, granulacja, wstecz</summary>
      <div className="buffer-panel-body">
        <label className="buffer-toggle">
          <input
            type="checkbox"
            checked={state.enabled}
            onChange={(event) => onChange({ ...state, enabled: event.target.checked })}
          />
          <span>Odsłuch z wyrenderowanego bufora</span>
        </label>

        {state.enabled && (
          <>
            <div className="buffer-row">
              <label className="field">
                <span>Zakres bufora</span>
                <select
                  value={state.scope}
                  onChange={(event) =>
                    handleScopeChange(event.target.value === 'excerpt' ? 'excerpt' : 'whole')
                  }
                >
                  <option value="whole">Cały track</option>
                  <option value="excerpt">Wycinek cykli</option>
                </select>
              </label>
              {state.scope === 'excerpt' && (
                <>
                  <label className="field">
                    <span>Od cyklu</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={state.fromText}
                      onChange={(event) =>
                        onChange({ ...state, fromText: event.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Do cyklu (na wyłączność)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={state.toText}
                      onChange={(event) => onChange({ ...state, toText: event.target.value })}
                    />
                  </label>
                </>
              )}
            </div>

            <div className="buffer-row buffer-transform-row">
              <label className="field">
                <span>Tryb</span>
                <select
                  value={transform.mode}
                  onChange={(event) =>
                    updateTransform({
                      mode:
                        event.target.value === 'stretch' || event.target.value === 'granular'
                          ? event.target.value
                          : 'tape',
                    })
                  }
                >
                  <option value="tape">Taśma (varispeed)</option>
                  <option value="stretch">Time-stretch (zachowaj wysokość)</option>
                  <option value="granular">Granulacja</option>
                </select>
              </label>
              <label className="field buffer-rate-field">
                <span>Prędkość: {formatRate(transform.rate)}</span>
                <input
                  type="range"
                  min={minRate}
                  max={2}
                  step={0.05}
                  value={transform.rate}
                  onChange={(event) => updateTransform({ rate: Number(event.target.value) })}
                />
              </label>
              <label className="buffer-direction">
                <input
                  type="checkbox"
                  checked={transform.reverse}
                  onChange={(event) => updateTransform({ reverse: event.target.checked })}
                />
                <span>Wstecz</span>
              </label>
            </div>

            {transform.mode === 'granular' && (
              <div className="buffer-row">
                <label className="field buffer-rate-field">
                  <span>Ziarno: {Math.round(transform.grainMs)} ms</span>
                  <input
                    type="range"
                    min={BUFFER_GRAIN_LIMITS.min}
                    max={BUFFER_GRAIN_LIMITS.max}
                    step={5}
                    value={transform.grainMs}
                    onChange={(event) => updateTransform({ grainMs: Number(event.target.value) })}
                  />
                </label>
                <label className="field buffer-rate-field">
                  <span>Gęstość (nakładanie): {transform.density}×</span>
                  <input
                    type="range"
                    min={BUFFER_DENSITY_LIMITS.min}
                    max={BUFFER_DENSITY_LIMITS.max}
                    step={1}
                    value={transform.density}
                    onChange={(event) => updateTransform({ density: Number(event.target.value) })}
                  />
                </label>
              </div>
            )}

            <p className="field-hint buffer-hint">
              Pierwsze Play renderuje bufor offline (maks. 120 s); kolejne Play i seek korzystają z
              gotowego bufora. Prędkość, kierunek i tryb zmieniasz w trakcie gry bez re-renderu.
              {grainDisabled ? '' : ' Ziarno i gęstość działają w granulacji.'}
            </p>
            {error && (
              <p className="field-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}
