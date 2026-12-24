import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Timeline } from './Timeline';
import { assignTimelineLanes } from './timelineLayout';
import { createDefaultMixer } from '../domain/mix';
import type { TrackDraft } from './trackDraft';

function stubCanvasRect(canvas: HTMLElement, left = 100) {
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: 0,
    left,
    top: 0,
    right: left + 480,
    bottom: 100,
    width: 480,
    height: 100,
    toJSON: () => ({}),
  });
}

function blockDraft(id: string) {
  return { id, offsetText: '0', overrides: {}, extra: {} };
}

function draft(): TrackDraft {
  return {
    id: 'set',
    name: 'Set',
    cpmText: '30',
    originalId: 'set',
    extra: {},
    mixer: createDefaultMixer(),
    sections: [
      { name: 'Intro', startText: '0', lengthText: '4', offsetText: '0', overrides: {}, blocks: [blockDraft('drums')], extra: {} },
      { name: 'Lead', startText: '2', lengthText: '2', offsetText: '0', overrides: {}, blocks: [blockDraft('lead')], extra: {} },
      { name: 'Drop', startText: '4', lengthText: '8', offsetText: '0', overrides: {}, blocks: [blockDraft('drums')], extra: {} },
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
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 4.0625, 2);
    fireEvent.pointerMove(lead, { pointerId: 1, clientX: 0 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 0, 2);
    fireEvent.pointerUp(lead, { pointerId: 1, clientX: 0 });

    const handle = screen.getByRole('slider', { name: 'Zmień długość klipu Lead' });
    onChangeClip.mockClear();
    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 200 });
    fireEvent.pointerMove(lead, { pointerId: 2, clientX: 280 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 2, 4);
    fireEvent.pointerMove(lead, { pointerId: 2, clientX: 0 });
    expect(onChangeClip).toHaveBeenLastCalledWith(1, 2, 0.020833);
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

  it('rysuje playhead i podświetla wszystkie aktywne klipy, także zaznaczone', () => {
    const { container } = render(
      <Timeline
        draft={draft()}
        selectedIndex={0}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        playheadCycle={2.5}
      />,
    );

    const playhead = container.querySelector('.timeline-playhead');
    expect(playhead).toHaveStyle({ left: '100px' });
    expect(screen.getByText('Pozycja: cykl 2.5 / 12')).toBeInTheDocument();

    const intro = screen.getByRole('button', { name: 'Klip Intro (start 0, długość 4)' });
    const lead = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' });
    const drop = screen.getByRole('button', { name: 'Klip Drop (start 4, długość 8)' });

    expect(intro).toHaveClass('active', 'selected');
    expect(intro).toHaveAttribute('aria-current', 'true');
    expect(lead).toHaveClass('active');
    expect(lead).toHaveAttribute('aria-current', 'true');
    expect(drop).not.toHaveClass('active');
    expect(drop).not.toHaveAttribute('aria-current');
  });

  it('podświetla właściwe klipy na granicach i zawija playhead', () => {
    const { container, rerender } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        playheadCycle={4}
      />,
    );

    expect(screen.getByRole('button', { name: 'Klip Drop (start 4, długość 8)' })).toHaveClass('active');
    expect(screen.getByRole('button', { name: 'Klip Intro (start 0, długość 4)' })).not.toHaveClass('active');
    expect(screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' })).not.toHaveClass('active');

    rerender(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        playheadCycle={12}
      />,
    );
    expect(container.querySelector('.timeline-playhead')).toHaveStyle({ left: '0px' });
    expect(screen.getByRole('button', { name: 'Klip Intro (start 0, długość 4)' })).toHaveClass('active');
  });

  it('pokazuje znacznik startu i pozycję, gdy track nie gra', () => {
    const { container } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        startCycle={5}
      />,
    );

    expect(container.querySelector('.timeline-start-marker')).toHaveStyle({ left: '200px' });
    expect(container.querySelector('.timeline-playhead')).not.toBeInTheDocument();
    expect(screen.getByText('Start: cykl 5 / 12')).toBeInTheDocument();
  });

  it('mapuje kliknięcie linijki lub pustego toru na cykl i ignoruje kliknięcia klipów', () => {
    const onSeek = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={onSelect}
        onChangeClip={vi.fn()}
        onSeek={onSeek}
      />,
    );
    const canvas = container.querySelector('.timeline-canvas') as HTMLElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 0,
      left: 100,
      top: 0,
      right: 580,
      bottom: 100,
      width: 480,
      height: 100,
      toJSON: () => ({}),
    });

    fireEvent.click(canvas, { clientX: 185 });
    expect(onSeek).toHaveBeenLastCalledWith(2.125);
    fireEvent.click(canvas, { clientX: 40 });
    expect(onSeek).toHaveBeenLastCalledWith(0);
    fireEvent.click(canvas, { clientX: 800 });
    expect(onSeek).toHaveBeenLastCalledWith(11.999999);

    onSeek.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' }));
    expect(onSelect).toHaveBeenCalledWith(1);
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('obsługuje klawiaturę linijki: strzałki, Shift, Home/End i Enter', () => {
    const onSeek = vi.fn();
    const onSeekPreview = vi.fn();
    const { rerender } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        startCycle={2}
        onSeek={onSeek}
        onSeekPreview={onSeekPreview}
      />,
    );
    const ruler = screen.getByRole('slider', { name: 'Cel startu / pozycja seek' });

    fireEvent.keyDown(ruler, { key: 'ArrowRight' });
    expect(onSeek).toHaveBeenLastCalledWith(3);
    fireEvent.keyDown(ruler, { key: 'ArrowRight', shiftKey: true });
    expect(onSeek).toHaveBeenLastCalledWith(6);
    fireEvent.keyDown(ruler, { key: 'Home' });
    expect(onSeek).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(ruler, { key: 'End' });
    expect(onSeek).toHaveBeenLastCalledWith(11.999999);
    expect(onSeekPreview).not.toHaveBeenCalled();

    onSeek.mockClear();
    rerender(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        playheadCycle={1}
        startCycle={2}
        onSeek={onSeek}
        onSeekPreview={onSeekPreview}
      />,
    );
    fireEvent.keyDown(ruler, { key: 'ArrowRight' });
    expect(onSeekPreview).toHaveBeenLastCalledWith(3);
    expect(onSeek).not.toHaveBeenCalled();

    rerender(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        playheadCycle={1}
        startCycle={3}
        onSeek={onSeek}
        onSeekPreview={onSeekPreview}
      />,
    );
    fireEvent.keyDown(ruler, { key: 'Enter' });
    expect(onSeek).toHaveBeenCalledWith(3);
  });

  it('kliknięcie bez ruchu nadal wykonuje seek, a przeciągnięcie linią uruchamia scrub', async () => {
    const onSeek = vi.fn();
    const onScrubStart = vi.fn();
    const onScrubMove = vi.fn();
    const onScrubEnd = vi.fn();
    const onScrubCancel = vi.fn();
    const { container } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        startCycle={0}
        onSeek={onSeek}
        onScrubStart={onScrubStart}
        onScrubMove={onScrubMove}
        onScrubEnd={onScrubEnd}
        onScrubCancel={onScrubCancel}
      />,
    );
    const canvas = container.querySelector('.timeline-canvas') as HTMLElement;
    stubCanvasRect(canvas);

    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 140 });
    fireEvent.pointerUp(canvas, { pointerId: 1, button: 0, clientX: 140 });
    fireEvent.click(canvas, { clientX: 140 });
    expect(onSeek).toHaveBeenLastCalledWith(1);
    expect(onScrubStart).not.toHaveBeenCalled();

    onSeek.mockClear();
    fireEvent.pointerDown(canvas, { pointerId: 2, button: 0, clientX: 140 });
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 156 });
    expect(onScrubStart).toHaveBeenCalledWith(1);
    expect(onScrubMove).toHaveBeenCalledWith(1.4);
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 196 });
    fireEvent.pointerUp(canvas, { pointerId: 2, button: 0, clientX: 196 });

    expect(onScrubMove).toHaveBeenLastCalledWith(2.4);
    expect(onScrubEnd).toHaveBeenCalledWith(2.4);
    expect(onScrubCancel).not.toHaveBeenCalled();
    fireEvent.click(canvas, { clientX: 196 });
    expect(onSeek).not.toHaveBeenCalled();

    await waitFor(() => expect(onScrubEnd).toHaveBeenCalledTimes(1));
  });

  it('przeciąga uchwyt znacznika startu z podglądem pozycji i aktywnego klipu', async () => {
    const onScrubStart = vi.fn();
    const onScrubMove = vi.fn();
    const onScrubEnd = vi.fn();
    const { container } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        startCycle={2}
        onScrubStart={onScrubStart}
        onScrubMove={onScrubMove}
        onScrubEnd={onScrubEnd}
      />,
    );
    const canvas = container.querySelector('.timeline-canvas') as HTMLElement;
    stubCanvasRect(canvas);
    const handle = container.querySelector('.timeline-scrub-handle') as HTMLElement;

    fireEvent.pointerDown(handle, { pointerId: 3, button: 0, clientX: 184 });
    expect(onScrubStart).toHaveBeenCalledWith(2);
    expect(container.querySelector('.timeline-playhead')).toHaveStyle({ left: '80px' });
    expect(container.querySelector('.timeline-start-marker')).not.toBeInTheDocument();
    expect(screen.getByText('Scratch: cykl 2 / 12')).toBeInTheDocument();

    fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 264 });
    await waitFor(() => expect(onScrubMove).toHaveBeenLastCalledWith(4));
    expect(screen.getByText('Scratch: cykl 4 / 12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Klip Drop (start 4, długość 8)' })).toHaveClass('active');

    fireEvent.pointerUp(canvas, { pointerId: 3, button: 0, clientX: 264 });
    expect(onScrubEnd).toHaveBeenCalledWith(4);
    await waitFor(() => expect(container.querySelector('.timeline-playhead')).not.toBeInTheDocument());
    expect(screen.getByText('Start: cykl 2 / 12')).toBeInTheDocument();
  });

  it('anuluje scrub Escape, pointercancel i utratą capture, przywracając widok', async () => {
    const onSeek = vi.fn();
    const onScrubStart = vi.fn();
    const onScrubEnd = vi.fn();
    const onScrubCancel = vi.fn();
    const { container, unmount } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        startCycle={2}
        onSeek={onSeek}
        onScrubStart={onScrubStart}
        onScrubEnd={onScrubEnd}
        onScrubCancel={onScrubCancel}
      />,
    );
    const canvas = container.querySelector('.timeline-canvas') as HTMLElement;
    stubCanvasRect(canvas);
    const handle = container.querySelector('.timeline-scrub-handle') as HTMLElement;

    fireEvent.pointerDown(handle, { pointerId: 4, button: 0, clientX: 184 });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onScrubCancel).toHaveBeenCalledTimes(1);
    expect(onScrubEnd).not.toHaveBeenCalled();
    expect(container.querySelector('.timeline-playhead')).not.toBeInTheDocument();
    fireEvent.pointerUp(canvas, { pointerId: 4, button: 0, clientX: 184 });
    fireEvent.click(canvas, { clientX: 184 });
    expect(onSeek).not.toHaveBeenCalled();

    fireEvent.pointerDown(handle, { pointerId: 5, button: 0, clientX: 184 });
    fireEvent.pointerCancel(canvas, { pointerId: 5 });
    expect(onScrubCancel).toHaveBeenCalledTimes(2);

    fireEvent.pointerDown(handle, { pointerId: 6, button: 0, clientX: 184 });
    fireEvent.lostPointerCapture(canvas, { pointerId: 6 });
    expect(onScrubCancel).toHaveBeenCalledTimes(3);
    expect(onScrubEnd).not.toHaveBeenCalled();

    unmount();
  });

  it('nie rozpoczyna scrubu przy przeciąganiu klipu', () => {
    const onScrubStart = vi.fn();
    const { container } = render(
      <Timeline
        draft={draft()}
        selectedIndex={null}
        onSelect={vi.fn()}
        onChangeClip={vi.fn()}
        onScrubStart={onScrubStart}
      />,
    );
    const canvas = container.querySelector('.timeline-canvas') as HTMLElement;
    stubCanvasRect(canvas);
    const lead = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' });

    fireEvent.pointerDown(lead, { pointerId: 7, button: 0, clientX: 200 });
    fireEvent.pointerMove(lead, { pointerId: 7, clientX: 250 });
    fireEvent.pointerUp(lead, { pointerId: 7, clientX: 250 });

    expect(onScrubStart).not.toHaveBeenCalled();
  });
});
