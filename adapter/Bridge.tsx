'use client';
import { useEffect, useRef, useState } from 'react';
import { Purchase } from './PayPage';
import styles from './PayPage.module.css';

type Gate = { id: string; finish: (paid: boolean) => void };
// Only the selected same-origin POST participates. The original request stays in
// this page's memory and is retried once after the server confirms settlement.
export default function OnePayBridge({ route }: { route: string }) {
  const [gate, open] = useState<Gate>();
  const current = useRef<Gate | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!gate) return;
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, [gate]);
  useEffect(() => {
    const previous = window.fetch;
    const fetchWithPaywall: typeof window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString(), location.href);
      if (
        url.origin !== location.origin ||
        url.pathname.replace(/\/$/, '') !== route ||
        (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() !== 'POST'
      )
        return previous.call(window, input, init);
      const req = new Request(input, init);
      if (!req.headers.has('idempotency-key') && !req.headers.has('x-onepay-task-id'))
        req.headers.set('Idempotency-Key', crypto.randomUUID());
      const retry = req.clone();
      const res = await previous.call(window, req);
      if (res.status !== 402 || current.current || req.signal.aborted) return res;
      const blocked = await res
        .clone()
        .json()
        .catch(() => null);
      if (blocked?.code !== 'ONEPAY_REQUIRED' || !blocked.taskId) return res;
      const purchased = await new Promise<boolean>((resolve) => {
        const cancel = () => g.finish(false);
        const g: Gate = {
          id: blocked.taskId,
          finish(value) {
            req.signal.removeEventListener('abort', cancel);
            if (current.current === g) {
              current.current = undefined;
              open(undefined);
            }
            resolve(value);
          },
        };
        current.current = g;
        req.signal.addEventListener('abort', cancel, { once: true });
        open(g);
      });
      return purchased ? previous.call(window, retry) : res;
    };
    window.fetch = fetchWithPaywall;
    return () => {
      if (window.fetch === fetchWithPaywall) window.fetch = previous;
      current.current?.finish(false);
    };
  }, [route]);
  if (!gate) return null;
  return (
    <dialog
      ref={dialog}
      aria-label="选择模拟支付方式"
      className={styles.modal}
      onCancel={(e) => {
        e.preventDefault();
        gate.finish(false);
      }}
    >
      <Purchase taskId={gate.id} onPaid={() => gate.finish(true)} cancel={() => gate.finish(false)} />
    </dialog>
  );
}
