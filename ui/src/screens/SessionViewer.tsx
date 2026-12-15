import { useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { sessionActivity, turnPhase } from '../lib/session.ts';
import { useSessionFrames } from '../lib/useSessionFrames.ts';
import { traceAtom } from '../state/live.ts';
import { Transcript } from './Transcript.tsx';

// A read-only view of one session. Escape and the dismiss button close it;
// focus starts on the dismiss button so the keyboard can reach it at once.
export function SessionViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const { frames, connection, error, prepend } = useSessionFrames(id);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const activity = sessionActivity(frames);
  const phase = turnPhase(frames);
  // The agent's header label: its pool, else its agent name, from the trace.
  const holder = useAtomValue(traceAtom)?.sessions?.[id];
  const agent = holder?.pool || holder?.agent?.name || 'agent';

  useEffect(() => closeButton.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <section
      className="min-w-0 h-[70dvh] min-h-[320px] flex flex-col border-0 bg-paper [.lower-popup_&]:h-full [.lower-popup_&]:min-h-0"
      aria-label="Read-only session"
    >
      <div className="tag flex-wrap shrink-0">
        <span>session</span>
        <output
          className={
            'chat-state ml-auto text-small' +
            (connection === 'connected' && activity === 'working' ? ' text-ink bg-hi' : '')
          }
        >
          read only · {connection === 'connected' ? activity : connection}
        </output>
        <button ref={closeButton} className="push-right" onClick={onClose}>
          dismiss ×
        </button>
      </div>
      <div className="p-3u text-small wrap-anywhere border-b border-rule font-mono">{id}</div>
      <div
        className="session-output flex-1 overflow-auto min-h-0 p-page"
        ref={setViewport}
        aria-live="polite"
        aria-label="Session transcript"
      >
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!frames.length && !error && (
          <p className="muted">
            {connection === 'ended' ? 'No journal messages recorded.' : 'Waiting for session output…'}
          </p>
        )}
        <Transcript frames={frames} viewport={viewport} agent={agent} phase={phase} onOlder={prepend} />
      </div>
    </section>
  );
}
