import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { CodeEditor } from './CodeEditor';

interface CodeEditorModalProps {
  blockName: string;
  initialCode: string;
  saving: boolean;
  error: string | null;
  onApply: (code: string) => void;
  onSave: (code: string) => void;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function CodeEditorModal({
  blockName,
  initialCode,
  saving,
  error,
  onApply,
  onSave,
  onClose,
}: CodeEditorModalProps) {
  const [code, setCode] = useState(initialCode);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const dirty = code !== initialCode;

  useEffect(() => {
    const previousActive = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const editor = dialogRef.current?.querySelector<HTMLElement>('.cm-content');
    (editor ?? dialogRef.current)?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousActive?.focus?.();
    };
  }, []);

  function requestClose() {
    if (dirty && !window.confirm('Masz niezapisane zmiany w edytorze kodu. Odrzucić je?')) {
      return;
    }
    onClose();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
      (element) => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true',
    );
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
      return;
    }
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) {
      requestClose();
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={handleBackdropMouseDown}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={dialogRef}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <header className="modal-head">
          <div>
            <h2 id={titleId}>Edycja kodu: {blockName}</h2>
            <p className="modal-hint muted">
              Wyrażenie zwracające pattern — bez <code>.play()</code> i <code>setcps()</code>.
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={requestClose}
            aria-label="Zamknij edytor kodu"
            title="Zamknij"
          >
            ✕
          </button>
        </header>

        {error && (
          <p className="alert modal-alert" role="alert">
            {error}
          </p>
        )}

        <div className="modal-code">
          <CodeEditor
            value={code}
            onChange={setCode}
            ariaLabel={`Kod bloku ${blockName}`}
          />
        </div>

        <footer className="modal-actions">
          <button type="button" onClick={requestClose} disabled={saving}>
            Anuluj
          </button>
          <button type="button" onClick={() => onApply(code)} disabled={saving}>
            Zastosuj
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => onSave(code)}
            disabled={saving}
          >
            {saving ? 'Zapisywanie...' : 'Zapisz blok'}
          </button>
        </footer>
      </div>
    </div>
  );
}
