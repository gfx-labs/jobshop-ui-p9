import { Popover } from '@base-ui/react/popover';
import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai';
import { memo, useMemo, useState } from 'react';
import type { AttentionItem, SessionInfo } from '../../../packages/jobshop-client/rpc.js';
import { Markdown } from '../components/Markdown.tsx';
import { TitleAction } from '../components/TitleAction.tsx';
import { ticketMenuRef, TicketMenuButton } from '../components/TicketMenu.tsx';
import { parseTitle } from '../lib/titles.ts';
import { activityOf } from '../lib/activity.ts';
import { client } from '../lib/api.ts';
import { ago, type Flight } from '../lib/model.ts';
import { useDeskRoute, useUrlText } from '../lib/route.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import { state as ticketState, statusLetter } from '../lib/trace.ts';
import {
  answer,
  attach,
  discuss,
  goSection,
  navigate,
  openChatSession,
  openTrace,
  toggleSince,
  triage,
} from '../state/actions.ts';
import {
  attention,
  chatPoolAtom,
  chatPoolsAtom,
  connectedAtom,
  lastFocusAtom,
  nowAtom,
  systemAtom,
  truncatedAtom,
} from '../state/live.ts';
import {
  busyAtom,
  chatListAtom,
  collapsedAtom,
  currentItemAtom,
  currentKeyAtom,
  flightsAtom,
  focusedAtom,
  hideHoldsAtom,
  isAdminAtom,
  liveSessionAtom,
  noteAtom,
  sortOldestAtom,
  watchedSessionAtom,
  type Chat as ChatInfo,
} from '../state/ui.ts';
import { NewRoom } from './ChatDialogs.tsx';

const minuteOf = (t: number) => Math.floor(t / 60000) * 60000;

// Attention items that are not tickets (a quarantined pool, config and
// ingest health) have no ticket id to copy or open.
const notTickets = new Set(['pool', 'outage', 'config', 'config-invalid', 'ingest', 'journal-lag']);

export function Home() {
  const route = useDeskRoute();
  return (
    <>
      {route.since && <SinceBar />}
      <OverviewStatus />
      <Waiting />
      <Rooms />
      <NotMoving />
      <InFlight />
      <HomeShortcuts />
    </>
  );
}

function OverviewStatus() {
  const waitingCount = useAtomValue(attention.ids).length;
  const flights = useAtomValue(flightsAtom);
  const chats = useAtomValue(chatListAtom);
  const connected = useAtomValue(connectedAtom);
  const system = useAtomValue(systemAtom);

  const openRooms = useMemo(() => chats.filter((c) => c.state !== 'archived' && c.room), [chats]);
  const workingRooms = useMemo(() => openRooms.filter((c) => c.state === 'working').length, [openRooms]);
  const openEscalations = useMemo(
    () =>
      chats.filter(
        (c) => c.state !== 'archived' && (c.key.startsWith('escalation:') || c.key.startsWith('attention:')),
      ),
    [chats],
  );
  const stalledCount = useMemo(() => flights.filter((f) => f.stalled && !f.hold).length, [flights]);
  const activeSessions = system?.sessions?.filter((s) => s.alive).length ?? 0;

  return (
    <section className="overview-status" aria-label="Overview status">
      <button
        type="button"
        className={'status-card' + (waitingCount > 0 ? ' alert' : '')}
        onClick={() => goSection('waiting')}
      >
        <span className="status-card-label">escalations</span>
        <strong className="status-card-value mono">{waitingCount}</strong>
        <span className="status-card-meta muted">
          {waitingCount === 0
            ? 'all clear'
            : openEscalations.length > 0
              ? `${openEscalations.length} open chat${openEscalations.length === 1 ? '' : 's'}`
              : 'waiting on you'}
        </span>
      </button>
      <button type="button" className="status-card" onClick={() => navigate('rooms')}>
        <span className="status-card-label">rooms</span>
        <strong className="status-card-value mono">{openRooms.length}</strong>
        <span className="status-card-meta muted">
          {workingRooms > 0 ? `${workingRooms} active` : openRooms.length ? 'open workspace ▸' : 'none yet'}
        </span>
      </button>
      <button type="button" className="status-card" onClick={() => goSection('inflight')}>
        <span className="status-card-label">in flight</span>
        <strong className="status-card-value mono">{flights.length}</strong>
        <span className="status-card-meta muted">
          {stalledCount > 0 ? `${stalledCount} stalled` : 'moving normally'}
        </span>
      </button>
      <button type="button" className="status-card" onClick={() => navigate('system')}>
        <span className="status-card-label">system</span>
        <strong className="status-card-value mono">{connected ? 'ok' : 'offline'}</strong>
        <span className="status-card-meta muted">
          {system ? `${activeSessions} live · ${system.status?.tick_seconds?.toFixed(1) || '0'}s` : 'connecting…'}
        </span>
      </button>
    </section>
  );
}

