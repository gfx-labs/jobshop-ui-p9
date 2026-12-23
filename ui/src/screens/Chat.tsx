import { Popover } from '@base-ui/react/popover';
import { useAtomValue } from 'jotai';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { Event, SessionInfo, SessionSendResult } from '../../../packages/jobshop-client/rpc.js';
import { client } from '../lib/api.ts';
import { bindRoomConnect, unbindRoomConnect } from '../lib/connect.ts';
import { isLargePaste, payload, previewOf, revoke, validate, type Attachment } from '../lib/attachments.ts';
import { sessionActivity, turnPhase, type PendingMessage } from '../lib/session.ts';
import { useSessionFrames } from '../lib/useSessionFrames.ts';
import { useDeskRoute } from '../lib/route.ts';
import { navigate, openTrace, setChatParam, setFilter } from '../state/actions.ts';
import { chatBridge } from '../state/chatBridge.ts';
import { chatPoolAtom, chatPoolsAtom, onDeskCommand } from '../state/live.ts';
import { store } from '../state/store.ts';
import { chatListAtom, collapsedAtom, focusedAtom, isAdminAtom, type Chat as ChatInfo } from '../state/ui.ts';
import {
  chatDisplayTitle,
  ChatPicker,
  chatType,
  NewChat,
  NewRoom,
  PasteDocument,
  RoomGatewaysDialog,
  RoomPromptDialog,
  StartThread,
} from './ChatDialogs.tsx';
import { Transcript, type ThreadAnchor } from './Transcript.tsx';

function managedChat(info: SessionInfo, previousKey: string): ChatInfo {
  const fields = info.ticket?.fields as
    | {
        key?: string;
        suspended?: boolean;
        named?: boolean;
        room?: boolean;
        reply_mode?: string;
        prompt?: string;
        parent_session?: string;
        root_seq?: number;
        root_message?: string;
      }
    | undefined;
  return {
    id: info.id,
    key: fields?.key || previousKey,
    pool: info.ticket?.pool,
    named: fields?.named,
    room: fields?.room,
    reply_mode: fields?.reply_mode,
    prompt: fields?.prompt,
    parent_session: fields?.parent_session,
    root_seq: fields?.root_seq,
    root_message: fields?.root_message,
    title: info.display_name || info.ticket?.title || info.id,
    updated: info.ticket?.updated_at || '',
    alive: info.alive,
    state:
      info.ticket?.status === 'closed' ? 'archived' : info.busy ? 'working' : fields?.suspended ? 'suspended' : 'idle',
  };
}

