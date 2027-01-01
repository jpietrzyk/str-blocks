import { useMemo } from 'react';

interface CodePreviewProps {
  code: string;
  blockName: string;
  onEdit: () => void;
}

export function CodePreview({ code, blockName, onEdit }: CodePreviewProps) {
  const lines = useMemo(() => code.split('\n').length, [code]);
  return (
    <div className="code-section">
      <div className="code-header">
        <span>Kod Strudel</span>
        <span className="code-header-actions">
          <span className="hint">
            Wyrażenie zwracające pattern — bez <code>.play()</code> i <code>setcps()</code>.
          </span>
          <button type="button" className="edit-code-button" onClick={onEdit}>
            Edytuj kod
          </button>
        </span>
      </div>
      <button
        type="button"
        className="code-preview"
        onClick={onEdit}
        aria-label={`Edytuj kod bloku ${blockName}`}
        title="Kliknij, aby edytować kod"
      >
        <span className="code-preview-text">{code}</span>
      </button>
      <span className="code-preview-meta muted">{lines} linii</span>
    </div>
  );
}
