import { useEffect, useState } from 'react';
import type { MixOverrides } from '../domain/mix';
import {
  MIX_GAIN_MAX,
  MIX_GAIN_MIN,
  MIX_PAN_MAX,
  MIX_PAN_MIN,
  MIX_SEND_MAX,
  MIX_SEND_MIN,
} from '../domain/mix';

export function OptionalNumberInput({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  disabled = false,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number | undefined) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setText((current) => {
      const parsed = current.trim() === '' ? undefined : Number(current.replace(',', '.'));
      if (parsed === value) {
        return current;
      }
      return value === undefined ? '' : String(value);
    });
  }, [value]);

  return (
    <label className="field mix-number-field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        placeholder="dziedzicz"
        value={text}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          if (raw.trim() === '') {
            onChange(undefined);
            return;
          }
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
            onChange(parsed);
          }
        }}
      />
    </label>
  );
}

function BooleanOverrideSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean | undefined;
  onChange: (value: boolean | undefined) => void;
}) {
  return (
    <label className="field mix-number-field">
      <span>{label}</span>
      <select
        value={value === undefined ? '' : value ? 'true' : 'false'}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === '' ? undefined : raw === 'true');
        }}
      >
        <option value="">dziedzicz</option>
        <option value="true">tak</option>
        <option value="false">nie</option>
      </select>
    </label>
  );
}

export function OverridesEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: MixOverrides;
  onChange: (next: MixOverrides) => void;
}) {
  if (Object.keys(value.extra ?? {}).length > 0) {
    // Nieznane pola są zachowywane przy edycji znanych wartości.
  }
  const patch = (key: keyof MixOverrides, next: number | boolean | undefined) => {
    const updated: MixOverrides = { ...value };
    if (next === undefined) {
      delete updated[key];
    } else {
      (updated as Record<string, unknown>)[key] = next;
    }
    onChange(updated);
  };
  return (
    <fieldset className="overrides-editor">
      <legend>{label}</legend>
      <div className="overrides-grid">
        <OptionalNumberInput
          label="Gain (mnożnik)"
          value={value.gain}
          min={MIX_GAIN_MIN}
          max={MIX_GAIN_MAX}
          onChange={(next) => patch('gain', next)}
        />
        <OptionalNumberInput
          label="Pan"
          value={value.pan}
          min={MIX_PAN_MIN}
          max={MIX_PAN_MAX}
          onChange={(next) => patch('pan', next)}
        />
        <OptionalNumberInput
          label="Room"
          value={value.room}
          min={MIX_SEND_MIN}
          max={MIX_SEND_MAX}
          onChange={(next) => patch('room', next)}
        />
        <OptionalNumberInput
          label="Delay"
          value={value.delay}
          min={MIX_SEND_MIN}
          max={MIX_SEND_MAX}
          onChange={(next) => patch('delay', next)}
        />
        <BooleanOverrideSelect
          label="Mute"
          value={value.mute}
          onChange={(next) => patch('mute', next)}
        />
        <BooleanOverrideSelect
          label="Solo"
          value={value.solo}
          onChange={(next) => patch('solo', next)}
        />
      </div>
    </fieldset>
  );
}
