import { useMemo, useState } from 'react';
import {
  EXPORT_MAX_SECONDS,
  EXPORT_NORMALIZE_PEAK,
  resolveExportPlan,
  type ExportRange,
  type WavEncoding,
} from '../domain/export';
import { roundCycle } from '../domain/cycles';

export interface ExportRequest {
  range: ExportRange;
  includeTail: boolean;
  normalize: boolean;
  encoding: WavEncoding;
}

export interface ExportUiResult {
  fileName: string;
  peak: number;
  clipped: boolean;
  normalizedGain: number;
  durationSeconds: number;
}

function parseCycleText(text: string): number | undefined {
  const trimmed = text.trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? roundCycle(value) : undefined;
}

export function ExportPanel({
  totalLength,
  cpm,
  sampleRate,
  exporting,
  error,
  result,
  onExport,
  onCancel,
}: {
  totalLength: number;
  cpm: number;
  sampleRate: number;
  exporting: boolean;
  error: string | null;
  result: ExportUiResult | null;
  onExport: (request: ExportRequest) => void;
  onCancel: () => void;
}) {
  const [scope, setScope] = useState<'whole' | 'excerpt'>('whole');
  const [fromText, setFromText] = useState('0');
  const [toText, setToText] = useState(String(totalLength));
  const [includeTail, setIncludeTail] = useState(true);
  const [normalize, setNormalize] = useState(false);
  const [encoding, setEncoding] = useState<WavEncoding>('pcm16');

  const range: ExportRange | null = useMemo(() => {
    if (scope === 'whole') {
      return { fromCycle: 0, toCycle: totalLength };
    }
    const fromCycle = parseCycleText(fromText);
    const toCycle = parseCycleText(toText);
    if (fromCycle === undefined || toCycle === undefined) {
      return null;
    }
    return { fromCycle, toCycle };
  }, [scope, fromText, toText, totalLength]);

  const validation = useMemo(() => {
    if (!range) {
      return { ok: false as const, error: 'Podaj ułamkowe cykle zakresu eksportu.' };
    }
    const resolved = resolveExportPlan(
      range,
      totalLength,
      cpm / 60,
      includeTail,
    );
    if (!resolved.ok) {
      return resolved;
    }
    return resolved;
  }, [range, totalLength, cpm, includeTail]);

  return (
    <details className="panel export-panel">
      <summary>Eksport audio (WAV)</summary>
      <div className="export-controls">
        <label className="field">
          <span>Zakres</span>
          <select
            value={scope}
            onChange={(event) => {
              const next = event.target.value as 'whole' | 'excerpt';
              setScope(next);
              setFromText('0');
              setToText(String(totalLength));
            }}
          >
            <option value="whole">Cały track</option>
            <option value="excerpt">Wycinek</option>
          </select>
        </label>
        {scope === 'excerpt' && (
          <>
            <label className="field">
              <span>Od (cykle)</span>
              <input
                type="text"
                inputMode="decimal"
                value={fromText}
                onChange={(event) => setFromText(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Do (cykle)</span>
              <input
                type="text"
                inputMode="decimal"
                value={toText}
                onChange={(event) => setToText(event.target.value)}
              />
            </label>
          </>
        )}
        <label className="field">
          <span>Format WAV</span>
          <select value={encoding} onChange={(event) => setEncoding(event.target.value as WavEncoding)}>
            <option value="pcm16">PCM 16-bit</option>
            <option value="pcm24">PCM 24-bit</option>
            <option value="float32">Float 32-bit</option>
          </select>
        </label>
        <label className="export-check">
          <input
            type="checkbox"
            checked={includeTail}
            onChange={(event) => setIncludeTail(event.target.checked)}
          />
          <span>Dołącz ogon (do 16 s)</span>
        </label>
        <label className="export-check">
          <input
            type="checkbox"
            checked={normalize}
            onChange={(event) => setNormalize(event.target.checked)}
          />
          <span>Normalizuj do -1 dBFS</span>
        </label>
      </div>
      <p className="field-hint">
        Format: sample rate kontekstu audio ({sampleRate > 0 ? `${sampleRate} Hz` : 'brak'}), limit{' '}
        {EXPORT_MAX_SECONDS} s źródła i ogona. Eksport zatrzyma bieżące odtwarzanie.
      </p>
      {validation.ok ? (
        <p className="field-hint">
          Czas źródła: {validation.plan.sourceSeconds.toFixed(2)} s, render: {validation.plan.offlineSeconds.toFixed(2)} s.
        </p>
      ) : (
        <p className="field-error" role="alert">{validation.error}</p>
      )}
      {error && (
        <p className="alert editor-alert" role="alert">{error}</p>
      )}
      {result && (
        <p className="export-result" role="status">
          Zapisano {result.fileName}: {result.durationSeconds.toFixed(2)} s, szczyt {result.peak.toFixed(3)}
          {result.normalizedGain !== 1 ? ` (gain ${result.normalizedGain.toFixed(3)})` : ''}
          {result.clipped ? ' — PCM przycięty, rozważ float32 lub normalizację.' : ''}
        </p>
      )}
      <div className="export-actions">
        <button
          type="button"
          className="primary"
          disabled={exporting || !validation.ok}
          onClick={() => {
            if (!range || !validation.ok) {
              return;
            }
            onExport({ range, includeTail, normalize, encoding });
          }}
        >
          {exporting ? 'Renderuję eksport...' : 'Eksportuj WAV'}
        </button>
        {exporting && (
          <button type="button" onClick={onCancel}>
            Anuluj eksport
          </button>
        )}
      </div>
      <p className="field-hint">
        Normalizacja skaluje szczyt do {EXPORT_NORMALIZE_PEAK.toFixed(3)}. PCM jest przycinany do zakresu; float32 zachowuje wartości ponad 1.
      </p>
    </details>
  );
}
