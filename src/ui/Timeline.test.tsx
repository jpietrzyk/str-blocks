import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Timeline } from './Timeline';
import { assignTimelineLanes } from './timelineLayout';
import type { TrackDraft } from './trackDraft';

function draft(): TrackDraft {
  return {
    id: 'set',
    name: 'Set',
    cpmText: '30',
    originalId: 'set',
    extra: {},
    sections: [
      { name: 'Intro', startText: '0', lengthText: '4', blocks: ['drums'], extra: {} },
      { name: 'Lead', startText: '2', lengthText: '2', blocks: ['lead'], extra: {} },
      { name: 'Drop', startText: '4', lengthText: '8', blocks: ['drums'], extra: {} },
    ],
  };
}

describe('Timeline', () => {
  it('rozmieszcza klipy na osi czasu i osobnych torach przy nakładaniu', () => {
    const clips = assignTimelineLanes(draft().sections);
    expect(clips.map((clip) => [clip.section.name, clip.lane])).toEqual([
      ['Intro', 0],
      ['Lead', 1],
      ['Drop', 0],
    ]);
  });

  it('renderuje pozycje, oznacza zaznaczenie i zgłasza kliknięcie', async () => {
    const onSelect = vi.fn();
    const onChangeClip = vi.fn();
    const user = userEvent.setup();
    render(
      <Timeline draft={draft()} selectedIndex={0} onSelect={onSelect} onChangeClip={onChangeClip} />,
    );

    expect(screen.getByRole('region', { name: 'Timeline' })).toBeInTheDocument();
    const intro = screen.getByRole('button', { name: 'Klip Intro (start 0, długość 4)' });
    const lead = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' });
    const drop = screen.getByRole('button', { name: 'Klip Drop (start 4, długość 8)' });

    expect(intro).toHaveStyle({ left: '0px', width: '160px', top: '6px' });
    expect(lead).toHaveStyle({ left: '80px', width: '80px', top: '54px' });
    expect(drop).toHaveStyle({ left: '160px', width: '320px', top: '6px' });
    expect(intro).toHaveAttribute('aria-pressed', 'true');
    expect(lead).toHaveAttribute('aria-pressed', 'false');

    await user.click(lead);
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it('przeciąga klip ze snapowaniem i zmianą długości z ograniczeniami', () => {
    const onSelect = vi.fn();
    const onChangeClip = vi.fn();
    render(
      <Timeline draft={draft()} selectedIndex={null} onSelect={onSelect} onChangeClip={onChangeClip} />,
    );

    const lead = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' });
    fireEvent.pointerDown(lead, { pointerId: 1, button: 0, clientX: 200 });
    fireEvent.pointerMove(lead, { pointerId: 1, clientX: 283 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 4, 2);
    fireEvent.pointerMove(lead, { pointerId: 1, clientX: 0 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 0, 2);
    fireEvent.pointerUp(lead, { pointerId: 1, clientX: 0 });

    const handle = screen.getByRole('slider', { name: 'Zmień długość klipu Lead' });
    onChangeClip.mockClear();
    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 200 });
    fireEvent.pointerMove(lead, { pointerId: 2, clientX: 280 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 2, 4);
    fireEvent.pointerMove(lead, { pointerId: 2, clientX: 0 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 2, 1);
    fireEvent.pointerUp(lead, { pointerId: 2, clientX: 0 });
  });

  it('pozwala przesuwać i zmieniać długość klipu z klawiatury', () => {
    const onChangeClip = vi.fn();
    render(
      <Timeline draft={draft()} selectedIndex={null} onSelect={vi.fn()} onChangeClip={onChangeClip} />,
    );

    const lead = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' });
    fireEvent.keyDown(lead, { key: 'ArrowRight' });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 3, 2);
    fireEvent.keyDown(lead, { key: 'ArrowLeft' });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 1, 2);

    const handle = screen.getByRole('slider', { name: 'Zmień długość klipu Lead' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 2, 3);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 2, 1);
  });

  it('oznacza niepoprawny start lub długość klipu', () => {
    const invalid = draft();
    invalid.sections[0] = { ...invalid.sections[0], startText: '-1' };
    invalid.sections[1] = { ...invalid.sections[1], lengthText: '0' };

    const clips = assignTimelineLanes(invalid.sections);
    expect(clips.find((clip) => clip.index === 0)?.invalid).toBe(true);
    expect(clips.find((clip) => clip.index === 1)?.invalid).toBe(true);
    expect(clips.find((clip) => clip.index === 2)?.invalid).toBe(false);
  });
});
