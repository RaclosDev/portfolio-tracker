import { useState, type FormEvent } from 'react';
import { Dialog } from './Dialog.tsx';
import { errorText } from './feedback.tsx';

interface Request {
  title: string;
  label: string;
  initial: string;
  submitLabel: string;
  /** Guarda sin cerrar: si falla, el error sale bajo el campo y lo escrito sigue ahí. */
  save?: (value: string) => Promise<unknown>;
  resolve: (value: string | null) => void;
}

/**
 * Sustituto de window.prompt() con el estilo de la app.
 * Uso: const [ask, promptEl] = usePrompt(); … const name = await ask('Título', 'Etiqueta', 'inicial', 'Crear');
 * y renderizar {promptEl}.
 */
export function usePrompt() {
  const [req, setReq] = useState<Request | null>(null);

  const ask = (title: string, label: string, initial = '', submitLabel = 'Guardar', save?: Request['save']) =>
    new Promise<string | null>((resolve) => setReq({ title, label, initial, submitLabel, save, resolve }));

  const finish = (value: string | null) => {
    req?.resolve(value);
    setReq(null);
  };

  const element = req ? <PromptDialog key={req.title + req.initial} req={req} onDone={finish} /> : null;
  return [ask, element] as const;
}

function PromptDialog({ req, onDone }: { req: Request; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(req.initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = value.trim();
    if (busy) return;
    if (!text || !req.save) return onDone(text || null);
    setBusy(true);
    try {
      await req.save(text);
      onDone(text);
    } catch (err) {
      setError(errorText(err, 'No se pudo guardar.'));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={req.title}
      onClose={() => onDone(null)}
      frozen={busy}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => onDone(null)}>
            Cancelar
          </button>
          <button type="submit" form="prompt-form" className="btn btn--primary" disabled={busy || !value.trim()}>
            {req.submitLabel}
          </button>
        </>
      }
    >
      <form id="prompt-form" className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="prompt-input">{req.label}</label>
          <input
            id="prompt-input"
            data-autofocus
            value={value}
            maxLength={60}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? 'prompt-error' : undefined}
            onChange={(e) => { setValue(e.target.value); setError(null); }}
            onFocus={(e) => e.target.select()}
          />
          {error && <span id="prompt-error" className="field__error" role="alert">{error}</span>}
        </div>
      </form>
    </Dialog>
  );
}
