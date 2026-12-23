import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { ChatSession } from '../../../packages/jobshop-client/index.js';
import type { SessionEvent } from '../../../packages/jobshop-client/rpc.js';
import { md } from '../lib/markdown.ts';
import { client } from '../lib/api.ts';
import { reconcile } from '../lib/reconcile.ts';
import { turnLabel, type PendingMessage, type TurnPhase } from '../lib/session.ts';

export interface ThreadAnchor {
  rootSeq?: number;
  rootMessage?: string;
  preview: string;
}

type Message = SessionEvent & { key: string; pending?: PendingMessage };

const shown = ['turn_start', 'note', 'text', 'tool', 'image'];

// Rows come from frames: streamed text frames join into one row, a tool's
// updates replace its row, and a row keeps its key when an older page
// completes it, so a streamed row never remounts. Passive room notes (`note`)
// are deduplicated once claimed by a `turn_start`.
function build(frames: SessionEvent[], pending: PendingMessage[], rowKeys: Map<number, string>): Message[] {
  const out: Message[] = [];
  const tools = new Map<string, Message>();
  const delivered = new Set(
    frames
      .filter((frame) => frame.type !== 'note')
      .flatMap((frame) => (frame.messages || []).map((message) => message.id)),
  );
  const seenNotes = new Set<string>();
  let text: Message | undefined;
  for (const frame of frames) {
    if (frame.type === 'note') {
      const notes = (frame.messages || []).filter((message) => {
        if (delivered.has(message.id) || seenNotes.has(message.id)) return false;
        seenNotes.add(message.id);
        return true;
      });
      if (!notes.length) continue;
      text = undefined;
      out.push({ ...frame, messages: notes, key: 'note-' + notes[0].id });
      continue;
    }
    if (frame.type === 'text' && text) {
      text.text = (text.text || '') + (frame.text || '');
      text.key = rowKeys.get(frame.seq!) || text.key;
      rowKeys.set(frame.seq!, text.key);
      continue;
    }
    if (frame.type === 'turn_start' || frame.type === 'turn_end') tools.clear();
    if (['turn_start', 'turn_end', 'tool', 'image'].includes(frame.type) || frame.error) text = undefined;
    if (frame.type === 'tool' && frame.tool) {
      const previous = tools.get(frame.tool.id);
      if (previous) {
        previous.tool = { ...previous.tool!, ...frame.tool };
        previous.key = rowKeys.get(frame.seq!) || previous.key;
        rowKeys.set(frame.seq!, previous.key);
        if (frame.images?.length) previous.images = frame.images;
        continue;
      }
    }
    if (shown.includes(frame.type) || frame.error) {
      const message: Message = { ...frame, key: rowKeys.get(frame.seq!) || 'frame-' + frame.seq };
      rowKeys.set(frame.seq!, message.key);
      out.push(message);
      if (frame.tool) tools.set(frame.tool.id, message);
      if (frame.type === 'text') text = message;
    }
  }
  for (const message of pending) {
    if (!delivered.has(message.id) && !seenNotes.has(message.id)) {
      out.push({ session: '', type: 'pending', key: message.id, pending: message });
    }
  }
  return out;
}

const PHASE_HEIGHT = 24;

const dataURL = (image: { mime_type: string; data: string }) => 'data:' + image.mime_type + ';base64,' + image.data;

// The raw prompt is the message envelope plus the controller context,
// which Desk already shows above it. Drop the context so the disclosure
// holds only what the context box does not.
function rawExtra(raw: string, context?: string): string {
  const known = new Set(
    (context || '')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean),
  );
  return raw
    .split(/\n{2,}/)
    .filter((p) => !known.has(p.trim()))
    .join('\n\n')
    .trim();
}

// Who a row belongs to (JOB-137). A turn_start with an operator message is
// the human's; one with only controller context (or a legacy prompt) is the
// controller's; every other row is the agent's.
type Role = 'human' | 'agent' | 'controller';
const roleOf = (message: Message): Role =>
  message.pending || message.type === 'note'
    ? 'human'
    : message.type === 'turn_start'
      ? message.raw_prompt && message.messages?.length
        ? 'human'
        : 'controller'
      : 'agent';

// The sender label of an operator message. Desk users and the admin CLI are
// the operator, so `you`; another sender keeps its own name.
const senderOf = (from: string) => (!from || from === 'admin' || from.startsWith('desk:') ? 'you' : from);