// Home's keyboard shortcuts exist only while Home is mounted: a route change
// unregisters them, and the library skips text entry and IME composition.
function HomeShortcuts() {
  const ids = useAtomValue(attention.ids);
  const current = useAtomValue(currentItemAtom);
  const [, setFocused] = useAtom(focusedAtom);
  const move = (delta: number) => {
    const index = ids.findIndex((key) => key === (current ? current.kind + ':' + current.id : ''));
    const next = ids[Math.max(0, Math.min(ids.length - 1, index + delta))] || '';
    setFocused(next.slice(next.indexOf(':') + 1));
  };
  useShortcuts([
    { hotkey: 'J', callback: () => move(1) },
    { hotkey: 'K', callback: () => move(-1) },
    { hotkey: 'D', callback: () => void discuss() },
    ...(['1', '2', '3', '4', '5'] as const).map((key) => ({
      hotkey: key,
      callback: () => {
        if (current?.options?.some((o) => o.id === Number(key))) void answer(Number(key));
      },
    })),
  ]);
  return null;
}

function SinceBar() {
  const lastFocus = useAtomValue(lastFocusAtom);
  return (
    <div className="tag">
      Since {lastFocus && !lastFocus.startsWith('0001') ? new Date(lastFocus).toLocaleString() : 'first visit'}
      <button onClick={toggleSince}>clear</button>
    </div>
  );
}

function Collapse({ name, label }: { name: string; label: string }) {
  const [collapsed, set] = useAtom(collapsedAtom);
  return (
    <button aria-label={'Toggle ' + label} onClick={() => set({ ...collapsed, [name]: !collapsed[name] })}>
      {collapsed[name] ? '▸' : '▾'}
    </button>
  );
}

function Waiting() {
  const keys = useAtomValue(attention.ids);
  const collapsed = useAtomValue(collapsedAtom).waiting;
  return (
    <section className="waiting" id="waiting" aria-label="Waiting">
      <div className="tag">
        <Collapse name="waiting" label="waiting" />
        <span className="mono">/waiting</span>
        <button onClick={() => document.getElementById('answer-note')?.focus()}>answer</button>
        <button onClick={() => void discuss()}>discuss</button>
        <button className="wide" onClick={() => triage(keys.map((key) => key.slice(key.indexOf(':') + 1)))}>
          triage-in-chat
        </button>
        <span className="push-right muted">{keys.length}</span>
      </div>
      {!collapsed && (
        <div className="section-body rows">
          {!keys.length && <p className="muted">Nothing waiting on you.</p>}
          {keys.map((key) => (
            <AttentionRow key={key} itemKey={key} />
          ))}
        </div>
      )}
    </section>
  );
}

