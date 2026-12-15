// Compact labels for bare GitHub PR and Linear issue URLs (JOB-125).
import { Marked, type Token, type Tokens } from 'marked';

const githubPull = /^\/([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)\/?$/;
const linearIssue = /^\/([A-Za-z0-9][A-Za-z0-9_-]*)\/issue\/([A-Za-z][A-Za-z0-9]*-[1-9][0-9]*)(?:\/[^/]+)?\/?$/;

// Short label for a GitHub PR or Linear issue URL, or '' for anything else.
// Only the real hosts over https count, so lookalike hosts, ports and
// credentials keep the full URL as their label.
export function compactLabel(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return '';
  if (url.hostname === 'github.com') {
    const m = githubPull.exec(url.pathname);
    return m ? `PR:${m[1]}/${m[2]}#${m[3]}` : '';
  }
  if (url.hostname === 'linear.app') {
    const m = linearIssue.exec(url.pathname);
    return m ? `${m[1]}@${m[2]}` : '';
  }
  return '';
}

// Relabel autolinks (bare URLs and <url>) only. Authored [label](url) links
// keep their label, and code spans and blocks never produce link tokens.
// The href is left as written, query and fragment included.
function compactAutolink(token: Token) {
  if (token.type !== 'link') return;
  const link = token as Tokens.Link & { autolink?: boolean };
  if (!link.autolink) return;
  const label = compactLabel(link.href);
  if (!label) return;
  link.text = label;
  link.tokens = [{ type: 'text', raw: label, text: label }];
}

export const marked = new Marked({ async: false, gfm: true, breaks: true, walkTokens: compactAutolink });