// A virtualized transcript with variable-height rows, anchored to the end:
// it follows new rows while the reader is at the bottom and keeps the place
// when older history loads above (TanStack Virtual's anchorTo and
// followOnAppend). Frames are owned by the caller; older pages go through
// onOlder, which prepends them.
export function Transcript({
  frames,
  viewport,
  pending = [],
  agent = 'agent',
  phase = null,
  threads = [],
  onOlder,
  onOpenThread,
  onForkThread,
}: {
  frames: SessionEvent[];
  viewport: HTMLDivElement | null;
  pending?: PendingMessage[];
  // The agent's label in its sender header: its pool or agent name.
  agent?: string;
  // What the agent is doing while a turn runs; null when idle (JOB-192).
  phase?: TurnPhase | null;
  // Active child threads anchored to messages in this room.
  threads?: ChatSession[];
  onOlder: (older: SessionEvent[]) => void;
  onOpenThread?: (thread: ChatSession) => void;
  onForkThread?: (anchor: ThreadAnchor) => void;
}) {
  const rowKeys = useRef(new Map<number, string>());
  const previous = useRef<Message[]>([]);
  const messages = useMemo(() => {
    const next = reconcile(previous.current, build(frames, pending, rowKeys.current));
    previous.current = next;
    return next;
  }, [frames, pending]);

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const remember = (key: string, open: boolean) =>
    setExpanded((set) => {
      if (set.has(key) === open) return set;
      const next = new Set(set);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });

  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: messages.length,
    getScrollElement: () => viewport,
    getItemKey: (index) => messages[index].key,
    estimateSize: () => 90,
    paddingStart: 28,
    // Room for the turn indicator, so it follows the end like a row.
    paddingEnd: PHASE_HEIGHT,
    anchorTo: 'end',
    followOnAppend: true,
    scrollEndThreshold: 80,
    overscan: 6,
    useFlushSync: false,
  });

  // The first rows start at the end of the conversation.
  const [started, setStarted] = useState(false);
  useLayoutEffect(() => {
    if (!viewport || !messages.length || started) return;
    virtualizer.scrollToEnd();
    setStarted(true);
  }, [viewport, messages.length, started, virtualizer]);

  // History: load older pages while the reader is near the top.
  const [before, setBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const alive = useRef(true);
  const abort = useRef(new AbortController());
  useEffect(() => {
    alive.current = true;
    abort.current = new AbortController();
    return () => {
      alive.current = false;
      abort.current.abort();
    };
  }, []);
  useEffect(() => {
    if (before !== null) return;
    const first = frames.find((frame) => frame.first)?.first ?? frames.find((frame) => frame.seq)?.seq;
    if (first) setBefore(first);
  }, [frames, before]);

  const offset = virtualizer.scrollOffset || 0;
  const total = virtualizer.getTotalSize();
  const nearStart = offset < 160 || (!!viewport && total <= viewport.clientHeight);

  async function older() {
    if (before === null || before <= 1 || loading) return;
    setLoading(true);
    setHistoryError('');
    let cursor = before;
    try {
      let entries: SessionEvent[] = [];
      // A page of protocol bookkeeping is not the beginning of the journal.
      do {
        const data = await client.get(
          `api/session/${encodeURIComponent(frames[0].session)}/events?before=${cursor}&limit=200`,
          {
            signal: abort.current.signal,
          },
        );
        if (!alive.current) return;
        if (!Number.isInteger(data.first) || data.first < 1 || data.first >= cursor)
          throw new Error('History cursor did not advance.');
        cursor = data.first;
        entries = [...(data.events || []), ...entries];
      } while (cursor > 1 && !entries.some((frame) => shown.includes(frame.type) || frame.error));
      onOlder(entries);
      setBefore(cursor);
    } catch (cause) {
      if (alive.current) setHistoryError(String(cause));
    } finally {
      if (alive.current) setLoading(false);
    }
  }
  const olderRef = useRef(older);
  olderRef.current = older;
  useEffect(() => {
    if (
      (started || !messages.length) &&
      nearStart &&
      before !== null &&
      before > 1 &&
      !loading &&
      !historyError &&
      frames.length
    ) {
      void olderRef.current();
    }
  }, [started, messages.length, nearStart, before, loading, historyError, frames.length]);

  return (
    <div className="virtual-transcript" style={{ height: total + 'px' }}>
      <div className="history-loader">
        {historyError ? (
          <>
            <button onClick={() => void older()}>retry history</button>
            <span className="error" role="alert" title={historyError}>
              {historyError}
            </span>
          </>
        ) : loading ? (
          <output>loading history…</output>
        ) : before !== null && before > 1 ? (
          <button onClick={() => void older()}>load older</button>
        ) : before === 1 ? (
          <span className="muted">start of conversation</span>
        ) : null}
      </div>
      {virtualizer.getVirtualItems().map((row) => {
        const message = messages[row.index];
        if (!message) return null;
        const afterTool = !!messages[row.index - 1]?.tool;
        const role = roleOf(message);
        const prior = messages[row.index - 1];
        // An agent turn is labeled once, on its first row: the rows after it
        // (text, tools, more text) belong to the same speaker.
        const lead = role === 'agent' && (!prior || roleOf(prior) !== 'agent');
        return (
          <div
            key={row.key}
            ref={virtualizer.measureElement}
            className={
              'transcript-row role-' +
              role +
              (lead ? ' lead' : '') +
              (afterTool && message.tool ? ' tool-next' : '') +
              (afterTool && !message.tool ? ' after-tools' : '')
            }
            data-index={row.index}
            data-row-key={message.key}
            style={{ transform: 'translateY(' + row.start + 'px)' }}
          >
            <Row
              message={message}
              expanded={expanded}
              remember={remember}
              lead={lead}
              agent={agent}
              threads={threads}
              onOpenThread={onOpenThread}
              onForkThread={onForkThread}
            />
          </div>
        );
      })}
      {phase && (
        <div
          className="turn-phase muted absolute inset-x-0 bottom-0 pl-3u text-small leading-[24px] whitespace-nowrap overflow-hidden text-ellipsis"
          data-phase={phase.kind}
          style={{ height: PHASE_HEIGHT + 'px' }}
        >
          {turnLabel(phase)}
        </div>
      )}
    </div>
  );
}

