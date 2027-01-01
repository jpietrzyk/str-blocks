import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CodeEditorModal } from './CodeEditorModal';

vi.mock('./CodeEditor', () => ({
  CodeEditor: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

function modalProps(overrides: Partial<Parameters<typeof CodeEditorModal>[0]> = {}) {
  return {
    blockName: 'Bas',
    initialCode: 'note("c3")',
    saving: false,
    error: null,
    onApply: vi.fn(),
    onSave: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('CodeEditorModal', () => {
  it('renderuje dialog i stosuje zmieniony kod', async () => {
    const user = userEvent.setup();
    const props = modalProps();
    render(<CodeEditorModal {...props} />);
    const dialog = screen.getByRole('dialog', { name: 'Edycja kodu: Bas' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    fireEvent.change(screen.getByLabelText('Kod bloku Bas'), {
      target: { value: 'note("e3")' },
    });
    await user.click(screen.getByRole('button', { name: 'Zastosuj' }));

    expect(props.onApply).toHaveBeenCalledWith('note("e3")');
  });

  it('wywołuje onSave z aktualnym kodem', async () => {
    const user = userEvent.setup();
    const props = modalProps();
    render(<CodeEditorModal {...props} />);
    fireEvent.change(screen.getByLabelText('Kod bloku Bas'), {
      target: { value: 'note("g3")' },
    });
    await user.click(screen.getByRole('button', { name: 'Zapisz blok' }));
    expect(props.onSave).toHaveBeenCalledWith('note("g3")');
  });

  it('pokazuje błąd i blokuje przyciski podczas zapisywania', () => {
    render(
      <CodeEditorModal
        {...modalProps({ saving: true, error: 'Nazwa nie może być pusta.' })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Zapisywanie...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Anuluj' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Zastosuj' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Nazwa nie może być pusta.');
  });

  it('potwierdza porzucenie zmienionego kodu przy Anuluj i Escape', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const props = modalProps();
    render(<CodeEditorModal {...props} />);
    fireEvent.change(screen.getByLabelText('Kod bloku Bas'), {
      target: { value: 'note("d3")' },
    });

    await user.click(screen.getByRole('button', { name: 'Anuluj' }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    await user.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Zamknij edytor kodu' }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('zamyka bez potwierdzenia, gdy kod się nie zmienił', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const props = modalProps();
    render(<CodeEditorModal {...props} />);

    await user.click(screen.getByRole('button', { name: 'Anuluj' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('zamyka modal kliknięciem tła', () => {
    const props = modalProps();
    render(<CodeEditorModal {...props} />);
    const backdrop = document.querySelector('.modal-backdrop') as HTMLElement;
    fireEvent.mouseDown(backdrop);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('blokuje przewijanie tła i przywraca fokus po zamknięciu', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(<CodeEditorModal {...modalProps()} />);
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
