import { Dialog } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { useMemo, useRef, useState } from 'react';
import { createSearcher, type SearchSpec } from '../lib/search.ts';
import type { Chat as ChatInfo } from '../state/ui.ts';

export function chatType(chat: ChatInfo) {
  if (chat.room) return 'room';
  if (chat.parent_session) return 'thread';
  if (chat.named) return 'chat';
  if (chat.key.startsWith('escalation:')) return 'escalation';
  if (chat.key.startsWith('attention:')) return 'attention';
  return 'chat';
}

export function chatDisplayTitle(chat: ChatInfo) {
  if (chat.room) return '# ' + chat.title;
  if (chat.parent_session) return '↳ ' + chat.title;
  return chat.title;
}

const byRecent = (a: ChatInfo, b: ChatInfo) =>
  (b.updated || '').localeCompare(a.updated || '') || a.title.localeCompare(b.title);

// Exact ids first, then weighted title and key matches, then a loose match
// of the title's letters in order. Only the loaded chats are searched.
const chatSearch: SearchSpec<ChatInfo> = {
  fields: [
    { name: 'title', weight: 3, get: (chat) => chat.title },
    { name: 'pool', weight: 1.5, get: (chat) => chat.pool || '' },
    { name: 'key', weight: 1, get: (chat) => chat.key },
    { name: 'type', weight: 0.5, get: chatType },
  ],
  ids: (chat) => [chat.id, chat.key],
  label: (chat) => chat.title,
};

export function NewChat({
  pools = [],
  defaultPool = '',
  onStart,
  finalFocus,
}: {
  pools?: string[];
  defaultPool?: string;
  onStart: (name: string, pool: string) => void;
  finalFocus: () => HTMLElement | boolean | null;
}) {
  const [draftName, setDraftName] = useState('');
  const [draftPool, setDraftPool] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const selectedPool = draftPool || defaultPool || pools[0] || '';
  return (
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} className="z-20">
        <Popover.Popup
          className="m-0 w-[min(340px,calc(100vw-2*var(--space-3)))] p-2u text-compact border border-column bg-paper text-inherit"
          aria-label="New chat"
          initialFocus={input}
          finalFocus={finalFocus}
        >
          <form
            className="flex flex-col gap-2u"
            onSubmit={(event) => {
              event.preventDefault();
              const chosen = draftName.trim();
              if (!chosen) return;
              setDraftName('');
              onStart(chosen, selectedPool);
            }}
          >
            <div className="flex items-center gap-2u">
              <label htmlFor="new-chat-name">name</label>
              <input
                id="new-chat-name"
                ref={input}
                className="min-w-0 flex-1 w-0 py-1u px-2u min-h-ctl"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                maxLength={120}
                placeholder="ops"
                required
              />
              {pools.length <= 1 && (
                <>
                  <button type="submit" className="min-h-ctl">
                    start
                  </button>
                  <Popover.Close type="button" className="min-h-ctl">
                    cancel
                  </Popover.Close>
                </>
              )}
            </div>
            {pools.length > 1 && (
              <div className="flex items-center gap-2u">
                <label htmlFor="new-chat-pool">pool</label>
                <select
                  id="new-chat-pool"
                  className="min-w-0 flex-1 py-1u px-2u min-h-ctl mono"
                  value={selectedPool}
                  onChange={(e) => setDraftPool(e.target.value)}
                >
                  {pools.map((pool) => (
                    <option key={pool} value={pool}>
                      {pool}
                    </option>
                  ))}
                </select>
                <button type="submit" className="min-h-ctl">
                  start
                </button>
                <Popover.Close type="button" className="min-h-ctl">
                  cancel
                </Popover.Close>
              </div>
            )}
          </form>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}