const Row = memo(function Row({
  message,
  expanded,
  remember,
  lead,
  agent,
  threads,
  onOpenThread,
  onForkThread,
}: {
  message: Message;
  expanded: ReadonlySet<string>;
  remember: (key: string, open: boolean) => void;
  lead: boolean;
  agent: string;
  threads: ChatSession[];
  onOpenThread?: (thread: ChatSession) => void;
  onForkThread?: (anchor: ThreadAnchor) => void;
}) {
  const threadsFor = (seq?: number, msgId?: string) =>
    threads.filter(
      (th) =>
        (msgId && th.root_message === msgId) || (seq && seq > 0 && th.root_seq === seq && (!msgId || !th.root_message)),
    );
  const details = (suffix: string) => ({
    open: expanded.has(message.key + suffix),
    onToggle: (event: React.SyntheticEvent<HTMLDetailsElement>) =>
      remember(message.key + suffix, event.currentTarget.open),
  });
  const images = (alt: string) =>
    (message.images || []).map((image, i) => (
      <img
        key={i}
        className="block max-w-full max-h-[480px] object-contain my-3u"
        src={dataURL(image)}
        alt={alt}
        loading="lazy"
      />
    ));
  if (message.pending) {
    const p = message.pending;
    return (
      <>
        <Speaker label="you" side="human" />
        <div className="operator" data-message={p.id}>
          {p.text}
          {p.attachments.length > 0 && <small>{p.attachments.join(', ')}</small>}
          <output className="message-delivery muted">{p.state === 'sending' ? 'sending…' : 'queued'}</output>
        </div>
      </>
    );
  }
  if (message.type === 'note') {
    return (
      <>
        {(message.messages || []).map((original) => (
          <div key={original.id} className="message">
            <Speaker
              label={
                (original.origin?.author || senderOf(original.from)) +
                (original.origin?.gateway ? ` [${original.origin.gateway}]` : '') +
                ' · note'
              }
              side="human"
              title={'from ' + original.from}
            />
            <div
              className="operator markdown"
              data-message={original.id}
              dangerouslySetInnerHTML={{ __html: md(original.text || '') }}
            />
            <ThreadLinks
              anchored={threadsFor(undefined, original.id)}
              onOpenThread={onOpenThread}
              onFork={
                onForkThread
                  ? () => onForkThread({ rootMessage: original.id, preview: original.text || '' })
                  : undefined
              }
            />
          </div>
        ))}
      </>
    );
  }
  if (message.type === 'turn_start') {
    return (
      <>
        {/* Controller context and the raw prompt follow the human message they
            came with and stay muted disclosures with no sender header, so they
            do not read as a turn of their own. A turn with no human message
            (controller work) shows only its disclosures, and the agent reply
            after it carries the header. */}
        {message.raw_prompt ? (
          <>
            {(message.messages || []).map((original) => (
              <div key={original.id} className="message">
                <Speaker
                  label={
                    (original.origin?.author || senderOf(original.from)) +
                    (original.origin?.gateway ? ` [${original.origin.gateway}]` : '')
                  }
                  side="human"
                  title={'from ' + original.from}
                />
                <div className="operator" data-message={original.id}>
                  {original.text}
                </div>
                <ThreadLinks
                  anchored={threadsFor(message.seq, original.id)}
                  onOpenThread={onOpenThread}
                  onFork={
                    onForkThread
                      ? () =>
                          onForkThread({
                            rootSeq: message.seq || undefined,
                            rootMessage: original.id,
                            preview: original.text || '',
                          })
                      : undefined
                  }
                />
              </div>
            ))}
            {(message.context || rawExtra(message.raw_prompt, message.context) !== '') && (
              <div className="debug-tray">
                {message.context && (
                  <details className="controller-context debug-chip" {...details(':context')}>
                    <summary title="Controller context" aria-label="Controller context">
                      <span className="debug-icon" aria-hidden="true">
                        ⓘ
                      </span>
                      <span className="debug-label">controller context</span>
                    </summary>
                    <div className="markdown" dangerouslySetInnerHTML={{ __html: md(message.context) }} />
                  </details>
                )}
                {/* A turn with no human message is all context: its raw prompt
                    is the same text, so it is not shown a second time. */}
                {rawExtra(message.raw_prompt, message.context) !== '' && (
                  <details className="raw-prompt debug-chip" {...details(':raw')}>
                    <summary title="Raw model prompt" aria-label="Raw model prompt">
                      <span className="debug-icon mono" aria-hidden="true">
                        {'{}'}
                      </span>
                      <span className="debug-label">raw model prompt</span>
                    </summary>
                    <pre>{rawExtra(message.raw_prompt, message.context)}</pre>
                  </details>
                )}
              </div>
            )}
          </>
        ) : (
          (message.context || message.text) && (
            <div className="debug-tray">
              {message.context && (
                <details className="controller-context debug-chip" {...details(':context')}>
                  <summary title="Controller context" aria-label="Controller context">
                    <span className="debug-icon" aria-hidden="true">
                      ⓘ
                    </span>
                    <span className="debug-label">controller context</span>
                  </summary>
                  <div className="markdown" dangerouslySetInnerHTML={{ __html: md(message.context) }} />
                </details>
              )}
              {message.text && (
                <details className="controller-context legacy-prompt debug-chip" {...details(':legacy')}>
                  <summary title="Legacy prompt" aria-label="Legacy prompt">
                    <span className="debug-icon mono" aria-hidden="true">
                      ⌘
                    </span>
                    <span className="debug-label">legacy prompt</span>
                  </summary>
                  <pre>{message.text}</pre>
                </details>
              )}
            </div>
          )
        )}
        {images('User attachment')}
      </>
    );
  }
  if (message.tool) {
    const status = message.tool.status || '';
    const glyph =
      status === 'failed' || status === 'error'
        ? '!'
        : status === 'running' || status === 'pending' || status === 'in_progress'
          ? '…'
          : '✓';
    return (
      <>
        {lead && <Speaker label={agent} side="agent" />}
        <details className="tool mono" data-status={status} {...details(':tool')}>
          <summary title={`${message.tool.intent || message.tool.title || 'tool'} (${status})`}>
            <span className="tool-glyph" aria-hidden="true">
              {glyph}
            </span>
            <span className="tool-title">{message.tool.intent || message.tool.title || 'tool'}</span>
          </summary>
          <pre>{[message.tool.target, message.tool.input, message.tool.output].filter(Boolean).join('\n')}</pre>
          {images('Tool output')}
        </details>
      </>
    );
  }
  const agentThreads = message.type === 'text' && message.seq ? threadsFor(message.seq) : [];
  return (
    <>
      {lead && <Speaker label={agent} side="agent" />}
      <div className={'markdown' + (message.error ? ' error' : '')}>
        <span
          style={{ display: 'contents' }}
          dangerouslySetInnerHTML={{ __html: md(message.text || message.error || '') }}
        />
        {images('Agent output')}
      </div>
      {message.type === 'text' && (
        <ThreadLinks
          anchored={agentThreads}
          onOpenThread={onOpenThread}
          onFork={
            onForkThread && message.seq
              ? () => onForkThread({ rootSeq: message.seq, preview: (message.text || '').slice(0, 140) })
              : undefined
          }
        />
      )}
    </>
  );
});

function ThreadLinks({
  anchored,
  onOpenThread,
  onFork,
}: {
  anchored: ChatSession[];
  onOpenThread?: (thread: ChatSession) => void;
  onFork?: () => void;
}) {
  if (!anchored.length && !onFork) return null;
  return (
    <div className="thread-links">
      {anchored.map((th) => (
        <button key={th.id} type="button" className="thread-chip" onClick={() => onOpenThread?.(th)}>
          ↳ {th.title}
        </button>
      ))}
      {onFork && (
        <button
          type="button"
          className="thread-fork-btn muted"
          onClick={onFork}
          title="Start a thread from this message"
        >
          ↳ thread
        </button>
      )}
    </div>
  );
}

// The sender header: a compact label bar above a turn. The label carries the
// meaning, the gutter and bar colors only reinforce it.
function Speaker({ label, side, title }: { label: string; side: Role; title?: string }) {
  return (
    <div className={'speaker speaker-' + side} title={title}>
      {label}
    </div>
  );
}
