// Brief editor: a formatting toolbar over an editable area.
// Allowed formatting matches the server's cleaner (richtext.js): paragraphs, line breaks,
// headings (h2/h3), bold, italic, underline, bulleted and numbered lists.

const TOOLS = [
  { cmd: 'formatBlock', value: 'h2', label: 'Heading', title: 'Heading', cls: 'tb-heading' },
  { cmd: 'formatBlock', value: 'h3', label: 'Subheading', title: 'Subheading', cls: 'tb-sub' },
  { cmd: 'formatBlock', value: 'p', label: 'Normal', title: 'Normal text' },
  'sep',
  { cmd: 'bold', label: 'B', title: 'Bold (Ctrl+B)', cls: 'tb-bold' },
  { cmd: 'italic', label: 'I', title: 'Italic (Ctrl+I)', cls: 'tb-italic' },
  { cmd: 'underline', label: 'U', title: 'Underline (Ctrl+U)', cls: 'tb-underline' },
  'sep',
  { cmd: 'insertUnorderedList', label: '• List', title: 'Bulleted list' },
  { cmd: 'insertOrderedList', label: '1. List', title: 'Numbered list' },
  'sep',
  { cmd: 'removeFormat', label: 'Clear', title: 'Clear bold, italic and underline from the selection' },
  'sep',
  { cmd: 'undo', label: 'Undo', title: 'Undo (Ctrl+Z)' },
  { cmd: 'redo', label: 'Redo', title: 'Redo (Ctrl+Y)' }
];

export function toolbarHtml() {
  return TOOLS.map(t => t === 'sep'
    ? '<span class="tb-sep" aria-hidden="true"></span>'
    : `<button type="button" class="tb-btn ${t.cls || ''}" data-cmd="${t.cmd}"${t.value ? ` data-value="${t.value}"` : ''} title="${t.title}" aria-label="${t.title}" aria-pressed="false">${t.label}</button>`
  ).join('');
}

/**
 * Wires up an editor. `root` contains `.editor-toolbar` and `.editor-area`.
 * Returns { getHTML(), isBlank(), focus() }.
 */
export function mountEditor(root, initialHtml) {
  const area = root.querySelector('.editor-area');
  const toolbar = root.querySelector('.editor-toolbar');
  area.innerHTML = initialHtml && initialHtml.trim() ? initialHtml : '<p><br></p>';

  const exec = (cmd, value = null) => {
    try { document.execCommand('styleWithCSS', false, false); } catch {}
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}
    document.execCommand(cmd, false, value);
  };

  // Keep the selection in the text when a toolbar button is pressed.
  toolbar.addEventListener('mousedown', e => { if (e.target.closest('.tb-btn')) e.preventDefault(); });
  toolbar.addEventListener('click', e => {
    const btn = e.target.closest('.tb-btn');
    if (!btn) return;
    if (!area.contains(document.getSelection()?.anchorNode)) area.focus();
    const { cmd, value } = btn.dataset;
    if (cmd === 'formatBlock') {
      // Pressing an active heading button again turns it back into normal text.
      const current = String(document.queryCommandValue('formatBlock') || '').toLowerCase();
      exec('formatBlock', current === value && value !== 'p' ? 'p' : value);
    } else {
      exec(cmd);
    }
    updateState();
  });

  // Keyboard: arrow keys move between toolbar buttons.
  toolbar.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const btns = [...toolbar.querySelectorAll('.tb-btn')];
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length].focus();
  });

  function updateState() {
    if (!area.contains(document.getSelection()?.anchorNode)) return;
    const block = String(document.queryCommandValue('formatBlock') || '').toLowerCase();
    for (const btn of toolbar.querySelectorAll('.tb-btn')) {
      const { cmd, value } = btn.dataset;
      let on = false;
      if (cmd === 'formatBlock') on = block === value || (value === 'p' && (block === '' || block === 'div'));
      else if (['bold', 'italic', 'underline', 'insertUnorderedList', 'insertOrderedList'].includes(cmd)) {
        try { on = document.queryCommandState(cmd); } catch {}
      }
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  const onSel = () => { if (!area.isConnected) document.removeEventListener('selectionchange', onSel); else updateState(); };
  document.addEventListener('selectionchange', onSel);
  area.addEventListener('keyup', updateState);

  // Never leave the area without a paragraph to type into.
  area.addEventListener('input', () => {
    if (!area.firstElementChild) {
      const text = area.textContent;
      area.innerHTML = '<p><br></p>';
      if (text) { area.firstElementChild.textContent = text; placeCaretAtEnd(area.firstElementChild); }
    }
  });

  area.addEventListener('paste', e => {
    const html = e.clipboardData?.getData('text/html');
    const text = e.clipboardData?.getData('text/plain');
    if (!html && !text) return;
    e.preventDefault();
    exec('insertHTML', html ? cleanPastedHtml(html) : textToHtml(text));
  });

  // Dropping files/images is not supported.
  area.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) e.preventDefault(); });

  return {
    getHTML: () => area.innerHTML,
    isBlank: () => area.textContent.trim() === '',
    focus: () => area.focus()
  };
}

function placeCaretAtEnd(el) {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  const s = document.getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function textToHtml(text) {
  const paras = String(text).replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  if (paras.length <= 1) return escapeHtml(paras[0] || '').replace(/\n/g, '<br>');
  return paras.map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
}

const KEEP = { P: 'p', BR: 'br', H1: 'h2', H2: 'h2', H3: 'h3', H4: 'h3', H5: 'h3', H6: 'h3', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', U: 'u', UL: 'ul', OL: 'ol', LI: 'li', DIV: 'p' };
const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'HEAD', 'TITLE', 'META', 'LINK', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']);

/** Cleans pasted HTML (Word, Google Docs, web pages) to the allowed formatting. */
export function cleanPastedHtml(html) {
  // DOMParser documents are inert: scripts don't run and images don't load.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = node => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.nodeValue.replace(/\s+/g, ' '));
    if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.tagName)) return '';
    let inner = [...node.childNodes].map(walk).join('');
    const style = (node.getAttribute('style') || '').toLowerCase();
    let tag = KEEP[node.tagName];
    // Google Docs wraps everything in <b style="font-weight:normal">: not real bold.
    if (tag === 'strong' && /font-weight\s*:\s*(normal|[1-4]00)\b/.test(style)) tag = null;
    // Inline styles that mean bold/italic/underline (common in Word and Google Docs).
    if (!tag && node.tagName === 'SPAN') {
      if (/text-decoration[^;]*underline/.test(style)) inner = `<u>${inner}</u>`;
      if (/font-style\s*:\s*italic/.test(style)) inner = `<em>${inner}</em>`;
      if (/font-weight\s*:\s*(bold|[6-9]00)\b/.test(style)) inner = `<strong>${inner}</strong>`;
    }
    if (!tag) return inner;
    if (tag === 'br') return '<br>';
    return `<${tag}>${inner}</${tag}>`;
  };
  return [...doc.body.childNodes].map(walk).join('');
}