export function NewRoom({
  pools = [],
  defaultPool = '',
  onCreate,
  busy = false,
  error = '',
}: {
  pools?: string[];
  defaultPool?: string;
  onCreate: (opts: { name: string; pool: string; replyMode: 'mention' | 'always'; prompt: string }) => void;
  busy?: boolean;
  error?: string;
}) {
  const [draftName, setDraftName] = useState('');
  const [draftPool, setDraftPool] = useState('');
  const [replyMode, setReplyMode] = useState<'mention' | 'always'>('mention');
  const [prompt, setPrompt] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const selectedPool = draftPool || defaultPool || pools[0] || '';
  return (
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} className="z-20">
        <Popover.Popup
          className="m-0 w-[min(380px,calc(100vw-2*var(--space-3)))] p-3u text-compact border border-column bg-paper text-inherit"
          aria-label="New room"
          initialFocus={input}
        >
          <form
            className="flex flex-col gap-2u"
            onSubmit={(event) => {
              event.preventDefault();
              const chosen = draftName.trim();
              if (!chosen || busy) return;
              onCreate({
                name: chosen,
                pool: (pools.length > 0 ? selectedPool : draftPool).trim(),
                replyMode,
                prompt: prompt.trim(),
              });
              setDraftName('');
              setDraftPool('');
              setPrompt('');
            }}
          >
            {error && (
              <p className="error m-0" role="alert">
                {error}
              </p>
            )}
            <div className="flex items-center gap-2u">
              <label htmlFor="new-room-name" className="w-[50px] shrink-0">
                name
              </label>
              <input
                id="new-room-name"
                ref={input}
                className="min-w-0 flex-1 w-0 py-1u px-2u min-h-ctl"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                maxLength={120}
                placeholder="retail-ops"
                required
              />
            </div>
            <div className="flex items-center gap-2u">
              <label htmlFor="new-room-pool" className="w-[50px] shrink-0">
                pool
              </label>
              {pools.length > 0 ? (
                <select
                  id="new-room-pool"
                  className="min-w-0 flex-1 py-1u px-2u min-h-ctl mono"
                  value={selectedPool}
                  onChange={(e) => setDraftPool(e.target.value)}
                >
                  {pools.map((pool) => (
                    <option key={pool} value={pool}>
                      {pool}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="new-room-pool"
                  className="min-w-0 flex-1 w-0 py-1u px-2u min-h-ctl mono"
                  value={draftPool}
                  onChange={(e) => setDraftPool(e.target.value)}
                  placeholder="default chat pool"
                />
              )}
            </div>
            <div className="flex items-center gap-2u">
              <span className="w-[50px] shrink-0">mode</span>
              <button
                type="button"
                className={replyMode === 'mention' ? 'chosen min-h-ctl' : 'min-h-ctl'}
                aria-pressed={replyMode === 'mention'}
                onClick={() => setReplyMode('mention')}
              >
                @mention
              </button>
              <button
                type="button"
                className={replyMode === 'always' ? 'chosen min-h-ctl' : 'min-h-ctl'}
                aria-pressed={replyMode === 'always'}
                onClick={() => setReplyMode('always')}
              >
                always
              </button>
            </div>
            <div className="flex flex-col gap-1u">
              <label htmlFor="new-room-prompt" className="text-small muted">
                room prompt (optional)
              </label>
              <textarea
                id="new-room-prompt"
                className="w-full min-h-[56px] max-h-[160px] resize-y"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={2}
                placeholder="Instructions for this room and its threads"
              />
            </div>
            <div className="flex items-center gap-2u pt-1u">
              <button type="submit" className="min-h-ctl" disabled={busy || !draftName.trim()}>
                {busy ? 'creating…' : 'create room'}
              </button>
              <Popover.Close type="button" className="min-h-ctl">
                cancel
              </Popover.Close>
            </div>
          </form>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}

export function RoomPromptDialog({
  open,
  onOpenChange,
  roomName,
  initialPrompt,
  busy = false,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roomName: string;
  initialPrompt: string;
  busy?: boolean;
  onSave: (prompt: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(initialPrompt);
  const [synced, setSynced] = useState(false);
  if (open && !synced) {
    setDraft(initialPrompt);
    setSynced(true);
  } else if (!open && synced) {
    setSynced(false);
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#0004] z-30" />
        <Dialog.Popup
          className="fixed z-31 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-3u w-[min(520px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] p-4u bg-paper text-inherit border border-column"
          aria-label="Room prompt"
        >
          <strong className="text-compact">room prompt: # {roomName}</strong>
          <label htmlFor="edit-room-prompt" className="text-small muted">
            injected alongside the pool prompt for this room and its threads (leave blank to clear)
          </label>
          <textarea
            id="edit-room-prompt"
            className="w-full min-h-[120px] max-h-[50dvh] resize-y"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={5}
            placeholder="Room-specific instructions"
          />
          <div className="flex gap-4u">
            <button
              disabled={busy}
              onClick={async () => {
                if (await onSave(draft.trim())) onOpenChange(false);
              }}
            >
              {busy ? 'saving…' : 'save prompt'}
            </button>
            <Dialog.Close>cancel</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function RoomGatewaysDialog({
  open,
  onOpenChange,
  roomName,
  bindings = [],
  canEdit = false,
  busy = false,
  error = '',
  onBind,
  onUnbind,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roomName: string;
  bindings?: ChatInfo['bindings'];
  canEdit?: boolean;
  busy?: boolean;
  error?: string;
  onBind: (opts: {
    gateway: string;
    channel: string;
    label: string;
    direction: 'bidirectional' | 'inbound' | 'outbound';
    relayHumans: boolean;
  }) => Promise<boolean>;
  onUnbind: (gateway: string, channel: string) => Promise<void>;
}) {
  const [gateway, setGateway] = useState('');
  const [channel, setChannel] = useState('');
  const [label, setLabel] = useState('');
  const [direction, setDirection] = useState<'bidirectional' | 'inbound' | 'outbound'>('bidirectional');
  const [relayHumans, setRelayHumans] = useState(true);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#0004] z-30" />
        <Dialog.Popup
          className="fixed z-31 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-3u w-[min(540px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] overflow-y-auto p-4u bg-paper text-inherit border border-column"
          aria-label="Room gateways"
        >
          <strong className="text-compact">gateways: # {roomName}</strong>
          <p className="text-small muted m-0">
            connect this room to multiple external gateway channels (discord, slack, teams, matrix)
          </p>
          <div className="flex flex-col gap-2u">
            {bindings.length === 0 ? (
              <p className="text-small muted m-0">no gateways bound yet</p>
            ) : (
              bindings.map((b) => (
                <div
                  key={`${b.gateway}:${b.channel}`}
                  className="flex items-center justify-between gap-2u border border-column p-2u text-compact"
                >
                  <div className="min-w-0">
                    <div className="mono">
                      {b.gateway}:{b.channel}
                      {b.label ? <span className="muted"> ({b.label})</span> : null}
                    </div>
                    <div className="text-small muted">
                      {b.direction || 'bidirectional'} ·{' '}
                      {b.relay_humans !== false ? 'relay humans' : 'agent + notes only'}
                      {b.source === 'config' ? ' · config' : ''}
                    </div>
                  </div>
                  {canEdit && (
                    <button type="button" disabled={busy} onClick={() => void onUnbind(b.gateway, b.channel)}>
                      remove
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
          {canEdit ? (
            <form
              className="flex flex-col gap-2u border-t border-column pt-3u"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!gateway.trim() || !channel.trim() || busy) return;
                const ok = await onBind({
                  gateway: gateway.trim(),
                  channel: channel.trim(),
                  label: label.trim(),
                  direction,
                  relayHumans,
                });
                if (ok) {
                  setGateway('');
                  setChannel('');
                  setLabel('');
                  setDirection('bidirectional');
                  setRelayHumans(true);
                }
              }}
            >
              <div className="flex gap-2u">
                <input
                  aria-label="Gateway"
                  className="min-w-0 flex-1 py-1u px-2u min-h-ctl"
                  value={gateway}
                  onChange={(e) => setGateway(e.target.value)}
                  placeholder="gateway (discord, slack)"
                />
                <input
                  aria-label="Channel ID"
                  className="min-w-0 flex-1 py-1u px-2u min-h-ctl mono"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  placeholder="channel id"
                />
              </div>
              <div className="flex gap-2u">
                <input
                  aria-label="Channel label"
                  className="min-w-0 flex-1 py-1u px-2u min-h-ctl"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="label (optional, e.g. #ops)"
                />
                <select
                  aria-label="Binding direction"
                  className="py-1u px-2u min-h-ctl"
                  value={direction}
                  onChange={(e) => setDirection(e.target.value as 'bidirectional' | 'inbound' | 'outbound')}
                >
                  <option value="bidirectional">bidirectional</option>
                  <option value="inbound">inbound only</option>
                  <option value="outbound">outbound only</option>
                </select>
              </div>
              <label className="flex items-center gap-2u text-small muted">
                <input type="checkbox" checked={relayHumans} onChange={(e) => setRelayHumans(e.target.checked)} />
                relay human messages across gateways
              </label>
              {error && (
                <p className="error m-0" role="alert">
                  {error}
                </p>
              )}
              <div className="flex gap-4u pt-1u">
                <button type="submit" disabled={busy || !gateway.trim() || !channel.trim()}>
                  {busy ? 'binding…' : 'add binding'}
                </button>
                <Dialog.Close type="button">close</Dialog.Close>
              </div>
            </form>
          ) : (
            <div className="flex gap-4u border-t border-column pt-3u">
              <span className="text-small muted">admin role required to edit bindings</span>
              <Dialog.Close type="button" className="ml-auto">
                close
              </Dialog.Close>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function StartThread({
  open,
  onOpenChange,
  preview,
  busy = false,
  onStart,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview: string;
  busy?: boolean;
  onStart: (opts: { title: string; text: string }) => Promise<boolean>;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#0004] z-30" />
        <Dialog.Popup
          className="fixed z-31 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-3u w-[min(520px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] p-4u bg-paper text-inherit border border-column"
          aria-label="Start thread"
        >
          <strong className="text-compact">start thread</strong>
          {preview && <p className="m-0 p-2u border border-rule bg-hi text-small muted wrap-anywhere">{preview}</p>}
          <div className="flex items-center gap-2u">
            <label htmlFor="thread-title" className="text-small">
              title
            </label>
            <input
              id="thread-title"
              className="min-w-0 flex-1 py-1u px-2u min-h-ctl"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              placeholder="optional thread name"
            />
          </div>
          <label htmlFor="thread-text" className="text-small">
            first message
          </label>
          <textarea
            id="thread-text"
            className="w-full min-h-[100px] max-h-[45dvh] resize-y"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            placeholder="message for this thread"
          />
          <div className="flex gap-4u">
            <button
              disabled={!text.trim() || busy}
              onClick={async () => {
                if (await onStart({ title: title.trim(), text: text.trim() })) {
                  setTitle('');
                  setText('');
                }
              }}
            >
              {busy ? 'starting…' : 'start thread'}
            </button>
            <Dialog.Close>cancel</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ChatPicker({
  open,
  onOpenChange,
  disabled,
  label,
  active,
  creating,
  chats,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  label: string;
  active: ChatInfo | null;
  creating: boolean;
  chats: ChatInfo[];
  onSelect: (chat: ChatInfo) => void;
}) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'rooms' | 'recent' | 'archived'>('rooms');
  const body = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const roomCount = useMemo(() => chats.filter((chat) => chat.state !== 'archived' && chat.room).length, [chats]);
  const archivedCount = useMemo(() => chats.filter((chat) => chat.state === 'archived').length, [chats]);
  const pool = useMemo(() => {
    const all = active && !chats.some((chat) => chat.id === active.id) ? [...chats, active] : chats;
    if (tab === 'archived') return all.filter((chat) => chat.state === 'archived');
    if (tab === 'rooms') return all.filter((chat) => chat.state !== 'archived' && (chat.room || chat.parent_session));
    return all.filter((chat) => chat.state !== 'archived');
  }, [chats, active, tab]);
  const searcher = useMemo(() => createSearcher(pool, chatSearch), [pool]);
  const shown = useMemo(
    () => (search.trim() ? searcher.search(search) : pool.toSorted(byRecent)),
    [pool, searcher, search],
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setSearch('');
          setTab(
            active?.state === 'archived'
              ? 'archived'
              : active?.room || active?.parent_session || (!active && roomCount > 0)
                ? 'rooms'
                : 'recent',
          );
        }
        onOpenChange(next);
      }}
    >
      <Popover.Trigger
        className="flex-1 px-0 min-w-0 truncate text-left max-[599px]:min-h-[40px]"
        aria-label="Choose chat"
        disabled={disabled}
        title={label}
      >
        {label} ▾
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} className="z-20">
          <Popover.Popup
            className="flex flex-col w-[min(380px,calc(100vw-16px))] max-h-[var(--available-height,70dvh)] m-0 p-0 text-inherit bg-paper border border-column overflow-hidden"
            aria-label="Choose chat"
            initialFocus={searchInput}
          >
            <div className="p-rail">
              <input
                ref={searchInput}
                type="search"
                className="w-full"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search chats"
                placeholder="search rooms & chats"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && shown[0]) {
                    event.preventDefault();
                    onSelect(shown[0]);
                  }
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    body.current?.querySelector<HTMLButtonElement>('tbody button')?.focus();
                  }
                }}
              />
            </div>
            <div className="flex items-center gap-[5px] px-3u pb-[5px] border-b border-rule">
              <button
                className={tab === 'rooms' ? 'chosen' : undefined}
                aria-pressed={tab === 'rooms'}
                onClick={() => setTab('rooms')}
              >
                rooms ({roomCount})
              </button>
              <button
                className={tab === 'recent' ? 'chosen' : undefined}
                aria-pressed={tab === 'recent'}
                onClick={() => setTab('recent')}
              >
                recent
              </button>
              <button
                className={tab === 'archived' ? 'chosen' : undefined}
                aria-pressed={tab === 'archived'}
                onClick={() => setTab('archived')}
              >
                archived ({archivedCount})
              </button>
              <span className="ml-auto text-small text-muted">newest first</span>
            </div>
            <div className="chat-archive overflow-auto min-h-0 shrink border-b border-column" ref={body}>
              <table
                className="rows table-fixed"
                aria-label={tab === 'archived' ? 'Archived chats' : tab === 'rooms' ? 'Rooms' : 'Recent chats'}
              >
                <thead>
                  <tr>
                    <th scope="col" className="py-[5px] px-page border-b border-rule wrap-anywhere">
                      chat
                    </th>
                    <th scope="col" className="w-[92px] py-[5px] px-page border-b border-rule wrap-anywhere">
                      type
                    </th>
                    <th scope="col" className="w-[90px] py-[5px] px-page border-b border-rule wrap-anywhere">
                      updated
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((chat) => {
                    const chosen = !creating && active?.id === chat.id;
                    return (
                      <tr key={chat.id} className={chosen ? 'chosen' : undefined}>
                        <td className="p-0 border-b border-rule wrap-anywhere">
                          <button
                            className="block w-full py-[5px] px-page wrap-anywhere max-[599px]:min-h-[40px]"
                            aria-pressed={chosen}
                            onClick={() => onSelect(chat)}
                          >
                            {chatDisplayTitle(chat)}
                            {chat.state === 'working' ? ' ●' : ''}
                          </button>
                        </td>
                        <td className="py-[5px] px-page border-b border-rule wrap-anywhere text-muted">
                          {chatType(chat)}
                          {chat.pool ? ' · ' + chat.pool : ''}
                          {chat.room && chat.reply_mode === 'mention' ? ' · @' : ''}
                        </td>
                        <td className="py-[5px] px-page border-b border-rule wrap-anywhere">
                          {chat.updated ? (
                            <time dateTime={chat.updated}>{new Date(chat.updated).toLocaleDateString()}</time>
                          ) : (
                            '–'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!shown.length && (
                <p className="px-page text-muted">
                  {search
                    ? 'No matching chats.'
                    : tab === 'archived'
                      ? 'No archived chats.'
                      : tab === 'rooms'
                        ? 'No rooms yet. Choose room.'
                        : 'No chats yet. Choose New.'}
                </p>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function PasteDocument({
  open,
  onOpenChange,
  disabled,
  onAttach,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  onAttach: (content: string) => Promise<boolean>;
}) {
  const [content, setContent] = useState('');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#0004] z-30" />
        <Dialog.Popup
          className="fixed z-31 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-3u w-[min(560px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] p-4u bg-paper text-inherit border border-column"
          aria-label="Paste document"
        >
          <label htmlFor="document-text">paste text to attach as a document</label>
          <textarea
            id="document-text"
            className="w-full min-h-[160px] max-h-[60dvh] resize-y"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={10}
          />
          <div className="flex gap-4u">
            <button
              disabled={!content || disabled}
              onClick={async () => {
                if (await onAttach(content)) setContent('');
              }}
            >
              attach document
            </button>
            <Dialog.Close>cancel</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
