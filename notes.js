/* Taskpad notes: a small rich-text editor in a popup.
   - Bold / italic / underline, bullet lists, tables.
   - Anything pasted is rebuilt from a short allow-list of tags, so tables from
     Google Sheets, Excel, Jira or Confluence come in clean, and nothing
     unsafe (scripts, styles, images, odd attributes) is ever kept.
   - Copying out writes clean HTML plus tab-separated text, so tables paste
     back into Sheets / Jira without picking up stray formatting. */
(() => {
  'use strict';

  const el = (t) => document.createElement(t);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'HEAD', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IMG', 'PICTURE', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'MATH', 'COLGROUP', 'COL']);
  const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'FIGURE', 'FIGCAPTION', 'BLOCKQUOTE', 'ADDRESS', 'PRE', 'DETAILS', 'SUMMARY', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'FORM', 'FIELDSET', 'CENTER', 'DL', 'DT', 'DD', 'HR', 'CAPTION']);
  const WS = /[ \t\r\n\f ]+/g;
  const MAX_SPAN = 50;

  /* ───────── Sanitizer ─────────
     Walks any DOM node (or an HTML string) and returns a new <div> that only
     contains: p, br, b, i, u, a[href], ul, ol, li, table, tbody, tr, td, th. */
  function sanitize(src) {
    if (typeof src === 'string') src = new DOMParser().parseFromString(src, 'text/html').body;
    const root = el('div');
    const ctx = { open: null, table: null, body: null, row: null, head: false, nest: 0, pre: 0, auto: false };

    const style = (n, prop) => {
      const s = n.getAttribute && n.getAttribute('style');
      if (!s) return '';
      const m = s.match(new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)', 'i'));
      return m ? m[1].trim().toLowerCase() : '';
    };

    function flagsFor(n, tag, f) {
      let { b, i, u } = f;
      if (tag === 'B' || tag === 'STRONG' || /^H[1-6]$/.test(tag)) b = true;
      if (tag === 'I' || tag === 'EM' || tag === 'CITE' || tag === 'DFN') i = true;
      if (tag === 'U' || tag === 'INS') u = true;
      const fw = style(n, 'font-weight');
      if (fw && fw !== 'inherit' && fw !== 'initial') b = fw === 'bold' || fw === 'bolder' || parseInt(fw, 10) >= 600;
      const fs = style(n, 'font-style');
      if (fs && fs !== 'inherit' && fs !== 'initial') i = fs === 'italic' || fs === 'oblique';
      const td = (style(n, 'text-decoration') + ' ' + style(n, 'text-decoration-line')).trim();
      if (td && td !== 'inherit' && td !== 'initial') u = td.includes('underline');
      return { b, i, u };
    }

    // The element inline content should be appended to.
    function inlineTarget(c, flat, create) {
      if (flat) {
        if (c._brk) {
          if (c.lastChild && !/^(BR|UL|OL|TABLE)$/.test(c.lastChild.nodeName)) c.append(el('br'));
          c._brk = false;
        }
        return c;
      }
      if (!ctx.open && create) ctx.open = root.appendChild(el('p'));
      return ctx.open;
    }
    function wrap(text, f) {
      let node = document.createTextNode(text);
      if (f.u) { const w = el('u'); w.append(node); node = w; }
      if (f.i) { const w = el('i'); w.append(node); node = w; }
      if (f.b) { const w = el('b'); w.append(node); node = w; }
      return node;
    }
    function addBr(c, flat) {
      const t = flat ? c : (ctx.open || (ctx.open = root.appendChild(el('p'))));
      if (flat) c._brk = false;
      t.append(el('br'));
    }
    function addText(c, flat, raw, f) {
      if (ctx.pre) {
        raw.split(/\r?\n/).forEach((line, k) => {
          if (k) addBr(c, flat);
          if (line) inlineTarget(c, flat, true).append(wrap(line.replace(/ /g, ' '), f));
        });
        return;
      }
      let text = raw.replace(WS, ' ');
      if (!text) return;
      if (!text.trim() && ((flat && (c._brk || !c.lastChild)) || (!flat && !ctx.open))) return;
      const t = inlineTarget(c, flat, true);
      const prev = t.textContent;
      if (!prev || /\s$/.test(prev) || (t.lastChild && t.lastChild.nodeName === 'BR')) text = text.replace(/^ /, '');
      if (text) t.append(wrap(text, f));
    }

    function kids(n, c, flat, f) { for (const k of Array.from(n.childNodes)) walk(k, c, flat, f); }

    function createTable(c, flat, auto) {
      if (!flat) ctx.open = null;
      const t = el('table'), b = el('tbody');
      t.append(b); (flat ? c : root).append(t);
      ctx.table = t; ctx.body = b; ctx.row = null; ctx.auto = !!auto;
    }
    function ensureRow(c, flat) {
      if (!ctx.table) createTable(c, flat, true);
      if (!ctx.row) { ctx.row = el('tr'); ctx.body.append(ctx.row); }
      return ctx.row;
    }
    const span = (n, name) => { const v = parseInt(n.getAttribute(name), 10); return v > 1 ? Math.min(v, MAX_SPAN) : 0; };

    function walk(n, c, flat, f) {
      if (n.nodeType === 3) { addText(c, flat, n.nodeValue, f); return; }
      if (n.nodeType === 11) { kids(n, c, flat, f); return; }
      if (n.nodeType !== 1) return;
      const tag = n.nodeName.toUpperCase();
      if (SKIP.has(tag) || n.hasAttribute('hidden') || /display\s*:\s*none/i.test(n.getAttribute('style') || '')) return;
      const nf = flagsFor(n, tag, f);

      if (tag === 'BR') { addBr(c, flat); return; }

      if (tag === 'A') {
        const href = (n.getAttribute('href') || '').trim();
        if (!/^(https?:|mailto:)/i.test(href)) { kids(n, c, flat, nf); return; }
        const t = inlineTarget(c, flat, true);
        const a = el('a'); a.setAttribute('href', href); t.append(a);
        kids(n, a, true, nf);
        if (!a.textContent.trim()) a.replaceWith(...a.childNodes);
        return;
      }

      if (tag === 'UL' || tag === 'OL') {
        const list = el(tag.toLowerCase());
        if (!flat) { ctx.open = null; root.append(list); } else c.append(list);
        for (const k of Array.from(n.childNodes)) {
          if (k.nodeType === 1) {
            const kt = k.nodeName.toUpperCase();
            if (SKIP.has(kt)) continue;
            const li = el('li'); list.append(li);
            if (kt === 'LI') kids(k, li, true, flagsFor(k, kt, nf)); else walk(k, li, true, nf);
          } else if (k.nodeType === 3 && k.nodeValue.trim()) {
            const li = el('li'); list.append(li); addText(li, true, k.nodeValue, nf);
          }
        }
        if (!flat) ctx.open = null; else c._brk = true;
        return;
      }

      if (tag === 'TABLE') {
        if (ctx.table && !ctx.auto) { ctx.nest++; if (flat) c._brk = true; else ctx.open = null; kids(n, c, flat, nf); ctx.nest--; if (flat) c._brk = true; else ctx.open = null; return; }
        createTable(c, flat, false);
        kids(n, c, flat, nf);
        ctx.table = null; ctx.body = null; ctx.row = null; ctx.auto = false;
        if (flat) c._brk = true;
        return;
      }
      if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') {
        if (tag === 'THEAD' && !ctx.nest) { ctx.head = true; kids(n, c, flat, nf); ctx.head = false; } else kids(n, c, flat, nf);
        return;
      }
      if (tag === 'TR') {
        if (ctx.nest) { if (flat) c._brk = true; else ctx.open = null; kids(n, c, flat, nf); return; }
        if (!ctx.table) createTable(c, flat, true);
        ctx.row = el('tr'); ctx.body.append(ctx.row);
        kids(n, c, flat, nf);
        ctx.row = null;
        return;
      }
      if (tag === 'TD' || tag === 'TH') {
        if (ctx.nest) { kids(n, c, flat, nf); addText(c, flat, ' ', nf); return; }
        const row = ensureRow(c, flat);
        const cell = el(ctx.head ? 'th' : tag.toLowerCase());
        const cs = span(n, 'colspan'), rs = span(n, 'rowspan');
        if (cs) cell.setAttribute('colspan', cs);
        if (rs) cell.setAttribute('rowspan', rs);
        row.append(cell);
        kids(n, cell, true, nf);
        return;
      }

      if (BLOCK.has(tag)) {
        const pre = tag === 'PRE';
        if (pre) ctx.pre++;
        if (!flat) ctx.open = null; else c._brk = true;
        kids(n, c, flat, nf);
        if (!flat) ctx.open = null; else c._brk = true;
        if (pre) ctx.pre--;
        return;
      }
      kids(n, c, flat, nf); // span, font, code, unknown tags: keep the text
    }

    kids(src, root, false, { b: false, i: false, u: false });
    tidy(root);
    return root;
  }

  function mergeFormatting(n) {
    let k = n.firstChild;
    while (k) {
      if (k.nodeType === 1 && /^(B|I|U)$/.test(k.nodeName)) {
        while (k.nextSibling && k.nextSibling.nodeName === k.nodeName) {
          const s = k.nextSibling;
          while (s.firstChild) k.append(s.firstChild);
          s.remove();
        }
      }
      if (k.nodeType === 1) mergeFormatting(k);
      k = k.nextSibling;
    }
    n.normalize();
  }
  function trimBlock(n, keepSoleBr) {
    while (n.lastChild) {
      const l = n.lastChild;
      if (l.nodeName === 'BR' && (!keepSoleBr || n.childNodes.length > 1)) l.remove();
      else if (l.nodeType === 3 && !l.nodeValue.trim()) l.remove();
      else break;
    }
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    let last = null; while (w.nextNode()) last = w.currentNode;
    if (last) last.nodeValue = last.nodeValue.replace(/\s+$/, '');
  }
  function tidy(root) {
    mergeFormatting(root);
    root.querySelectorAll('td,th,li').forEach((n) => trimBlock(n, false));
    root.querySelectorAll('p').forEach((p) => {
      trimBlock(p, true);
      if (!p.textContent.trim() && !p.querySelector('br')) p.remove();
    });
    root.querySelectorAll('li').forEach((li) => { if (!li.textContent.trim() && !li.querySelector('table,ul,ol')) li.remove(); });
    root.querySelectorAll('ul,ol').forEach((l) => { if (!l.children.length) l.remove(); });
    root.querySelectorAll('tr').forEach((r) => { if (!r.children.length) r.remove(); });
    root.querySelectorAll('table').forEach((t) => { if (!t.querySelector('td,th')) t.remove(); });
  }

  function hasContent(html) {
    if (!html) return false;
    const t = el('template'); t.innerHTML = html;
    return t.content.textContent.trim().length > 0 || !!t.content.querySelector('table');
  }

  /* ───────── Plain text → blocks ───────── */
  function parseTSV(s) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) {
        if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === '\t') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function textToRoot(text) {
    const root = el('div');
    text = text.replace(/\r\n?/g, '\n');
    if (text.includes('\t')) {
      const rows = parseTSV(text.replace(/\n+$/, ''));
      const t = el('table'), b = el('tbody'); t.append(b);
      for (const r of rows) {
        const tr = el('tr');
        for (const v of r) {
          const td = el('td');
          v.split('\n').forEach((line, k) => { if (k) td.append(el('br')); td.append(document.createTextNode(line)); });
          tr.append(td);
        }
        b.append(tr);
      }
      root.append(t);
      return root;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const p = el('p'); p.textContent = line.replace(/ /g, ' ').replace(/\s+$/, ''); root.append(p);
    }
    return root;
  }

  /* ───────── Clean blocks → text (for the clipboard) ───────── */
  function inlineText(n, skipLists) {
    let s = '';
    for (const k of n.childNodes) {
      if (k.nodeType === 3) s += k.nodeValue;
      else if (k.nodeName === 'BR') s += '\n';
      else if (k.nodeType === 1 && !(skipLists && /^(UL|OL)$/.test(k.nodeName))) s += inlineText(k, skipLists);
    }
    return s;
  }
  function listText(list, depth) {
    const out = []; let n = 0;
    for (const li of list.children) {
      n++;
      const marker = list.nodeName === 'OL' ? `${n}. ` : '• ';
      out.push('  '.repeat(depth) + marker + inlineText(li, true).trim().replace(/\n/g, ' '));
      for (const sub of li.children) if (/^(UL|OL)$/.test(sub.nodeName)) out.push(listText(sub, depth + 1));
    }
    return out.join('\n');
  }
  function tableText(table) {
    return Array.from(table.rows).map((tr) => {
      const cells = [];
      for (const c of tr.cells) {
        let v = inlineText(c).trim();
        if (/[\t\n"]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
        cells.push(v);
        for (let k = 1; k < (parseInt(c.getAttribute('colspan'), 10) || 1); k++) cells.push('');
      }
      return cells.join('\t');
    }).join('\n');
  }
  function toPlain(root) {
    const out = [];
    for (const n of root.childNodes) {
      if (n.nodeName === 'TABLE') out.push(tableText(n));
      else if (/^(UL|OL)$/.test(n.nodeName)) out.push(listText(n, 0));
      else out.push(inlineText(n).trim());
    }
    return out.join('\n');
  }

  /* ───────── The popup ───────── */
  let built = false, dlg, backdrop, editor, titleEl, tools, app;
  let state = null, timer = 0;
  const q = (s) => dlg.querySelector(s);

  const ICON_LIST = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none"/></svg>';
  const ICON_TABLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M3.5 15h17M9.5 4.5v15M15 4.5v15"/></svg>';
  const ICON_X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

  function build() {
    if (built) return;
    built = true;
    app = document.querySelector('.app');
    backdrop = el('div'); backdrop.className = 'note-backdrop'; backdrop.hidden = true;
    backdrop.innerHTML = `
      <div class="note-dialog" role="dialog" aria-modal="true" aria-labelledby="noteTitle">
        <header class="note-head">
          <h2 id="noteTitle"></h2>
          <button type="button" class="note-close" aria-label="Close notes" title="Close (Esc)">${ICON_X}</button>
        </header>
        <div class="note-toolbar" role="toolbar" aria-label="Formatting">
          <button type="button" data-cmd="bold" aria-pressed="false" aria-label="Bold" title="Bold (Ctrl+B)"><b>B</b></button>
          <button type="button" data-cmd="italic" aria-pressed="false" aria-label="Italic" title="Italic (Ctrl+I)"><i>I</i></button>
          <button type="button" data-cmd="underline" aria-pressed="false" aria-label="Underline" title="Underline (Ctrl+U)"><u>U</u></button>
          <span class="note-sep" aria-hidden="true"></span>
          <button type="button" data-cmd="insertUnorderedList" aria-pressed="false" aria-label="Bullet list" title="Bullet list">${ICON_LIST}</button>
          <button type="button" data-act="table" aria-label="Insert table" title="Insert table">${ICON_TABLE}</button>
          <button type="button" class="txt" data-act="unlink" aria-label="Remove link" title="Remove link" hidden>Unlink</button>
          <span class="note-tbl-tools" hidden>
            <span class="note-sep" aria-hidden="true"></span>
            <button type="button" class="txt" data-tbl="addRow">+ Row</button>
            <button type="button" class="txt" data-tbl="addCol">+ Col</button>
            <button type="button" class="txt" data-tbl="delRow">− Row</button>
            <button type="button" class="txt" data-tbl="delCol">− Col</button>
            <button type="button" class="txt danger" data-tbl="delTable">Delete table</button>
          </span>
        </div>
        <div class="note-editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Notes" spellcheck="true"
             data-ph="Write notes here. You can paste tables from Sheets or Jira."></div>
        <footer class="note-foot">Saved automatically</footer>
      </div>`;
    document.body.append(backdrop);
    dlg = backdrop.querySelector('.note-dialog');
    editor = q('.note-editor'); titleEl = q('#noteTitle'); tools = q('.note-tbl-tools');
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* ok */ }

    q('.note-close').addEventListener('click', close);
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
    dlg.addEventListener('keydown', onDialogKey);

    // keep the text selection while using the toolbar
    q('.note-toolbar').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    q('.note-toolbar').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      editor.focus();
      if (b.dataset.cmd) document.execCommand(b.dataset.cmd, false, null);
      else if (b.dataset.act === 'table') insertTable();
      else if (b.dataset.act === 'unlink') removeLink();
      else if (b.dataset.tbl) tableOp(b.dataset.tbl);
      queueSave(); syncToolbar();
    });

    editor.addEventListener('input', () => { fixEditor(); queueSave(); syncToolbar(); });
    editor.addEventListener('paste', (e) => { e.preventDefault(); insertFromClipboard(e.clipboardData); });
    editor.addEventListener('drop', (e) => {
      if (!e.dataTransfer) return;
      e.preventDefault();
      const r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      insertFromClipboard(e.dataTransfer);
    });
    editor.addEventListener('copy', (e) => onCopy(e, false));
    editor.addEventListener('cut', (e) => onCopy(e, true));
    editor.addEventListener('keydown', onEditorKey);
    editor.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a');
      if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); window.open(a.getAttribute('href'), '_blank', 'noopener,noreferrer'); }
    });
    editor.addEventListener('mouseover', (e) => { const a = e.target.closest && e.target.closest('a'); if (a) a.title = 'Ctrl+click to open'; });
    document.addEventListener('selectionchange', () => { if (state) syncToolbar(); });
  }

  /* editor housekeeping */
  function fixEditor() {
    if (!editor.firstChild || !editor.textContent && !editor.querySelector('table,ul,ol,br') && !editor.querySelector('p')) {
      editor.innerHTML = '<p><br></p>';
    }
    const last = editor.lastElementChild;
    if (last && /^(TABLE|UL|OL)$/.test(last.nodeName)) { const p = el('p'); p.innerHTML = '<br>'; editor.append(p); }
    editor.dataset.empty = String(!editor.textContent.trim() && !editor.querySelector('table'));
  }
  function forEditor(root) {
    root.querySelectorAll('td,th').forEach((c) => { if (!c.firstChild) c.append(el('br')); });
    if (!root.firstChild) root.innerHTML = '<p><br></p>';
    const last = root.lastElementChild;
    if (last && /^(TABLE|UL|OL)$/.test(last.nodeName)) { const p = el('p'); p.innerHTML = '<br>'; root.append(p); }
    return root;
  }
  function curCell() {
    const s = getSelection(); if (!s.rangeCount) return null;
    let n = s.anchorNode; if (n && n.nodeType === 3) n = n.parentNode;
    const c = n && n.closest && n.closest('td,th');
    return c && editor.contains(c) ? c : null;
  }
  function setCaret(node, selectAll) {
    const r = document.createRange();
    r.selectNodeContents(node);
    if (!selectAll) r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function syncToolbar() {
    if (!built) return;
    const s = getSelection();
    const inside = s.rangeCount && editor.contains(s.anchorNode);
    dlg.querySelectorAll('[data-cmd]').forEach((b) => {
      let on = false;
      try { on = !!inside && document.queryCommandState(b.dataset.cmd); } catch (e) { /* ok */ }
      b.setAttribute('aria-pressed', String(on));
    });
    tools.hidden = !(inside && curCell());
    const ul = q('[data-act="unlink"]');
    ul.hidden = !(inside && curLink());
  }
  function curLink() {
    const s = getSelection(); if (!s.rangeCount) return null;
    let n = s.anchorNode; if (n && n.nodeType === 3) n = n.parentNode;
    const a = n && n.closest && n.closest('a');
    return a && editor.contains(a) ? a : null;
  }
  function removeLink() {
    const a = curLink(); if (!a) return;
    const s = getSelection();
    if (s.isCollapsed) { const r = document.createRange(); r.selectNodeContents(a); s.removeAllRanges(); s.addRange(r); }
    document.execCommand('unlink', false, null);
    fixEditor();
    queueSave(); syncToolbar();
  }

  /* paste */
  function flattenForCell(root) {
    const parts = [];
    for (const n of root.children) {
      if (/^(UL|OL)$/.test(n.nodeName)) for (const li of n.children) parts.push('• ' + li.innerHTML);
      else parts.push(n.innerHTML);
    }
    return parts.join('<br>');
  }
  // A single web address on the clipboard (https://…, mailto:…, or www.…)
  function asUrl(text) {
    const t = (text || '').trim();
    if (!t || /\s/.test(t)) return '';
    if (/^(https?:\/\/|mailto:)\S+$/i.test(t)) return t;
    if (/^www\.[^.\s]+\.\S+$/i.test(t)) return 'https://' + t;
    return '';
  }
  const cellOf = (n) => { if (n && n.nodeType === 3) n = n.parentNode; return n && n.closest ? n.closest('td,th') : null; };
  function linkSelection(url) {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return false;
    if (!editor.contains(s.anchorNode) || !editor.contains(s.focusNode)) return false;
    if (cellOf(s.anchorNode) !== cellOf(s.focusNode)) return false; // not across table cells
    editor.focus();
    document.execCommand('createLink', false, url);
    fixEditor(); queueSave(); syncToolbar();
    return true;
  }

  function insertFromClipboard(dt) {
    const html = dt.getData('text/html'), text = dt.getData('text/plain');
    const url = asUrl(text);
    if (url && linkSelection(url)) return; // select text, paste a link: the text becomes a hyperlink
    let root = null;
    if (html && html.trim()) {
      root = sanitize(html);
      if (!root.textContent.trim() && !root.querySelector('table')) root = null;
    }
    if (!root && text) root = textToRoot(text);
    if (!root || !root.firstChild) return;
    // a single copied spreadsheet cell should paste as text, not as a 1×1 table
    const tables = root.querySelectorAll('table');
    if (root.children.length === 1 && tables.length === 1 && tables[0].querySelectorAll('td,th').length === 1) {
      const p = el('p'); p.innerHTML = tables[0].querySelector('td,th').innerHTML; root.replaceChildren(p);
    }
    insertRoot(root);
  }
  function insertRoot(root) {
    editor.focus();
    const cell = curCell();
    const hasTable = !!root.querySelector('table');
    let html;
    if (cell && !hasTable) html = flattenForCell(root);
    else if (cell && hasTable) {
      const table = cell.closest('table');
      let after = table.nextElementSibling;
      if (!after || after.nodeName !== 'P') { after = el('p'); after.innerHTML = '<br>'; table.after(after); }
      setCaret(after, false);
      html = root.innerHTML;
    } else html = root.innerHTML;
    document.execCommand('insertHTML', false, html);
    fixEditor(); queueSave();
  }

  /* copy / cut */
  function onCopy(e, cut) {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return;
    const range = s.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    const root = sanitize(range.cloneContents());
    if (!root.firstChild) return;
    let html = root.innerHTML;
    if (root.children.length === 1 && root.firstElementChild.nodeName === 'P') html = root.firstElementChild.innerHTML; // part of one line: no extra paragraph
    e.clipboardData.setData('text/html', html);
    e.clipboardData.setData('text/plain', toPlain(root));
    e.preventDefault();
    if (cut) { document.execCommand('delete'); fixEditor(); queueSave(); }
  }

  /* tables */
  function insertTable() {
    let row = '<td><br></td><td><br></td><td><br></td>';
    let html = `<table><tbody><tr>${row.replace('<td>', '<td data-first="1">')}</tr><tr>${row}</tr><tr>${row}</tr></tbody></table><p><br></p>`;
    const cell = curCell();
    if (cell) {
      const table = cell.closest('table'); let after = table.nextElementSibling;
      if (!after || after.nodeName !== 'P') { after = el('p'); after.innerHTML = '<br>'; table.after(after); }
      setCaret(after, false);
    }
    document.execCommand('insertHTML', false, html);
    const first = editor.querySelector('td[data-first]');
    if (first) { first.removeAttribute('data-first'); setCaret(first, false); }
    fixEditor();
  }
  function emptyCell(tag) { const c = el(tag); c.append(el('br')); return c; }
  function tableOp(op) {
    const cell = curCell(); if (!cell) return;
    const tr = cell.parentNode, table = cell.closest('table');
    const idx = Array.from(tr.children).indexOf(cell);
    const removeTable = () => { const p = table.nextElementSibling || table.previousElementSibling; table.remove(); if (p) setCaret(p, false); fixEditor(); };
    if (op === 'addRow') {
      const nt = el('tr');
      for (const c of tr.children) nt.append(emptyCell('td'));
      tr.after(nt); setCaret(nt.firstChild, false);
    } else if (op === 'delRow') {
      const next = tr.nextElementSibling || tr.previousElementSibling;
      tr.remove();
      if (!table.querySelector('tr')) removeTable(); else setCaret(next.children[Math.min(idx, next.children.length - 1)], false);
    } else if (op === 'addCol') {
      let focus = null;
      for (const r of table.rows) {
        const ref = r.children[idx], c = emptyCell(ref && ref.nodeName === 'TH' ? 'th' : 'td');
        if (ref) ref.after(c); else r.append(c);
        if (r === tr) focus = c;
      }
      if (focus) setCaret(focus, false);
    } else if (op === 'delCol') {
      for (const r of Array.from(table.rows)) { const c = r.children[idx]; if (c) c.remove(); if (!r.children.length) r.remove(); }
      if (!table.querySelector('td,th')) removeTable();
      else { const r = table.rows[Math.min(tr.rowIndex, table.rows.length - 1)]; setCaret(r.children[Math.min(idx, r.children.length - 1)], false); }
    } else if (op === 'delTable') removeTable();
    fixEditor();
  }
  function onEditorKey(e) {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
    const cell = curCell(); if (!cell) return;
    e.preventDefault();
    const cells = Array.from(cell.closest('table').querySelectorAll('td,th'));
    const i = cells.indexOf(cell);
    if (e.shiftKey) { if (i > 0) setCaret(cells[i - 1], true); return; }
    if (i < cells.length - 1) { setCaret(cells[i + 1], true); return; }
    tableOp('addRow'); queueSave();
  }

  /* open / close / save */
  function queueSave() {
    clearTimeout(timer);
    timer = setTimeout(commit, 350);
  }
  function commit() {
    clearTimeout(timer); timer = 0;
    if (!state) return;
    const html = sanitize(editor).innerHTML;
    state.onSave(hasContent(html) ? html : '');
  }
  function onDialogKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    if (e.defaultPrevented) return; // table navigation already handled it
    const f = Array.from(dlg.querySelectorAll('button:not([hidden]), .note-editor')).filter((n) => !n.closest('[hidden]'));
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function open(opts) {
    build();
    if (state) return;
    state = opts;
    titleEl.textContent = opts.title || 'Notes';
    editor.replaceChildren(...forEditor(sanitize(opts.html || '')).childNodes);
    editor.dataset.empty = String(!editor.textContent.trim() && !editor.querySelector('table'));
    backdrop.hidden = false;
    document.body.classList.add('modal-open');
    if (app) app.inert = true;
    editor.focus();
    const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    syncToolbar();
  }
  function close() {
    if (!state) return;
    commit();
    const done = state.onClose; state = null;
    backdrop.hidden = true;
    document.body.classList.remove('modal-open');
    if (app) app.inert = false;
    if (done) done();
  }

  window.TaskpadNotes = { open, close, hasContent, sanitize, toPlain, isOpen: () => !!state };
})();