const AttentionRow = memo(function AttentionRow({ itemKey }: { itemKey: string }) {
  const item = useAtomValue(useMemo(() => attention.entity(itemKey), [itemKey]));
  const focused = useAtomValue(useMemo(() => atom((get) => get(currentKeyAtom) === itemKey), [itemKey]));
  const setFocused = useSetAtom(focusedAtom);
  const now = minuteOf(useAtomValue(nowAtom));
  if (!item) return null;
  const target = notTickets.has(item.kind) ? null : { id: item.id, ref: item.ref, item };
  return (
    <article className={focused ? 'focused' : undefined} ref={target ? ticketMenuRef(target) : undefined}>
      <Reference item={item} />
      {item.kind !== 'pool' && item.kind !== 'outage' && (
        <a href={'?view=trace&ref=' + encodeURIComponent(item.id)} aria-label={'TL ' + (item.ref || item.id)}>
          TL
        </a>
      )}
      {target && <TicketMenuButton target={target} />}
      <TitleAction className="item-title" title={item.title} onActivate={() => setFocused(item.id)}>
        {' '}
        <span className="muted">{ago(item.since, now)}</span>
      </TitleAction>
      {focused ? (
        <Focused item={item} />
      ) : (
        <span className="compact-options muted">{(item.options || []).map((o) => o.title).join(' · ')}</span>
      )}
    </article>
  );
});

function Reference({ item }: { item: AttentionItem }) {
  return item.url && /^https?:\/\//i.test(item.url) ? (
    <a href={item.url} target="_blank" rel="noopener noreferrer">
      <b>{item.ref || item.id}</b>
    </a>
  ) : (
    <b>{item.ref || item.id}</b>
  );
}

function Focused({ item }: { item: AttentionItem }) {
  const busy = useAtomValue(busyAtom);
  const [note, setNote] = useAtom(noteAtom);
  return (
    <>
      <Markdown className="attention-context markdown" text={item.context || item.summary || ''} />
      <div className="options">
        {(item.options || []).map((option) => (
          <button
            key={option.id}
            className={option.recommended ? 'recommended' : undefined}
            disabled={busy}
            onClick={() => void answer(option.id)}
          >
            {option.id} {option.title}
            {option.recommended ? ' (recommended)' : ''}
            {option.description ? ': ' + option.description : ''}
          </button>
        ))}
      </div>
      <details className="answer-note">
        <summary>add answer note</summary>
        <label htmlFor="answer-note">note sent with your choice</label>
        <textarea id="answer-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
      </details>
    </>
  );
}

function NotMoving() {
  const flights = useAtomValue(flightsAtom);
  const [hideHolds, setHideHolds] = useAtom(hideHoldsAtom);
  const collapsed = useAtomValue(collapsedAtom)['not-moving'];
  const now = minuteOf(useAtomValue(nowAtom));
  const stalled = useMemo(() => flights.filter((r) => r.stalled && (!hideHolds || !r.hold)), [flights, hideHolds]);
  return (
    <section className="not-moving" aria-label="Not moving">
      <div className="tag">
        <Collapse name="not-moving" label="not moving" />
        <span className="mono">/not-moving</span>
        <button onClick={() => attach(stalled.map((r) => r.ref))}>diagnose</button>
        <button onClick={() => setHideHolds(!hideHolds)}>{hideHolds ? 'show-holds' : 'hide-holds'}</button>
        <span className="push-right muted">{stalled.length}</span>
      </div>
      {!collapsed && (
        <div className="section-body rows">
          {stalled.map((row) => (
            <p
              key={row.id}
              className={row.hold ? 'muted' : undefined}
              ref={ticketMenuRef({ id: row.id, ref: row.ref, session: row.holder })}
            >
              <button className="mono" onClick={() => openTrace(row.id)}>
                {row.ref}
              </button>{' '}
              <TicketMenuButton target={{ id: row.id, ref: row.ref, session: row.holder }} /> {ago(row.since, now)}{' '}
              <Markdown inline text={row.diagnosis} />
              {row.hold ? ' (external hold?)' : ''}
            </p>
          ))}
          {!stalled.length && <p className="muted">No stalled work. Threshold: 3h since last push or run activity.</p>}
        </div>
      )}
    </section>
  );
}

