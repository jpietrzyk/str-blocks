import type { Block } from '../domain/block';
import {
  MIX_GAIN_MAX,
  MIX_GAIN_MIN,
  MIX_PAN_MAX,
  MIX_PAN_MIN,
  MIX_SEND_MAX,
  MIX_SEND_MIN,
  createDefaultChannel,
} from '../domain/mix';
import {
  resetMixerChannel,
  updateMixerChannel,
  updateMixerMasterGain,
  type TrackDraft,
} from './trackDraft';
import { OptionalNumberInput } from './MixControls';

export function MixerPanel({
  draft,
  blocks,
  onChange,
}: {
  draft: TrackDraft;
  blocks: Block[];
  onChange: (next: TrackDraft) => void;
}) {
  const usedIds: string[] = [];
  for (const section of draft.sections) {
    for (const block of section.blocks) {
      if (!usedIds.includes(block.id)) {
        usedIds.push(block.id);
      }
    }
  }
  const names = new Map(blocks.map((block) => [block.id, block.name]));

  return (
    <details className="panel mixer-panel">
      <summary>Mikser</summary>
      <div className="mixer-master">
        <label className="field">
          <span>Master gain</span>
          <input
            type="number"
            inputMode="decimal"
            min={MIX_GAIN_MIN}
            max={MIX_GAIN_MAX}
            step={0.01}
            value={draft.mixer.master.gain}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed) && parsed >= MIX_GAIN_MIN && parsed <= MIX_GAIN_MAX) {
                onChange(updateMixerMasterGain(draft, parsed));
              }
            }}
          />
        </label>
      </div>
      {usedIds.length === 0 ? (
        <p className="muted">Dodaj bloki do klipów, żeby zobaczyć kanały miksera.</p>
      ) : (
        <div className="mixer-channels">
          {usedIds.map((blockId) => {
            const channel = draft.mixer.channels[blockId] ?? createDefaultChannel();
            return (
              <section key={blockId} className="mixer-channel" aria-label={`Kanał ${blockId}`}>
                <div className="mixer-channel-head">
                  <strong>{names.get(blockId) ?? blockId}</strong>
                  <code>{blockId}</code>
                </div>
                <div className="mixer-channel-controls">
                  <label className="field">
                    <span>Gain</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={MIX_GAIN_MIN}
                      max={MIX_GAIN_MAX}
                      step={0.01}
                      value={channel.gain}
                      onChange={(event) => {
                        const parsed = Number(event.target.value);
                        if (Number.isFinite(parsed) && parsed >= MIX_GAIN_MIN && parsed <= MIX_GAIN_MAX) {
                          onChange(updateMixerChannel(draft, blockId, { gain: parsed }));
                        }
                      }}
                    />
                  </label>
                  <OptionalNumberInput
                    label="Pan"
                    value={channel.pan}
                    min={MIX_PAN_MIN}
                    max={MIX_PAN_MAX}
                    onChange={(next) => onChange(updateMixerChannel(draft, blockId, { pan: next }))}
                  />
                  <OptionalNumberInput
                    label="Room"
                    value={channel.room}
                    min={MIX_SEND_MIN}
                    max={MIX_SEND_MAX}
                    onChange={(next) => onChange(updateMixerChannel(draft, blockId, { room: next }))}
                  />
                  <OptionalNumberInput
                    label="Delay"
                    value={channel.delay}
                    min={MIX_SEND_MIN}
                    max={MIX_SEND_MAX}
                    onChange={(next) => onChange(updateMixerChannel(draft, blockId, { delay: next }))}
                  />
                </div>
                <div className="mixer-buttons">
                  <button
                    type="button"
                    aria-pressed={channel.mute}
                    className={channel.mute ? 'mute active' : 'mute'}
                    onClick={() => onChange(updateMixerChannel(draft, blockId, { mute: !channel.mute }))}
                  >
                    Mute
                  </button>
                  <button
                    type="button"
                    aria-pressed={channel.solo}
                    className={channel.solo ? 'solo active' : 'solo'}
                    onClick={() => onChange(updateMixerChannel(draft, blockId, { solo: !channel.solo }))}
                  >
                    Solo
                  </button>
                  <button type="button" onClick={() => onChange(resetMixerChannel(draft, blockId))}>
                    Reset
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </details>
  );
}
