// Formatted brief text. Bodies are stored as a small, strictly cleaned subset of HTML:
// paragraphs, line breaks, two heading levels, bold, italic, underline and lists.
// Nothing else survives: no attributes, styles, links, images or scripts.
import sanitizeHtml from 'sanitize-html';

const OPTIONS = {
  allowedTags: ['p', 'br', 'h2', 'h3', 'strong', 'em', 'u', 'ul', 'ol', 'li'],
  allowedAttributes: {},
  transformTags: {
    b: 'strong',
    i: 'em',
    h1: 'h2',
    h4: 'h3', h5: 'h3', h6: 'h3',
    div: 'p'
  },
  // Drop the contents of these entirely rather than keeping their text.
  nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
  disallowedTagsMode: 'discard'
};

const EMPTY_BLOCK = /<(p|h2|h3|li)>(\s|&nbsp;|<br\s*\/?>)*<\/\1>/g;

/** Cleans editor/pasted HTML down to the allowed formatting. */
export function cleanHtml(html) {
  let out = sanitizeHtml(String(html ?? ''), OPTIONS);
  // Browsers leave truly empty <p></p> around lists; blank lines typed on purpose are <p><br></p> and stay.
  out = out.replace(/<p>\s*<\/p>/g, '');
  // Remove empty paragraphs/headings at the start and end (editor leftovers); keep inner spacing.
  out = out.trim();
  let prev;
  do {
    prev = out;
    out = out.replace(new RegExp('^' + EMPTY_BLOCK.source), '').replace(new RegExp(EMPTY_BLOCK.source + '$'), '').trim();
  } while (out !== prev);
  return out;
}

const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Converts older plain-text bodies (blank line = new paragraph) to formatted HTML. */
export function textToHtml(text) {
  return String(text ?? '')
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** Plain text of a fragment of cleaned HTML. */
function textOf(fragment) {
  return decodeEntities(fragment.replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

/** True when the HTML has no visible words. */
export function isBlank(html) {
  return textOf(html) === '';
}

/** Public teaser: the first paragraph (skipping headings), as plain text. */
export function teaserText(html, max = 320) {
  const blocks = [...String(html).matchAll(/<(p|h2|h3|ul|ol)>([\s\S]*?)<\/\1>/g)]
    .map(m => ({ tag: m[1], text: textOf(m[2]) }))
    .filter(b => b.text);
  const pick = blocks.find(b => b.tag === 'p') || blocks[0];
  const t = pick ? pick.text : textOf(html);
  return t.length > max ? t.slice(0, max - 3).trimEnd() + '…' : t;
}
