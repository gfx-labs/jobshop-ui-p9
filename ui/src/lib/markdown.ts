// Shared sanitized Markdown for chat, waiting items and ticket bodies.
import DOMPurify from 'dompurify';
import { marked } from './links.ts';
import { resolveHref } from './titles.ts';

export function md(text: string, inline = false): string {
  const html = String((inline ? marked.parseInline : marked.parse)(text || ''));
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'svg', 'math', 'img'],
    FORBID_ATTR: ['style'],
    ALLOWED_URI_REGEXP: /^(?:https?:|jobshop:)/i,
  });
  const doc = new DOMParser().parseFromString(clean, 'text/html');
  // Only link prose, never authored links or code examples.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Node[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (node.parentElement?.closest('a, code, pre')) continue;
    const content = node.textContent || '';
    const matches = [
      ...content.matchAll(/(?<![\w./@-])([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+)#([1-9][0-9]*)(?![\w#])/g),
    ];
    if (!matches.length) continue;
    const fragment = doc.createDocumentFragment();
    let offset = 0;
    for (const match of matches) {
      fragment.append(content.slice(offset, match.index));
      const link = doc.createElement('a');
      link.textContent = match[0];
      link.href = `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}`;
      fragment.append(link);
      offset = match.index + match[0].length;
    }
    fragment.append(content.slice(offset));
    node.parentNode?.replaceChild(fragment, node);
  }
  for (const a of doc.querySelectorAll('a')) {
    const resolved = resolveHref(a.getAttribute('href') || '');
    if (!resolved) {
      a.removeAttribute('href');
      a.removeAttribute('target');
      a.removeAttribute('rel');
      continue;
    }
    a.setAttribute('href', resolved.href);
    if (resolved.external) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    } else {
      a.removeAttribute('target');
      a.removeAttribute('rel');
    }
  }
  return doc.body.innerHTML;
}
