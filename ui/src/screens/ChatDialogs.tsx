import { Dialog } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { useMemo, useRef, useState } from 'react';
import { createSearcher, type SearchSpec } from '../lib/search.ts';
import type { Chat as ChatInfo } from '../state/ui.ts';

export function chatType(chat: ChatInfo) {
  if (chat.named) return 'chat';
  if (chat.key.startsWith('escalation:')) return 'escalation';
  if (chat.key.startsWith('attention:')) return 'attention';
  return 'chat';
}

const byRecent = (a: ChatInfo, b: ChatInfo) =>
  (b.updated || '').localeCompare(a.updated || '') || a.title.localeCompare(b.title);

// Exact ids first, then weighted title and key matches, then a loose match
// of the title's letters in order. Only the loaded chats are searched.
const chatSearch: SearchSpec<ChatInfo> = {
  fields: [
    { name: 'title', weight: 3, get: (chat) => chat.title },
    { name: 'key', weight: 1, get: (chat) => chat.key },
    { name: 'type', weight: 0.5, get: chatType },
  ],
  ids: (chat) => [chat.id, chat.key],
  label: (chat) => chat.title,
};

export function NewChat({
  onStart,
  finalFocus,
}: {
  onStart: (name: string) => void;
  finalFocus: () => HTMLElement | boolean | null;
}) {
  const [draftName, setDraftName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return (
    <Popover.Portal>
      <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} className="z-20">
        <Popover.Popup
          className="m-0 w-[min(320px,calc(100vw-2*var(--space-3)))] p-2u text-compact border border-column bg-paper text-inherit"
          aria-label="New chat"
          initialFocus={input}
          finalFocus={finalFocus}
        >
          <form
            className="flex items-center gap-2u"
            onSubmit={(event) => {
              event.preventDefault();
              const chosen = draftName.trim();
              if (!chosen) return;
              setDraftName('');
              onStart(chosen);
            }}
          >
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
            <button type="submit" className="min-h-ctl">
              start
            </button>
            <Popover.Close type="button" className="min-h-ctl">
              cancel
            </Popover.Close>
          </form>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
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
  const [archived, setArchived] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const archivedCount = useMemo(() => chats.filter((chat) => chat.state === 'archived').length, [chats]);
  const pool = useMemo(() => {
    const all = active && !chats.some((chat) => chat.id === active.id) ? [...chats, active] : chats;
    return all.filter((chat) => (chat.state === 'archived') === archived);
  }, [chats, active, archived]);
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
          setArchived(active?.state === 'archived');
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
                placeholder="search chats"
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
                className={!archived ? 'chosen' : undefined}
                aria-pressed={!archived}
                onClick={() => setArchived(false)}
              >
                recent
              </button>
              <button
                className={archived ? 'chosen' : undefined}
                aria-pressed={archived}
                onClick={() => setArchived(true)}
              >
                archived ({archivedCount})
              </button>
              <span className="ml-auto text-small text-muted">newest first</span>
            </div>
            <div className="chat-archive overflow-auto min-h-0 shrink border-b border-column" ref={body}>
              <table className="rows table-fixed" aria-label={archived ? 'Archived chats' : 'Recent chats'}>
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
                            {chat.title}
                            {chat.state === 'working' ? ' ●' : ''}
                          </button>
                        </td>
                        <td className="py-[5px] px-page border-b border-rule wrap-anywhere text-muted">
                          {chatType(chat)}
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
                  {search ? 'No matching chats.' : archived ? 'No archived chats.' : 'No chats yet. Choose New.'}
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
