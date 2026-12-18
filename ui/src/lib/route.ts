// Desk's URL contract (JOB-150): the view and its references live in the
// query string, the home section in the hash. Desk serves one page at any
// proxy prefix, so there are no path routes. Reading location.search raw
// avoids double-decoding (so "%41" in a filter stays "%41").
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export type View = 'home' | 'rooms' | 'trace' | 'improvements' | 'system' | 'embed';
// The built-in navigation. 'embed' is a view too, but its tabs come from the
// service config (JOB-151), not from this list: ?view=embed&embed=<id>.
export const views: Exclude<View, 'embed'>[] = ['home', 'rooms', 'trace', 'improvements', 'system'];
const routable: View[] = [...views, 'embed'];
export const viewLabel: Record<Exclude<View, 'embed'>, string> = {
  home: 'home',
  rooms: 'rooms',
  trace: 'TL',
  improvements: 'learn',
  system: 'sys',
};
export type Section = '' | 'waiting' | 'inflight';

export interface Route {
  view: View;
  ref: string;
  inspect: string;
  audit: string;
  chat: string;
  embed: string;
  item: string;
  filter: string;
  tab: string;
  since: boolean;
  section: Section;
}

export function parseRoute(search: string, hash: string): Route {
  const params = new URLSearchParams(search);
  const raw = params.get('view') || '';
  const view = (routable as string[]).includes(raw) ? (raw as View) : 'home';
  const h = hash.replace(/^#/, '');
  return {
    view,
    ref: params.get('ref') || '',
    inspect: params.get('inspect') || '',
    audit: params.get('audit') || '',
    chat: params.get('chat') || '',
    embed: view === 'embed' ? params.get('embed') || '' : '',
    item: params.get('item') || '',
    filter: params.get('filter') || '',
    tab: params.get('tab') || '',
    since: params.get('since') === '1',
    section: view === 'home' && (h === 'waiting' || h === 'inflight') ? h : '',
  };
}

const listeners = new Set<() => void>();
const notifyLocation = () => {
  for (const fn of listeners) fn();
};
function subscribeLocation(fn: () => void) {
  if (listeners.size === 0) {
    window.addEventListener('popstate', notifyLocation);
    window.addEventListener('hashchange', notifyLocation);
  }
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) {
      window.removeEventListener('popstate', notifyLocation);
      window.removeEventListener('hashchange', notifyLocation);
    }
  };
}
const currentLocation = () => location.search + '\0' + location.hash;

export function useDeskRoute(): Route {
  const loc = useSyncExternalStore(subscribeLocation, currentLocation);
  const sep = loc.indexOf('\0');
  return parseRoute(loc.slice(0, sep), loc.slice(sep + 1));
}

export function currentRoute(): Route {
  return parseRoute(location.search, location.hash);
}

// Typed text (a filter) reaches the URL after a short pause, so typing does
// not write history on every key (Safari throttles replaceState). Until then
// it is pending: currentURL() folds it in, so any navigation in between
// carries it, and go() drops it because the new URL already has it.
let pending: Record<string, string> = {};
let timer: ReturnType<typeof setTimeout> | undefined;

function apply(url: URL, values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
}

// currentURL is the URL to build the next one from.
export function currentURL(): URL {
  const url = new URL(location.href);
  apply(url, pending);
  return url;
}

// Writes a URL without leaving the page and notifies subscribers.
export function go(url: URL, replace = false) {
  pending = {};
  clearTimeout(timer);
  const to = url.pathname + url.search + url.hash;
  if (to === location.pathname + location.search + location.hash) return;
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  notifyLocation();
}

// setParams merges query values into the current URL and replaces the
// history entry. The view is always written so the URL stays explicit.
export function setParams(values: Record<string, string>) {
  const url = currentURL();
  if (!url.searchParams.get('view')) url.searchParams.set('view', currentRoute().view);
  apply(url, values);
  go(url, true);
}

// queueParams is setParams after a pause, for typed text.
function queueParams(values: Record<string, string>, delay = 250) {
  pending = { ...pending, ...values };
  clearTimeout(timer);
  timer = setTimeout(flushParams, delay);
}

function flushParams() {
  if (!Object.keys(pending).length) return;
  const values = pending;
  setParams(values);
}

// useUrlText is a text field backed by a query parameter: the field shows
// what was typed at once, the URL follows after a pause, and a change that
// comes from the URL (Back, a link) replaces the text.
export function useUrlText(key: string, fromURL: string): [string, (value: string) => void] {
  const [text, setText] = useState(fromURL);
  const last = useRef(fromURL);
  useEffect(() => {
    if (fromURL !== last.current) {
      last.current = fromURL;
      setText(fromURL);
    }
  }, [fromURL]);
  useEffect(() => () => flushParams(), []);
  return [
    text,
    (value) => {
      last.current = value;
      setText(value);
      queueParams({ [key]: value });
    },
  ];
}
