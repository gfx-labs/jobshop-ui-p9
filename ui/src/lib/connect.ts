import { timestampDate } from '@bufbuild/protobuf/wkt';
import { ConnectError, createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import type { SessionEvent, SessionSubscribeResult } from '../../../packages/jobshop-client/rpc.js';
import { DeskService, type SessionEvent as ProtoSessionEvent } from './gen/jobshop/desk/v1/desk_pb.js';

const csrfInterceptor: Interceptor = (next) => async (req) => {
  req.header.set('X-Jobshop-Desk', '1');
  return next(req);
};

const transport = createConnectTransport({
  baseUrl: new URL('.', document.baseURI).href.replace(/\/$/, ''),
  useBinaryFormat: true,
  interceptors: [csrfInterceptor],
});

const deskRpc = createClient(DeskService, transport);

function fromProtoEvent(ev: ProtoSessionEvent): SessionEvent {
  return {
    session: ev.session,
    seq: ev.seq ? Number(ev.seq) : undefined,
    first: ev.first ? Number(ev.first) : undefined,
    time: ev.time ? timestampDate(ev.time).toISOString() : undefined,
    type: ev.type,
    text: ev.text || undefined,
    images: ev.images.length ? ev.images.map((img) => ({ mime_type: img.mimeType, data: img.data })) : undefined,
    context: ev.context || undefined,
    messages: ev.messages.length
      ? ev.messages.map((m) => ({
          id: m.id,
          from: m.from,
          text: m.text,
          origin: m.origin?.gateway
            ? {
                gateway: m.origin.gateway,
                channel: m.origin.channel,
                message_id: m.origin.messageId || undefined,
                author: m.origin.author || undefined,
                author_id: m.origin.authorId || undefined,
              }
            : undefined,
          passive: m.passive || undefined,
        }))
      : undefined,
    raw_prompt: ev.rawPrompt || undefined,
    tool: ev.tool
      ? {
          id: ev.tool.id,
          title: ev.tool.title || undefined,
          status: ev.tool.status,
          input: ev.tool.input || undefined,
          output: ev.tool.output || undefined,
          target: ev.tool.target || undefined,
          intent: ev.tool.intent || undefined,
        }
      : undefined,
    stop_reason: ev.stopReason || undefined,
    error: ev.error || undefined,
    status: ev.status || undefined,
    resolution: ev.resolution || undefined,
    usage: ev.usage ? { used: ev.usage.used, size: ev.usage.size } : undefined,
  };
}

export function streamSessionConnect(
  id: string,
  fn: (event: SessionEvent | SessionSubscribeResult, kind: string) => void,
  opts: {
    tail?: number;
    since?: number;
    signal?: AbortSignal;
    onState?: (state: 'connected' | 'reconnecting' | 'closed' | 'error', detail?: { error?: string }) => void;
  } = {},
): () => void {
  if (opts.signal?.aborted) return () => {};
  const onState = opts.onState || (() => {});
  const ctrl = new AbortController();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    ctrl.abort();
    opts.signal?.removeEventListener('abort', close);
    onState('closed');
  };
  opts.signal?.addEventListener('abort', close, { once: true });

  void (async () => {
    let lastSeq = opts.since ?? 0;
    let backoff = 500;
    while (!ctrl.signal.aborted) {
      try {
        let connected = false;
        for await (const msg of deskRpc.streamSession(
          {
            id,
            sinceSeq: BigInt(lastSeq),
            tail: BigInt(lastSeq > 0 ? 0 : (opts.tail ?? 200)),
          },
          { signal: ctrl.signal },
        )) {
          if (ctrl.signal.aborted) return;
          if (!connected) {
            connected = true;
            backoff = 500;
            onState('connected');
          }
          if (msg.payload.case === 'event') {
            const ev = fromProtoEvent(msg.payload.value);
            if (ev.seq && ev.seq > lastSeq) lastSeq = ev.seq;
            fn(ev, 'session');
          } else if (msg.payload.case === 'end') {
            fn(
              {
                seq: Number(msg.payload.value.seq),
                closed: msg.payload.value.closed,
                resolution: msg.payload.value.resolution || undefined,
              },
              'end',
            );
            close();
            return;
          } else if (msg.payload.case === 'error') {
            onState('error', { error: msg.payload.value });
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const message = err instanceof ConnectError ? err.rawMessage || err.message : String(err);
        onState('error', { error: message });
      }
      if (ctrl.signal.aborted) return;
      onState('reconnecting');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, backoff);
        ctrl.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      backoff = Math.min(backoff * 2, 10_000);
    }
  })();
  return close;
}

export async function bindRoomConnect(params: {
  session: string;
  gateway: string;
  channel: string;
  label?: string;
  direction?: 'bidirectional' | 'inbound' | 'outbound';
  relayHumans?: boolean;
}) {
  return deskRpc.bindRoom({
    session: params.session,
    gateway: params.gateway,
    channel: params.channel,
    label: params.label || '',
    direction: params.direction || 'bidirectional',
    relayHumans: params.relayHumans,
  });
}

export async function unbindRoomConnect(params: { gateway: string; channel: string; session?: string }) {
  return deskRpc.unbindRoom({
    gateway: params.gateway,
    channel: params.channel,
    session: params.session || '',
  });
}