function InFlight() {
  const flights = useAtomValue(flightsAtom);
  const route = useDeskRoute();
  const [filter, setFilter] = useUrlText('filter', route.filter);
  const lastFocus = useAtomValue(lastFocusAtom);
  const truncated = useAtomValue(truncatedAtom);
  const [sortOldest, setSortOldest] = useAtom(sortOldestAtom);
  const collapsed = useAtomValue(collapsedAtom).inflight;
  const now = minuteOf(useAtomValue(nowAtom));
  const filtered = useMemo(() => {
    const terms = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const since = route.since && lastFocus ? Date.parse(lastFocus) : 0;
    return flights
      .filter(
        (r) =>
          terms.every((term) =>
            `${parseTitle(r.title).text} ${r.id} ${r.step} ${r.repo} ${r.ref} ${r.waiting} ${r.prs.map((p) => p.label).join(' ')}`
              .toLowerCase()
              .includes(term),
          ) &&
          (!route.since || !lastFocus || Date.parse(r.run.run.updated_at) > since),
      )
      .toSorted((a, b) => (sortOldest ? 1 : -1) * (Date.parse(a.since) - Date.parse(b.since)));
  }, [flights, filter, route.since, lastFocus, sortOldest]);
  const steps = useMemo(() => [...new Set(flights.map((r) => r.step))], [flights]);
  return (
    <section className="inflight" id="inflight" aria-label="In flight">
      <div className="tag">
        <Collapse name="inflight" label="inflight" />
        <span className="mono">/inflight</span>
        <button onClick={() => setSortOldest(!sortOldest)}>sort</button>
        <button
          onClick={() => {
            if (filtered[0]) openTrace(filtered[0].id);
          }}
        >
          trace
        </button>
        <input
          aria-label="Filter inflight"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="step, repo or ref"
        />
        <button onClick={() => setFilter('')}>clear</button>
        <span className="push-right muted">{filtered.length}</span>
      </div>
      {!collapsed && (
        <div className="section-body">
          <div className="step-strip mono">
            {steps.map((step) => (
              <button
                key={step}
                className={filter === step ? 'chosen' : undefined}
                onClick={() => setFilter(filter === step ? '' : step)}
              >
                {step} {flights.filter((r) => r.step === step).length}
              </button>
            ))}
          </div>
          {truncated && <p className="warn">Showing the first 100 runs. Narrow the controller query for more.</p>}
          <div className="table-scroll refs">
            <table className="mono rows">
              <thead>
                <tr>
                  <th title="Status: O open, R running, C closed">s</th>
                  <th>ticket</th>
                  <th className="ref-col">issue</th>
                  <th className="ref-col">pr</th>
                  <th>step</th>
                  <th title="What the current step is doing now. A running run can be waiting.">activity</th>
                  <th>
                    <button onClick={() => setSortOldest(!sortOldest)}>age</button>
                  </th>
                  <th className="wide" title="The run's lifecycle state. Opens the holding session when there is one.">
                    run
                  </th>
                  <th aria-label="actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <FlightRow key={row.id} row={row} now={now} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

// PRUnavailable marks a run whose PR links could not be read (#1294). A
// run with no PR yet keeps the dash.
function PRUnavailable({ className }: { className?: string }) {
  return (
    <span
      className={'pr-unavailable ' + (className || '')}
      title="The PR link data could not be read, so a PR may exist. This is not the same as no PR yet."
    >
      pr unavailable
    </span>
  );
}

const FlightRow = memo(function FlightRow({ row, now }: { row: Flight; now: number }) {
  const setWatched = useSetAtom(watchedSessionAtom);
  const session = useAtomValue(liveSessionAtom(row.holder));
  const activity = activityOf(row.run, row.stepTicket, row.holder ? session : undefined, now);
  const ext = { target: '_blank', rel: 'noopener noreferrer' } as const;
  const target = { id: row.id, ref: row.ref, session: row.holder };
  return (
    <tr className={row.stalled ? 'stalled' : undefined} ref={ticketMenuRef(target)}>
      <td className="ticket-status" title={ticketState(row.run.run)} aria-label={ticketState(row.run.run)}>
        {statusLetter(row.run.run)}
      </td>
      <td>
        <TitleAction
          className="ticket-label"
          title={row.title}
          fallback={row.ref}
          tip={row.ref === row.id ? row.id : `${row.id} · ${row.ref}`}
          onActivate={(e) => (e.shiftKey ? attach([row.ref]) : openTrace(row.id))}
        />
        {row.issueURL && (
          <a className="ticket-issue ref-stack" href={row.issueURL} {...ext}>
            {row.ref}
          </a>
        )}
        {row.prs.map((pr) => (
          <a key={pr.url} className="ticket-issue ref-stack" href={pr.url} {...ext}>
            {pr.label}
          </a>
        ))}
        {!row.prs.length && row.prState === 'unavailable' && <PRUnavailable className="ticket-issue ref-stack" />}
      </td>
      <td className="ref-col">
        {row.issueURL ? (
          <a href={row.issueURL} {...ext}>
            {row.ref}
          </a>
        ) : (
          '–'
        )}
      </td>
      <td className="ref-col">
        {row.prs.length ? (
          row.prs.map((pr, i) => (
            <span key={pr.url}>
              {i ? ', ' : ''}
              <a href={pr.url} {...ext}>
                {pr.label}
              </a>
            </span>
          ))
        ) : row.prState === 'unavailable' ? (
          <PRUnavailable />
        ) : (
          '–'
        )}
      </td>
      <td>{row.step}</td>
      <td className={'activity ' + activity.kind} data-activity={activity.kind}>
        <b>{activity.label}</b>
        {activity.detail && (
          <>
            {' '}
            <Markdown inline text={activity.detail} />
          </>
        )}
      </td>
      <td title={row.source}>{ago(row.since, now)}</td>
      <td className="wide">
        <button
          disabled={!row.holder}
          onClick={() => {
            openTrace(row.id);
            setWatched(row.holder);
          }}
        >
          {row.state}
        </button>
      </td>
      <td>
        <TicketMenuButton target={target} />
      </td>
    </tr>
  );
});

export function Rooms() {
  const chats = useAtomValue(chatListAtom);
  const route = useDeskRoute();
  const defaultPool = useAtomValue(chatPoolAtom);
  const chatPools = useAtomValue(chatPoolsAtom);
  const isAdmin = useAtomValue(isAdminAtom);
  const collapsed = useAtomValue(collapsedAtom).rooms && route.view === 'home';
  const now = minuteOf(useAtomValue(nowAtom));
  const waitingKeys = useAtomValue(attention.ids);
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [roomError, setRoomError] = useState('');

  const { rooms, threadsByParent, escalations, directChats } = useMemo(() => {
    const openRooms: ChatInfo[] = [];
    const byParent = new Map<string, ChatInfo[]>();
    const esc: ChatInfo[] = [];
    const direct: ChatInfo[] = [];
    for (const chat of chats) {
      if (chat.state === 'archived') continue;
      if (chat.room) openRooms.push(chat);
      else if (chat.parent_session) {
        const list = byParent.get(chat.parent_session) || [];
        list.push(chat);
        byParent.set(chat.parent_session, list);
      } else if (chat.key.startsWith('escalation:') || chat.key.startsWith('attention:')) {
        esc.push(chat);
      } else {
        direct.push(chat);
      }
    }
    const byRecent = (a: ChatInfo, b: ChatInfo) =>
      (b.updated || '').localeCompare(a.updated || '') || a.title.localeCompare(b.title);
    openRooms.sort(byRecent);
    esc.sort(byRecent);
    direct.sort(byRecent);
    for (const list of byParent.values()) list.sort(byRecent);
    return { rooms: openRooms, threadsByParent: byParent, escalations: esc, directChats: direct };
  }, [chats]);

  async function createRoom(opts: { name: string; pool: string; replyMode: 'mention' | 'always'; prompt: string }) {
    setCreating(true);
    setRoomError('');
    try {
      const info = await client.post<SessionInfo>('api/chat/manage', {
        action: 'room',
        name: opts.name,
        pool: opts.pool || undefined,
        reply_mode: opts.replyMode,
        prompt: opts.prompt || undefined,
      });
      const fields = info.ticket?.fields as
        | { key?: string; reply_mode?: string; prompt?: string; suspended?: boolean }
        | undefined;
      setNewRoomOpen(false);
      openChatSession({
        id: info.id,
        key: fields?.key || 'room:' + info.id,
        pool: info.ticket?.pool || opts.pool || undefined,
        title: info.display_name || opts.name,
        named: true,
        room: true,
        reply_mode: fields?.reply_mode || opts.replyMode,
        prompt: fields?.prompt || opts.prompt || undefined,
        alive: info.alive,
        state: info.busy ? 'working' : fields?.suspended ? 'suspended' : 'idle',
        updated: info.ticket?.updated_at || new Date().toISOString(),
      });
    } catch (e) {
      setRoomError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  }

  const newRoomControl = isAdmin && (
    <Popover.Root
      open={newRoomOpen}
      onOpenChange={(next) => {
        setNewRoomOpen(next);
        if (next) setRoomError('');
      }}
    >
      <Popover.Trigger disabled={creating}>{route.view === 'rooms' ? '+ room' : 'new room'}</Popover.Trigger>
      <NewRoom
        pools={chatPools}
        defaultPool={defaultPool}
        onCreate={(opts) => void createRoom(opts)}
        busy={creating}
        error={roomError}
      />
    </Popover.Root>
  );

  // Full Hermes-style channel & escalation sidebar on ?view=rooms.
  if (route.view === 'rooms') {
    return (
      <section className="rooms rooms-sidebar" id="rooms" aria-label="Rooms">
        <div className="tag">
          <span className="mono">/rooms</span>
          {newRoomControl}
          <span className="push-right muted">{rooms.length}</span>
        </div>
        <div className="sidebar-scroll">
          <div className="sidebar-group">
            <div className="sidebar-group-title">
              <span>channels</span>
              <span className="muted">{rooms.length}</span>
            </div>
            {!rooms.length ? (
              <p className="muted sidebar-empty">
                {isAdmin ? 'No rooms yet. Use + room to start a channel.' : 'No rooms yet.'}
              </p>
            ) : (
              <ul className="sidebar-list">
                {rooms.map((room) => {
                  const threads = threadsByParent.get(room.id) || [];
                  const chosen = route.chat === room.id;
                  return (
                    <li key={room.id}>
                      <button
                        className={'sidebar-item' + (chosen ? ' chosen' : '')}
                        aria-current={chosen ? 'true' : undefined}
                        onClick={() => openChatSession(room)}
                      >
                        <span className="sidebar-item-name">
                          <span className="muted">#</span> {room.title}
                        </span>
                        <span className="sidebar-item-meta">
                          {room.state === 'working' && <span className="live-dot" title="working" />}
                          {room.bindings && room.bindings.length > 0 && (
                            <span className="pill mono">{room.bindings.length}gw</span>
                          )}
                        </span>
                      </button>
                      {threads.length > 0 && (
                        <ul className="sidebar-threads">
                          {threads.map((thread) => {
                            const tChosen = route.chat === thread.id;
                            return (
                              <li key={thread.id}>
                                <button
                                  className={'sidebar-item sidebar-thread' + (tChosen ? ' chosen' : '')}
                                  aria-current={tChosen ? 'true' : undefined}
                                  onClick={() => openChatSession(thread)}
                                >
                                  <span className="sidebar-item-name">↳ {thread.title}</span>
                                  {thread.state === 'working' && <span className="live-dot" title="working" />}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="sidebar-group">
            <div className="sidebar-group-title">
              <span>escalations</span>
              <span className="muted">{waitingKeys.length + escalations.length}</span>
            </div>
            {waitingKeys.length > 0 && (
              <ul className="sidebar-list">
                {waitingKeys.map((key) => (
                  <SidebarAttentionItem key={key} itemKey={key} />
                ))}
              </ul>
            )}
            {escalations.length > 0 && (
              <ul className="sidebar-list">
                {escalations.map((chat) => {
                  const chosen = route.chat === chat.id;
                  return (
                    <li key={chat.id}>
                      <button
                        className={'sidebar-item' + (chosen ? ' chosen' : '')}
                        aria-current={chosen ? 'true' : undefined}
                        onClick={() => openChatSession(chat)}
                      >
                        <span className="sidebar-item-name">{chat.title}</span>
                        {chat.state === 'working' && <span className="live-dot" title="working" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {waitingKeys.length === 0 && escalations.length === 0 && (
              <p className="muted sidebar-empty">No open escalations.</p>
            )}
          </div>

          {directChats.length > 0 && (
            <div className="sidebar-group">
              <div className="sidebar-group-title">
                <span>chats</span>
                <span className="muted">{directChats.length}</span>
              </div>
              <ul className="sidebar-list">
                {directChats.slice(0, 12).map((chat) => {
                  const chosen = route.chat === chat.id;
                  return (
                    <li key={chat.id}>
                      <button
                        className={'sidebar-item' + (chosen ? ' chosen' : '')}
                        aria-current={chosen ? 'true' : undefined}
                        onClick={() => openChatSession(chat)}
                      >
                        <span className="sidebar-item-name">{chat.title}</span>
                        {chat.state === 'working' && <span className="live-dot" title="working" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="rooms" id="rooms" aria-label="Rooms">
      <div className="tag">
        <Collapse name="rooms" label="rooms" />
        <span className="mono">/rooms</span>
        {newRoomControl}
        <button onClick={() => navigate('rooms')}>workspace ▸</button>
        <span className="push-right muted">{rooms.length}</span>
      </div>
      {!collapsed && (
        <div className="section-body rows">
          {!rooms.length ? (
            <p className="muted">
              {isAdmin ? 'No rooms yet. Choose new room to start a multi-user channel.' : 'No rooms yet.'}
            </p>
          ) : (
            <table className="rows" aria-label="Rooms">
              <thead>
                <tr>
                  <th scope="col">room</th>
                  <th scope="col" className="wide">
                    pool
                  </th>
                  <th scope="col">gateways</th>
                  <th scope="col">mode</th>
                  <th scope="col">threads</th>
                  <th scope="col">updated</th>
                </tr>
              </thead>
              <tbody>
                {rooms.map((room) => {
                  const threads = threadsByParent.get(room.id) || [];
                  return <RoomRows key={room.id} room={room} threads={threads} activeId={route.chat} now={now} />;
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}

const SidebarAttentionItem = memo(function SidebarAttentionItem({ itemKey }: { itemKey: string }) {
  const item = useAtomValue(useMemo(() => attention.entity(itemKey), [itemKey]));
  if (!item) return null;
  return (
    <li>
      <button
        className="sidebar-item sidebar-escalation"
        onClick={() => void discuss(item)}
        title={`Discuss ${item.ref || item.id}: ${item.title}`}
      >
        <span className="sidebar-item-name">
          <span className="warn">!</span> {item.ref || item.id} · {item.title}
        </span>
      </button>
    </li>
  );
});

function RoomRows({
  room,
  threads,
  activeId,
  now,
}: {
  room: ChatInfo;
  threads: ChatInfo[];
  activeId: string;
  now: number;
}) {
  return (
    <>
      <tr className={activeId === room.id ? 'chosen' : undefined}>
        <td>
          <button className="text-left" onClick={() => openChatSession(room)}>
            <b># {room.title}</b>
            {room.state === 'working' ? ' ●' : ''}
          </button>
        </td>
        <td className="wide mono muted">{room.pool || '–'}</td>
        <td className="mono muted">{room.bindings?.length ? room.bindings.map((b) => b.gateway).join(', ') : '–'}</td>
        <td className="muted">{room.reply_mode === 'mention' ? '@mention' : 'always'}</td>
        <td className="muted">{threads.length || room.thread_count || '–'}</td>
        <td className="muted">{room.updated ? ago(room.updated, now) : '–'}</td>
      </tr>
      {threads.map((thread) => (
        <tr key={thread.id} className={activeId === thread.id ? 'chosen' : undefined}>
          <td className="pl-5u">
            <button className="text-left muted" onClick={() => openChatSession(thread)}>
              ↳ {thread.title}
              {thread.state === 'working' ? ' ●' : ''}
            </button>
          </td>
          <td className="wide mono muted">thread</td>
          <td className="muted">–</td>
          <td className="muted">{thread.root_seq ? 'seq ' + thread.root_seq : '–'}</td>
          <td className="muted">–</td>
          <td className="muted">{thread.updated ? ago(thread.updated, now) : '–'}</td>
        </tr>
      ))}
    </>
  );
}
