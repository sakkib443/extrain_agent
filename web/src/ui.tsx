import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { api } from './api.ts';

export function Field(props: {
  label: string; hint?: string; value: string; onChange: (v: string) => void;
  type?: string; rows?: number; placeholder?: string; autoComplete?: string; required?: boolean;
}) {
  const id = useId();
  const common = {
    id, value: props.value, placeholder: props.placeholder, required: props.required,
    'aria-describedby': props.hint ? `${id}-hint` : undefined,
  };
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.hint && <p className="hint" id={`${id}-hint`}>{props.hint}</p>}
      {props.rows
        ? <textarea {...common} rows={props.rows} onChange={(e) => props.onChange(e.target.value)} />
        : <input {...common} type={props.type ?? 'text'} autoComplete={props.autoComplete ?? 'off'} onChange={(e) => props.onChange(e.target.value)} />}
    </div>
  );
}

/** Form with one submit button that shows progress, success and errors beside it. */
export function Form(props: { onSubmit: () => Promise<string | void>; button: string; children: ReactNode; extra?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const done = await props.onSubmit();
      if (done) setMessage({ ok: true, text: done });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} onChange={() => setMessage(null)}>
      {props.children}
      <div className="actions">
        <button className="primary" disabled={busy}>{busy ? 'অপেক্ষা করুন...' : props.button}</button>
        {props.extra}
        <span role="status" className={message?.ok ? 'ok' : 'error'}>{message?.text}</span>
      </div>
    </form>
  );
}

export function Page(props: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="page">
      <header className="page-head">
        <h1>{props.title}</h1>
        {props.intro && <p>{props.intro}</p>}
      </header>
      {props.children}
    </div>
  );
}

/** `null` loads nothing, for data this person may not see. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (path === null) return;
    try {
      setData(await api<T>('GET', path));
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }, [path]);
  useEffect(() => void reload(), [reload]);
  return { data, setData, error, reload };
}

export function Loading({ error, retry }: { error: string; retry: () => void }) {
  return error
    ? <p className="error">{error} <button onClick={retry}>আবার চেষ্টা করুন</button></p>
    : <p className="muted">লোড হচ্ছে...</p>;
}