export function Chat({ onHide }: { onHide: () => void }) {
  const list = useAtomValue(chatListAtom);
  const defaultPool = useAtomValue(chatPoolAtom);
  const chatPools = useAtomValue(chatPoolsAtom);
  const isAdmin = useAtomValue(isAdminAtom);
  const route = useDeskRoute();
  // The chat the reader opened. The open chat is derived from the live list,
  // so its state and title follow the controller with no sync effect. `opened`
  // is kept for a chat the list does not have yet (one just created), and
  // `wanted` is the chat the URL named on load, used until the reader picks one.
  const [opened, setOpened] = useState<ChatInfo | null>(null);
  const [wanted, setWanted] = useState(route.chat);
  const active =
    (opened && (list.find((entry) => entry.id === opened.id) ?? opened)) ||
    (wanted ? (list.find((entry) => entry.id === wanted) ?? null) : null);
  const { frames, connection, prepend } = useSessionFrames(active?.id ?? null);

  const [commands, setCommands] = useState<Event[]>([]);
  const [refs, setRefs] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [adding, setAdding] = useState(0);
  const [name, setName] = useState('');
  const [draftPool, setDraftPool] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [gatewaysOpen, setGatewaysOpen] = useState(false);
  const [gatewayError, setGatewayError] = useState('');
  const [roomError, setRoomError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [forkAnchor, setForkAnchor] = useState<ThreadAnchor | null>(null);
  const [noReply, setNoReply] = useState(false);
  const [forceReply, setForceReply] = useState(false);
  const [transcript, setTranscript] = useState<HTMLDivElement | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previousDraft = useRef<{ text: string; refs: string[]; attachments: Attachment[] } | null>(null);
  // The attachments, mirrored for async code that outlives a render (a file
  // read in progress). Written only where the list changes.
  const attachmentsNow = useRef<Attachment[]>([]);
  const generation = useRef(0);
  const attachmentEpoch = useRef(0);
  const pasteNumber = useRef(0);
  const submittedNew = useRef(false);

  const activity = sessionActivity(frames, active?.state);
  // The host's busy flag covers a reload whose loaded frames show no turn.
  const phase = turnPhase(frames, active?.state === 'working');
  const childThreads = useMemo(
    () => (active ? list.filter((entry) => entry.parent_session === active.id && entry.state !== 'archived') : []),
    [list, active],
  );
  const parentRoom = useMemo(
    () => (active?.parent_session ? (list.find((entry) => entry.id === active.parent_session) ?? null) : null),
    [list, active],
  );
  const { openRooms, threadsByRoom, recentChats } = useMemo(() => {
    const rooms: ChatInfo[] = [];
    const byRoom = new Map<string, ChatInfo[]>();
    const other: ChatInfo[] = [];
    for (const entry of list) {
      if (entry.state === 'archived') continue;
      if (entry.room) rooms.push(entry);
      else if (entry.parent_session) {
        const group = byRoom.get(entry.parent_session) || [];
        group.push(entry);
        byRoom.set(entry.parent_session, group);
      } else {
        other.push(entry);
      }
    }
    const byRecent = (a: ChatInfo, b: ChatInfo) =>
      (b.updated || '').localeCompare(a.updated || '') || a.title.localeCompare(b.title);
    rooms.sort(byRecent);
    other.sort(byRecent);
    for (const group of byRoom.values()) group.sort(byRecent);
    return { openRooms: rooms, threadsByRoom: byRoom, recentChats: other };
  }, [list]);
  const activeRoomId = active?.room ? active.id : active?.parent_session || '';
  const activeRoomThreads = activeRoomId ? threadsByRoom.get(activeRoomId) || [] : [];
  const focusComposer = () => requestAnimationFrame(() => composer.current?.focus());

  function putAttachments(next: Attachment[]) {
    attachmentsNow.current = next;
    setAttachments(next);
  }

  function select(chat: ChatInfo | null) {
    attachmentEpoch.current++;
    generation.current++;
    revoke(attachmentsNow.current);
    revoke(previousDraft.current?.attachments || []);
    previousDraft.current = null;
    setWanted('');
    setOpened(chat);
    setPending([]);
    setCommands([]);
    setRefs([]);
    putAttachments([]);
    setCreating(false);
    setText('');
    setError('');
    setNoReply(false);
    setForceReply(false);
    setForkAnchor(null);
    setPickerOpen(false);
    setChatParam(chat?.id || '');
  }

  function start(draft = '', contextRefs: string[] = [], chatName = '', chatPool = '') {
    attachmentEpoch.current++;
    if (!creating) previousDraft.current = { text, refs: [...refs], attachments: [...attachments] };
    else revoke(attachments);
    putAttachments([]);
    setRefs([...new Set(contextRefs)]);
    setText(draft);
    setName(chatName);
    setDraftPool(chatPool);
    setCreating(true);
    setError('');
    focusComposer();
  }
  function attach(values: string[]) {
    if (!active || (!active.key.startsWith('desk:') && !active.room && !active.parent_session)) {
      setError('Open a named chat, room or thread before attaching context.');
      return;
    }
    setRefs((all) => [...new Set([...all, ...values])]);
  }

  // Other screens reach the panel through the bridge, and the controller's
  // commands drive Desk. Effect events always run the newest handlers, so the
  // registrations are made once.
  const bridgeOpen = useEffectEvent((chat: ChatInfo) => select(chat));
  const bridgeStart = useEffectEvent((draft: string, contextRefs: string[], chatName: string) =>
    start(draft, contextRefs, chatName),
  );
  const bridgeAttach = useEffectEvent((values: string[]) => attach(values));
  const command = useEffectEvent((ev: Event) => {
    if (ev.session !== active?.id) return;
    setCommands((all) => [...all, ev]);
    const args = ev.args || {};
    if (ev.op === 'navigate') {
      if (args.ref) openTrace(args.ref);
      else navigate(args.view as 'home');
    }
    if (ev.op === 'filter') setFilter([args.repo, args.step, args.waiting_on].filter(Boolean).join(' '));
    if (ev.op === 'select' && args.refs) store.set(focusedAtom, args.refs.split(/[ ,]+/)[0]);
    if (ev.op === 'expand' || ev.op === 'collapse') {
      store.set(collapsedAtom, (all) => ({ ...all, [args.window.replace(/^\//, '')]: ev.op === 'collapse' }));
    }
    if (ev.op === 'attach') bridgeAttach((args.refs || '').split(/[ ,]+/).filter(Boolean));
  });
  const release = useEffectEvent(() => {
    attachmentEpoch.current++;
    generation.current++;
    revoke(attachmentsNow.current);
    revoke(previousDraft.current?.attachments || []);
  });
  useEffect(() => {
    chatBridge.open = (chat) => bridgeOpen(chat);
    chatBridge.start = (draft, contextRefs, chatName) => bridgeStart(draft, contextRefs, chatName);
    chatBridge.attach = (values) => bridgeAttach(values);
    const unsubscribe = onDeskCommand((ev) => command(ev));
    return () => {
      unsubscribe();
      delete chatBridge.open;
      delete chatBridge.start;
      delete chatBridge.attach;
      // Release object URLs when the panel goes away.
      release();
    };
  }, []);

  function dismissDraft() {
    if (sending) return;
    attachmentEpoch.current++;
    revoke(attachments);
    const back = previousDraft.current;
    setCreating(false);
    setName('');
    setDraftPool('');
    putAttachments(back?.attachments || []);
    setText(back?.text || '');
    setRefs(back?.refs || []);
    previousDraft.current = null;
    setError('');
    focusComposer();
  }

  async function addFiles(files: File[]) {
    if (sending) return false;
    const epoch = attachmentEpoch.current;
    setAdding((n) => n + 1);
    try {
      await validate(attachmentsNow.current, files);
      if (epoch !== attachmentEpoch.current) return false;
      // Another add may have landed while the files were read.
      await validate(attachmentsNow.current, files);
      putAttachments([...attachmentsNow.current, ...files.map(previewOf)]);
      setError('');
      return true;
    } catch (e) {
      if (epoch === attachmentEpoch.current) setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setAdding((n) => n - 1);
    }
  }
  function removeAttachment(item: Attachment) {
    revoke([item]);
    putAttachments(attachmentsNow.current.filter((file) => file !== item));
  }
  function paste(e: ClipboardEvent) {
    if (sending) return;
    const clipboard = e.clipboardData;
    if (!clipboard) return;
    const files = Array.from(clipboard.files);
    if (files.length) {
      e.preventDefault();
      void addFiles(files);
      return;
    }
    const pasted = clipboard.getData('text/plain');
    if (isLargePaste(pasted)) {
      e.preventDefault();
      void addFiles([new File([pasted], `pasted-text-${++pasteNumber.current}.txt`, { type: 'text/plain' })]);
    }
  }

  async function manage(action: string) {
    if (!active || sending) return;
    if (
      action === 'resolve' &&
      !window.confirm(
        'Resolve escalation ' +
          active.key.slice('escalation:'.length) +
          ' and close this chat? This closes the linked ticket. It does not resume runs or unquarantine pools.',
      )
    )
      return;
    const newName = action === 'rename' || action === 'convert' ? window.prompt('Chat name', active.title) : '';
    if ((action === 'rename' || action === 'convert') && !newName) return;
    const selected = generation.current;
    setSending(true);
    setError('');
    try {
      const result = await client.post<SessionInfo>('api/chat/manage', { action, id: active.id, name: newName });
      if (generation.current === selected) {
        select(action === 'archive' || action === 'resolve' ? null : managedChat(result, active.key));
      }
    } catch (e) {
      if (generation.current === selected) setError(String(e));
    } finally {
      setSending(false);
    }
  }

  async function createRoom(opts: { name: string; pool: string; replyMode: 'mention' | 'always'; prompt: string }) {
    if (sending) return;
    const selected = generation.current;
    setSending(true);
    setRoomError('');
    try {
      const result = await client.post<SessionInfo>('api/chat/manage', {
        action: 'room',
        name: opts.name,
        pool: opts.pool || undefined,
        reply_mode: opts.replyMode,
        prompt: opts.prompt || undefined,
      });
      if (generation.current === selected) {
        setRoomOpen(false);
        select(managedChat(result, ''));
      }
    } catch (e) {
      if (generation.current === selected) setRoomError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  async function saveRoomPrompt(prompt: string): Promise<boolean> {
    if (!active?.room || sending) return false;
    const selected = generation.current;
    setSending(true);
    setError('');
    try {
      const result = await client.post<SessionInfo>('api/chat/manage', {
        action: 'prompt',
        id: active.id,
        prompt,
      });
      if (generation.current === selected) {
        setOpened(managedChat(result, active.key));
      }
      return true;
    } catch (e) {
      if (generation.current === selected) setError(String(e));
      return false;
    } finally {
      setSending(false);
    }
  }

  async function toggleReplyMode() {
    if (!active?.room || sending) return;
    const next = active.reply_mode === 'mention' ? 'always' : 'mention';
    const selected = generation.current;
    setSending(true);
    setError('');
    try {
      const result = await client.post<SessionInfo>('api/chat/manage', {
        action: 'mode',
        id: active.id,
        reply_mode: next,
      });
      if (generation.current === selected) {
        setOpened(managedChat(result, active.key));
      }
    } catch (e) {
      if (generation.current === selected) setError(String(e));
    } finally {
      setSending(false);
    }
  }

  async function startThread(opts: { title: string; text: string }): Promise<boolean> {
    if (!active || !forkAnchor || sending) return false;
    const selected = generation.current;
    setSending(true);
    setError('');
    try {
      const result = await client.post<SessionInfo>('api/chat/manage', {
        action: 'thread',
        parent_session: active.id,
        root_seq: forkAnchor.rootSeq,
        root_message: forkAnchor.rootMessage,
        name: opts.title || undefined,
        text: opts.text,
      });
      if (generation.current === selected) {
        setForkAnchor(null);
        select(managedChat(result, ''));
      }
      return true;
    } catch (e) {
      if (generation.current === selected) setError(String(e));
      return false;
    } finally {
      setSending(false);
    }
  }

  async function send() {
    if ((!text.trim() && !attachments.length) || sending || adding) return;
    if (creating && !name.trim()) {
      setError('Give this chat a name.');
      return;
    }
    setSending(true);
    setError('');
    const message = text;
    const sent = generation.current;
    const draft: PendingMessage | null =
      active && !creating
        ? {
            id: crypto.randomUUID(),
            text: message,
            attachments: attachments.map((item) => item.file.name),
            state: 'sending',
          }
        : null;
    if (draft) setPending((all) => [...all, draft]);
    try {
      const files = await payload(attachments);
      if (creating || !active) {
        const result = await client.post<SessionInfo>('api/chat/manage', {
          action: 'new',
          name,
          pool: draftPool || undefined,
          text: message,
          refs,
          attachments: files,
        });
        if (generation.current !== sent) return;
        setText('');
        setRefs([]);
        select(managedChat(result, ''));
      } else {
        const accepted = await client.post<SessionSendResult>('api/chat/send', {
          session: active.id,
          key: active.key,
          text: message,
          no_reply: active.room && active.reply_mode !== 'mention' ? noReply : undefined,
          reply: active.room && active.reply_mode === 'mention' ? forceReply : undefined,
          refs,
          attachments: files,
        });
        if (generation.current !== sent) return;
        setNoReply(false);
        setForceReply(false);
        setPending((all) =>
          all.map((item) =>
            item.id === draft?.id ? { ...item, id: accepted.message.id, state: 'queued' as const } : item,
          ),
        );
      }
      if (generation.current === sent) {
        setText('');
        setRefs([]);
        revoke(attachments);
        putAttachments([]);
      }
    } catch (e) {
      if (generation.current === sent) {
        setPending((all) => all.filter((item) => item.id !== draft?.id));
        setError(String(e));
      }
    } finally {
      setSending(false);
      composer.current?.focus();
    }
  }

  async function bindGateway(opts: {
    gateway: string;
    channel: string;
    label: string;
    direction: 'bidirectional' | 'inbound' | 'outbound';
    relayHumans: boolean;
  }): Promise<boolean> {
    if (!active) return false;
    setSending(true);
    setGatewayError('');
    try {
      await bindRoomConnect({
        session: active.id,
        gateway: opts.gateway,
        channel: opts.channel,
        label: opts.label,
        direction: opts.direction,
        relayHumans: opts.relayHumans,
      });
      return true;
    } catch (cause) {
      setGatewayError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setSending(false);
    }
  }

  async function unbindGateway(gateway: string, channel: string) {
    if (!active) return;
    setSending(true);
    setGatewayError('');
    try {
      await unbindRoomConnect({ gateway, channel, session: active.id });
    } catch (cause) {
      setGatewayError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    if (!active) return;
    try {
      await client.post('api/chat/cancel', { session: active.id });
    } catch (e) {
      setError(String(e));
    }
  }

  function composerKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void stop();
    }
  }

  const disabledAttach = sending || (!active && !creating) || (active?.state === 'archived' && !creating);
  const label = creating
    ? 'new chat: ' + name + (draftPool ? ' (' + draftPool + ')' : '')
    : active
      ? chatDisplayTitle(active)
      : 'choose chat';

  return (
    <>
      <div className="tag chat-tag">
        <span className="muted">to:</span>
        <ChatPicker
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          disabled={sending}
          label={label}
          active={active}
          creating={creating}
          chats={list}
          onSelect={select}
        />
        <Popover.Root open={newOpen} onOpenChange={setNewOpen}>
          <Popover.Trigger disabled={sending}>new</Popover.Trigger>
          <NewChat
            pools={chatPools}
            defaultPool={defaultPool}
            onStart={(chatName, chatPool) => {
              submittedNew.current = true;
              setNewOpen(false);
              start('', [], chatName, chatPool);
            }}
            finalFocus={() => {
              const submitted = submittedNew.current;
              submittedNew.current = false;
              return submitted ? composer.current : true;
            }}
          />
        </Popover.Root>
        {isAdmin && (
          <Popover.Root
            open={roomOpen}
            onOpenChange={(next) => {
              setRoomOpen(next);
              if (next) setRoomError('');
            }}
          >
            <Popover.Trigger disabled={sending}>room</Popover.Trigger>
            <NewRoom
              pools={chatPools}
              defaultPool={defaultPool}
              onCreate={(opts) => void createRoom(opts)}
              busy={sending}
              error={roomError}
            />
          </Popover.Root>
        )}
        <button className="push-right" onClick={onHide}>
          hide
        </button>
      </div>
      {route.view !== 'rooms' && openRooms.length > 0 && (
        <nav className="room-strip" aria-label="Room channels">
          {openRooms.map((room) => {
            const chosen = !creating && activeRoomId === room.id;
            const gw = room.bindings?.length || 0;
            return (
              <button
                key={room.id}
                className={'room-pill mono' + (chosen ? ' chosen' : '')}
                aria-current={chosen ? 'true' : undefined}
                onClick={() => select(room)}
                title={
                  room.bindings?.length
                    ? `${room.title} · gateways: ${room.bindings.map((b) => b.gateway).join(', ')}`
                    : room.title
                }
              >
                <span className="muted">#</span> {room.title}
                {room.state === 'working' && <span className="live-dot" aria-hidden="true" />}
                {gw > 0 && <span className="pill">{gw}gw</span>}
              </button>
            );
          })}
          {!creating &&
            activeRoomThreads.map((thread) => (
              <button
                key={thread.id}
                className={'room-pill room-pill-thread' + (active?.id === thread.id ? ' chosen' : '')}
                onClick={() => select(thread)}
                title={`Thread in # ${parentRoom?.title || active?.title || 'room'}`}
              >
                ↳ {thread.title}
                {thread.state === 'working' && <span className="live-dot" aria-hidden="true" />}
              </button>
            ))}
        </nav>
      )}
      {active && !creating && (
        <div className="chat-subbar" role="toolbar" aria-label="Chat actions">
          <div className="chat-subbar-left">
            {parentRoom && (
              <button className="meta-chip" onClick={() => select(parentRoom)} title="Back to parent room">
                ← # {parentRoom.title}
              </button>
            )}
            {active.pool && (
              <span className="meta-chip mono muted" title="Agent pool">
                @{active.pool}
              </span>
            )}
            {active.room &&
              (isAdmin ? (
                <button
                  className="meta-chip muted"
                  disabled={sending || active.state === 'archived'}
                  onClick={() => void toggleReplyMode()}
                  title="Reply mode: click to switch between @mention and always"
                >
                  {active.reply_mode === 'mention' ? '@mention' : 'always'}
                </button>
              ) : (
                <span className="meta-chip muted" title="Room reply mode (admin only)">
                  {active.reply_mode === 'mention' ? '@mention' : 'always'}
                </span>
              ))}
            {active.room && (active.bindings?.length || 0) > 0 && (
              <button
                className="meta-chip mono muted"
                disabled={sending}
                onClick={() => {
                  setGatewayError('');
                  setGatewaysOpen(true);
                }}
                title="Connected external gateways"
              >
                {active.bindings!.length} gw
              </button>
            )}
          </div>
          <div className="chat-subbar-right">
            {activity === 'working' && <span className="live-dot" aria-hidden="true" />}
            <output className={'chat-state' + (activity === 'working' ? ' working' : '')}>
              {active.state === 'archived' ? 'archived' : connection === 'reconnecting' ? 'reconnecting' : activity}
            </output>
            {activity === 'working' && (
              <button
                className="icon-btn"
                onClick={() => void stop()}
                title="Stop current turn (Esc)"
                aria-label="Stop turn"
              >
                ■
              </button>
            )}
            {chatType(active) === 'escalation' && (
              <button
                className="meta-chip resolve-btn"
                title="Resolve the escalation and close its chat"
                disabled={sending || active.state === 'archived'}
                onClick={() => void manage('resolve')}
              >
                resolve
              </button>
            )}
            {active.room && (
              <Popover.Root open={settingsOpen} onOpenChange={setSettingsOpen}>
                <Popover.Trigger
                  className="icon-btn"
                  disabled={sending}
                  title="Room settings"
                  aria-label="Room settings"
                >
                  ⚙
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={8} className="z-20">
                    <Popover.Popup className="menu-popover">
                      {isAdmin && (
                        <>
                          <button
                            className="menu-item"
                            disabled={sending || active.state === 'archived'}
                            onClick={() => {
                              setSettingsOpen(false);
                              void toggleReplyMode();
                            }}
                          >
                            <span>reply mode</span>
                            <span className="mono muted">
                              {active.reply_mode === 'mention' ? '@mention' : 'always'}
                            </span>
                          </button>
                          <button
                            className="menu-item"
                            disabled={sending || active.state === 'archived'}
                            onClick={() => {
                              setSettingsOpen(false);
                              setPromptOpen(true);
                            }}
                          >
                            <span>room prompt</span>
                            <span className="muted">{active.prompt ? 'set' : 'none'}</span>
                          </button>
                        </>
                      )}
                      <button
                        className="menu-item"
                        disabled={sending}
                        onClick={() => {
                          setSettingsOpen(false);
                          setGatewayError('');
                          setGatewaysOpen(true);
                        }}
                      >
                        <span>gateways</span>
                        <span className="mono muted">{active.bindings?.length || 0}</span>
                      </button>
                    </Popover.Popup>
                  </Popover.Positioner>
                </Popover.Portal>
              </Popover.Root>
            )}
            <Popover.Root open={moreOpen} onOpenChange={setMoreOpen}>
              <Popover.Trigger
                className="icon-btn"
                disabled={sending}
                title="More chat actions"
                aria-label="More chat actions"
              >
                ⋯
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={8} className="z-20">
                  <Popover.Popup className="menu-popover">
                    <button
                      className="menu-item"
                      onClick={() => {
                        setMoreOpen(false);
                        const ref = window.prompt('Attach ticket, PR or session reference');
                        if (ref) attach([ref]);
                      }}
                    >
                      <span>attach reference…</span>
                    </button>
                    <button
                      className="menu-item"
                      onClick={() => {
                        setMoreOpen(false);
                        window.open(
                          client.url('api/session/' + encodeURIComponent(active.id) + '/journal'),
                          '_blank',
                          'noopener',
                        );
                      }}
                    >
                      <span>open journal ↗</span>
                    </button>
                    <button
                      className="menu-item"
                      onClick={() => {
                        setMoreOpen(false);
                        void stop();
                      }}
                    >
                      <span>stop turn</span>
                    </button>
                    {chatType(active) === 'escalation' && (
                      <button
                        className="menu-item"
                        disabled={sending || active.state === 'archived'}
                        onClick={() => {
                          setMoreOpen(false);
                          void manage('convert');
                        }}
                      >
                        <span>convert to chat…</span>
                      </button>
                    )}
                    {(!active.room || isAdmin) && (
                      <>
                        <div className="menu-sep" />
                        <button
                          className="menu-item"
                          disabled={sending}
                          onClick={() => {
                            setMoreOpen(false);
                            void manage('rename');
                          }}
                        >
                          <span>rename…</span>
                        </button>
                        <button
                          className="menu-item warn"
                          disabled={sending || active.state === 'archived'}
                          onClick={() => {
                            setMoreOpen(false);
                            void manage('archive');
                          }}
                        >
                          <span>
                            {chatType(active) === 'chat' || chatType(active) === 'room' || chatType(active) === 'thread'
                              ? 'archive'
                              : 'close'}
                          </span>
                        </button>
                      </>
                    )}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
      )}
      <div className="transcript" ref={setTranscript} aria-live="polite" aria-label="Chat transcript">
        {creating ? (
          <section className="border border-column p-page bg-hi" aria-label="New chat draft">
            <div className="flex items-baseline gap-3u">
              <strong className="flex-1 wrap-anywhere">new chat: {name}</strong>
              <button className="shrink-0" disabled={sending} onClick={dismissDraft} aria-label="Dismiss new chat">
                dismiss ×
              </button>
            </div>
            <p className="mb-0">Your first message will create this chat. Nothing has been sent yet.</p>
          </section>
        ) : (
          <>
            {active?.state === 'archived' && (
              <p>
                This chat is archived.
                {(!active.room || isAdmin) && (
                  <>
                    {' '}
                    <button onClick={() => void manage('restore')}>restore</button> to continue the same conversation.
                  </>
                )}
              </p>
            )}
            {!active && (
              <div className="chat-empty">
                <div className="chat-empty-header">
                  <strong className="mono">rooms</strong>
                  <span className="muted text-small">{openRooms.length}</span>
                  {isAdmin && (
                    <button
                      className="ml-auto text-small meta-chip"
                      disabled={sending}
                      onClick={() => setRoomOpen(true)}
                    >
                      + new room
                    </button>
                  )}
                </div>
                {openRooms.length > 0 ? (
                  <ul className="chat-empty-list">
                    {openRooms.map((room) => {
                      const threads = threadsByRoom.get(room.id) || [];
                      return (
                        <li key={room.id} className="chat-empty-card">
                          <div className="flex flex-wrap items-center gap-2u">
                            <button className="chat-empty-title" onClick={() => select(room)}>
                              <span className="muted">#</span> {room.title}
                              {room.state === 'working' && <span className="live-dot" aria-hidden="true" />}
                            </button>
                            {room.pool && <span className="mono text-small muted">@{room.pool}</span>}
                            {room.bindings && room.bindings.length > 0 && (
                              <span className="pill mono">{room.bindings.map((b) => b.gateway).join(', ')}</span>
                            )}
                            <span className="ml-auto text-small muted">
                              {room.reply_mode === 'mention' ? '@mention' : 'always'}
                            </span>
                          </div>
                          {threads.length > 0 && (
                            <ul className="list-none m-0 pt-2u pl-4u flex flex-col gap-1u">
                              {threads.map((thread) => (
                                <li key={thread.id}>
                                  <button className="p-0 text-left text-small muted" onClick={() => select(thread)}>
                                    ↳ {thread.title}
                                    {thread.state === 'working' ? ' ●' : ''}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted m-0">
                    {isAdmin
                      ? 'No rooms yet. Create a room to start a persistent multi-user channel.'
                      : 'No rooms yet.'}
                  </p>
                )}
                {recentChats.length > 0 && (
                  <>
                    <div className="chat-empty-header pt-3u border-t border-rule">
                      <strong className="mono muted">recent chats</strong>
                      <span className="muted text-small">{recentChats.length}</span>
                    </div>
                    <ul className="chat-empty-list">
                      {recentChats.slice(0, 8).map((chat) => (
                        <li key={chat.id} className="chat-empty-row">
                          <button className="p-0 text-left truncate" onClick={() => select(chat)}>
                            {chat.title}
                            {chat.state === 'working' ? ' ●' : ''}
                          </button>
                          <span className="ml-auto text-small muted shrink-0">{chatType(chat)}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {active && (
              <Transcript
                key={active.id}
                frames={frames}
                viewport={transcript}
                pending={pending}
                agent={active.pool || 'agent'}
                phase={phase}
                threads={childThreads}
                onOlder={prepend}
                onOpenThread={select}
                onForkThread={active.state !== 'archived' ? setForkAnchor : undefined}
              />
            )}
            {commands.map((entry, i) => (
              <p className="tool mono" key={i}>
                desk ▸ {entry.op}{' '}
                {Object.entries(entry.args || {})
                  .map(([k, v]) => k + '=' + v)
                  .join(' ')}
              </p>
            ))}
          </>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="composer-inner">
          <input
            type="file"
            hidden
            multiple
            ref={fileInput}
            aria-label="Attach files"
            accept="image/png,image/jpeg,image/gif,text/*,.txt,.md,.json,.yaml,.yml,.log,.csv,.xml"
            onChange={() => {
              const files = Array.from(fileInput.current?.files || []);
              if (fileInput.current) fileInput.current.value = '';
              void addFiles(files);
            }}
          />
          <div className="composer-bar">
            <button
              type="button"
              title="Attach images or text files"
              disabled={disabledAttach}
              onClick={() => fileInput.current?.click()}
            >
              attach
            </button>
            <button
              type="button"
              title="Paste text as a document"
              disabled={disabledAttach}
              onClick={() => setPasteOpen(true)}
            >
              paste
            </button>
            {active?.room && active.reply_mode === 'mention' && (
              <button
                type="button"
                className={'composer-toggle' + (forceReply ? ' chosen' : '')}
                aria-pressed={forceReply}
                disabled={disabledAttach}
                title="Wake the agent without typing @agent"
                onClick={() => setForceReply((v) => !v)}
              >
                {forceReply ? 'asking agent' : 'ask agent'}
              </button>
            )}
            {active?.room && active.reply_mode !== 'mention' && (
              <button
                type="button"
                className={'composer-toggle' + (noReply ? ' chosen' : '')}
                aria-pressed={noReply}
                disabled={disabledAttach}
                title="Post a human-only note without waking the agent"
                onClick={() => setNoReply((v) => !v)}
              >
                {noReply ? 'note only' : 'note'}
              </button>
            )}
          </div>
          {attachments.length > 0 && (
            <ul
              className="flex flex-wrap gap-[6px] max-h-[180px] overflow-auto py-2u px-0 m-0 list-none"
              aria-label="Message attachments"
            >
              {attachments.map((item, i) => (
                <li
                  key={item.preview || item.file.name + i}
                  className="flex items-center gap-[6px] max-w-full py-2u px-[6px] border border-column"
                >
                  {item.preview && (
                    <img className="w-[48px] h-[48px] object-contain" src={item.preview} alt={item.file.name} />
                  )}
                  <span className="wrap-anywhere min-w-0 text-small">
                    {item.file.name}
                    <small className="block text-muted text-[11px]">
                      {Math.max(1, Math.ceil(item.file.size / 1024))} KiB · {item.preview ? 'image' : 'read on demand'}
                    </small>
                  </span>
                  <button
                    type="button"
                    disabled={sending}
                    aria-label={'Remove attachment ' + item.file.name}
                    onClick={() => removeAttachment(item)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {adding > 0 && <output>Preparing attachments…</output>}
          {refs.length > 0 && (
            <div className="context">
              Attached work:{' '}
              {refs.map((ref) => (
                <button
                  key={ref}
                  title="Remove attached reference"
                  aria-label={'Remove attached reference ' + ref}
                  onClick={() => setRefs((all) => all.filter((r) => r !== ref))}
                >
                  {ref} ×
                </button>
              ))}
            </div>
          )}
          <div className="compose-line">
            <textarea
              id="chat-message"
              aria-label={creating ? 'First message to new chat: ' + name : 'to ' + (active?.title || 'new chat')}
              ref={composer}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={composerKey}
              onPaste={paste}
              placeholder={
                creating
                  ? 'message'
                  : active?.room && active.reply_mode === 'mention'
                    ? forceReply
                      ? 'message room (wakes agent)'
                      : 'message room (mention @agent or choose ask agent)'
                    : active?.room && noReply
                      ? 'note to room (agent will not reply)'
                      : active
                        ? 'message'
                        : 'choose new or room to start'
              }
              disabled={sending || (!active && !creating) || (active?.state === 'archived' && !creating)}
              rows={2}
            />
            <button
              className="send"
              type="submit"
              disabled={sending || adding > 0 || (!text.trim() && !attachments.length)}
            >
              {sending ? '…' : creating ? 'create' : 'send'}
            </button>
          </div>
        </div>
      </form>
      <PasteDocument
        open={pasteOpen}
        onOpenChange={setPasteOpen}
        disabled={sending || adding > 0}
        onAttach={async (content) => {
          const ok = await addFiles([
            new File([content], `pasted-text-${++pasteNumber.current}.txt`, { type: 'text/plain' }),
          ]);
          if (ok) {
            setPasteOpen(false);
            composer.current?.focus();
          }
          return ok;
        }}
      />
      <StartThread
        open={!!forkAnchor}
        onOpenChange={(open) => {
          if (!open) setForkAnchor(null);
        }}
        preview={forkAnchor?.preview || ''}
        busy={sending}
        onStart={startThread}
      />
      {active?.room && (
        <>
          <RoomPromptDialog
            open={promptOpen}
            onOpenChange={setPromptOpen}
            roomName={active.title}
            initialPrompt={active.prompt || ''}
            busy={sending}
            onSave={saveRoomPrompt}
          />
          <RoomGatewaysDialog
            open={gatewaysOpen}
            onOpenChange={setGatewaysOpen}
            roomName={active.title}
            bindings={active.bindings}
            canEdit={isAdmin}
            busy={sending}
            error={gatewayError}
            onBind={bindGateway}
            onUnbind={unbindGateway}
          />
        </>
      )}
    </>
  );
}
