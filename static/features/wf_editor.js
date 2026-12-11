/* ──────────────────────────────────────────────────────────────────────────────
 * wf_editor.js — shared rich-text editor for workflow inputs and scratchpad.
 *
 * Public API:
 *   wfEditorAttach(el, opts)  → returns { getHtml, setHtml, focus, clear, isDirty }
 *
 * opts.onChange(html)         — called after any user edit
 * opts.onSubmit(html)         — called on Enter (Shift+Enter = newline). Optional.
 * opts.onBlur(html)           — called on blur. Optional.
 * opts.placeholder            — placeholder text shown when empty
 * opts.minHeight              — CSS min-height (default 28px for inline, 200px for scratch)
 *
 * Design notes:
 *   - We don't depend on any external editor library. The whole module is built
 *     on contenteditable + document.execCommand (still works everywhere, even
 *     though it's officially deprecated) and a few DOM helpers.
 *   - We deliberately keep formatting limited (bold/italic/underline + tables +
 *     lists + images). No font/color/links UI — keep noise down.
 *   - Tab inserts a 2x2 table when outside one; inside a table, Tab moves to the
 *     next cell and adds a row from the last one.
 *   - Image input: paste (clipboard data), drag-and-drop, and a "+ Image" button
 *     that opens a file picker. All upload via POST /api/workflow/image and
 *     insert an <img src="…"> at the caret.
 *   - Gel embed: "+ Gel" button opens a modal listing gels, picking one inserts
 *     <a data-gel-id="…" class="wf-gel-link">… thumbnail …</a>.
 * ────────────────────────────────────────────────────────────────────────────── */

(function() {
'use strict';

/* CSS injected once globally for the editor styling. We use class hooks the
   sanitizer allowlist permits (prefix "wf-"). */
var _wfEditorStyleInjected = false;
function _wfInjectStyles() {
  if (_wfEditorStyleInjected) return;
  _wfEditorStyleInjected = true;
  var s = document.createElement('style');
  s.textContent = [
    '.wf-editor { position:relative; }',
    '.wf-editor-area { width:100%; box-sizing:border-box; padding:6px 10px; ' +
      'background:var(--surface2,#fff); border:1px solid var(--border,#d5cec0); border-radius:4px; ' +
      'color:var(--text,#4a4139); font-family:inherit; font-size:14px; line-height:1.5; ' +
      'outline:none; min-height:28px; overflow-wrap:break-word; }',
    '.wf-editor-area:focus { border-color:#5b7a5e; }',
    '.wf-editor-area:empty:before { content:attr(data-placeholder); color:#aaa5a0; pointer-events:none; }',
    '.wf-editor-area p { margin:0 0 4px 0; }',
    '.wf-editor-area p:last-child { margin-bottom:0; }',
    '.wf-editor-area table { border-collapse:collapse; margin:6px 0; }',
    '.wf-editor-area td, .wf-editor-area th { border:1px solid #d5cec0; padding:4px 8px; min-width:60px; }',
    '.wf-editor-area th { background:#f0ebe3; }',
    '.wf-editor-area img { max-width:100%; max-height:300px; border-radius:3px; vertical-align:middle; }',
    '.wf-editor-area ul, .wf-editor-area ol { margin:4px 0 4px 22px; padding:0; }',
    '.wf-editor-area li { margin-bottom:2px; }',
    '.wf-editor-area pre { background:#f4f0ea; border:1px solid #ece7dd; border-radius:3px; padding:6px 8px; font-family:"SF Mono",Monaco,Consolas,monospace; font-size:12px; overflow-x:auto; }',
    '.wf-editor-area code { background:#f0ebe3; padding:1px 4px; border-radius:2px; font-family:"SF Mono",Monaco,Consolas,monospace; font-size:.9em; }',
    /* Read-only render (timeline cards) */
    '.wf-rich-render { font-size:14px; line-height:1.5; }',
    '.wf-rich-render p { margin:0 0 4px 0; }',
    '.wf-rich-render p:last-child { margin-bottom:0; }',
    '.wf-rich-render table { border-collapse:collapse; margin:4px 0; }',
    '.wf-rich-render td, .wf-rich-render th { border:1px solid #d5cec0; padding:3px 6px; min-width:40px; }',
    '.wf-rich-render th { background:#f0ebe3; }',
    '.wf-rich-render img { max-width:100%; max-height:240px; border-radius:3px; vertical-align:middle; }',
    '.wf-rich-render ul, .wf-rich-render ol { margin:2px 0 2px 18px; padding:0; }',
    /* Gel embed — block-level card containing the full annotated gel
       image with a caption below. Plain click on the image or its
       surrounding card opens a lightbox preview; Cmd/Ctrl+click opens
       the Gel Annotation view. The scoped selectors under
       .wf-editor-area / .wf-rich-render override the broad
       `img { max-width; max-height }` rules those contexts set so the
       gel image renders at its own natural aspect (capped by
       max-height:520px for very tall gels), not scaled to whatever the
       generic rule would allow. */
    'a.wf-gel-link { display:block; padding:8px; margin:10px 0; background:#f0ebe3; border:1px solid #d5cec0; border-radius:6px; color:#5b7a5e; text-decoration:none; cursor:pointer; max-width:100%; box-sizing:border-box; }',
    'a.wf-gel-link:hover { background:#e8e2d6; }',
    'a.wf-gel-link .wf-gel-thumb, .wf-editor-area a.wf-gel-link img, .wf-rich-render a.wf-gel-link img { display:block; width:auto; height:auto; max-width:100%; max-height:520px; margin:0 auto; border-radius:4px; background:#faf8f4; }',
    'a.wf-gel-link span { display:block; font-size:12px; color:#8a7f72; margin-top:6px; text-align:center; font-family:inherit; }',
    /* Toolbar */
    '.wf-tool-row { display:flex; gap:4px; flex-wrap:wrap; padding:4px 0 6px 0; }',
    '.wf-tool-btn { padding:3px 8px; background:transparent; border:1px solid transparent; border-radius:3px; cursor:pointer; font-size:12px; color:#8a7f72; font-family:inherit; }',
    '.wf-tool-btn:hover { background:#f0ebe3; color:#4a4139; }',
    '.wf-tool-sep { width:1px; background:#e0d9cd; margin:0 2px; }',
    /* Gel picker modal */
    '.wf-gel-modal { position:fixed; inset:0; z-index:1000; background:rgba(60,52,42,.35); display:flex; align-items:center; justify-content:center; }',
    '.wf-gel-modal-inner { background:#faf8f4; border:1px solid #d5cec0; border-radius:8px; width:480px; max-width:92vw; max-height:80vh; display:flex; flex-direction:column; }',
    '.wf-gel-modal-hdr { display:flex; justify-content:space-between; align-items:center; padding:10px 14px; border-bottom:1px solid #ece7dd; font-weight:600; }',
    '.wf-gel-modal-body { padding:8px; overflow-y:auto; }',
    '.wf-gel-pick { display:flex; align-items:center; gap:10px; padding:8px; cursor:pointer; border-radius:4px; }',
    '.wf-gel-pick:hover { background:#f0ebe3; }',
    '.wf-gel-pick-thumb { width:48px; height:48px; object-fit:cover; border-radius:3px; background:#e8e2d6; }',
    /* Floating "Delete table" button — sits above the active table in the editor */
    '.wf-del-table-btn { display:none; position:fixed; z-index:500; padding:3px 10px; font-size:11.5px; color:#c0392b; background:#fff; border:1px solid #e8b4b0; border-radius:4px; cursor:pointer; font-family:inherit; box-shadow:0 1px 4px rgba(0,0,0,.08); }',
    '.wf-del-table-btn:hover { background:#fdecea; border-color:#c0392b; }',
  ].join('\n');
  document.head.appendChild(s);
}

/* ── DOM helpers ──────────────────────────────────────────────────────────── */

function _wfFindAncestor(node, tag) {
  /* Walks up DOM to find the first matching ancestor. Returns null if none. */
  tag = tag.toUpperCase();
  while (node) {
    if (node.nodeType === 1 && node.tagName === tag) return node;
    node = node.parentNode;
  }
  return null;
}

function _wfInsertHtmlAtCaret(html) {
  /* document.execCommand('insertHTML') is deprecated but still works in every
     browser and handles caret placement / undo stack correctly. We could
     reimplement with Range/Selection but it's a lot more code for no gain. */
  document.execCommand('insertHTML', false, html);
}

function _wfMoveCaretInto(node) {
  /* Place caret at start of node (used when inserting a table — caret lands in
     the first cell). */
  var range = document.createRange();
  range.setStart(node, 0);
  range.collapse(true);
  var sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

/* ── Image upload ─────────────────────────────────────────────────────────── */

async function _wfUploadImage(file) {
  var fd = new FormData();
  fd.append('image', file, file.name || 'paste.png');
  var resp = await fetch('/api/workflow/image', { method: 'POST', body: fd });
  if (!resp.ok) throw new Error('Upload failed: ' + resp.status);
  return await resp.json();   // { filename, url }
}

async function _wfInsertImageFile(file) {
  if (!file || !file.type || !file.type.startsWith('image/')) return false;
  try {
    var res = await _wfUploadImage(file);
    /* Insert with a trailing space so caret can escape the image */
    _wfInsertHtmlAtCaret('<img src="' + res.url + '" alt="">&nbsp;');
    return true;
  } catch (e) {
    if (typeof toast === 'function') toast('Image upload failed: ' + e.message, true);
    return false;
  }
}

/* ── Gel picker modal ─────────────────────────────────────────────────────── */

var _wfGelPickerOpenFor = null;     // editor instance to insert into after pick

async function _wfOpenGelPicker(editor) {
  _wfGelPickerOpenFor = editor;
  /* Lazy-render the modal each time so the list refreshes. */
  var existing = document.getElementById('wf-gel-modal');
  if (existing) existing.remove();
  var modal = document.createElement('div');
  modal.id = 'wf-gel-modal';
  modal.className = 'wf-gel-modal';
  modal.onclick = function(e) { if (e.target === modal) _wfCloseGelPicker(); };
  modal.innerHTML =
    '<div class="wf-gel-modal-inner">' +
      '<div class="wf-gel-modal-hdr"><span>Insert gel</span>' +
        '<span style="cursor:pointer;color:#8a7f72;font-size:1.2rem" onclick="_wfCloseGelPicker()">&times;</span>' +
      '</div>' +
      '<div class="wf-gel-modal-body" id="wf-gel-modal-body">Loading…</div>' +
    '</div>';
  document.body.appendChild(modal);
  try {
    var data = await fetch('/api/gels').then(function(r) { return r.json(); });
    var body = document.getElementById('wf-gel-modal-body');
    if (!body) return;
    var gels = data.items || [];
    if (!gels.length) {
      body.innerHTML = '<div style="color:#8a7f72;padding:12px">No gels yet. Upload one in the Gel Annotation view first.</div>';
      return;
    }
    var html = '';
    gels.forEach(function(g) {
      // Prefer the annotated snapshot for the thumb — user sees exactly
      // what the workflow link will open. Fall back to raw upload if no
      // snapshot has been saved yet.
      var thumbFile = g.annotated_file || g.image_file;
      var thumb = '/api/gel_images/' + encodeURIComponent(thumbFile);
      html += '<div class="wf-gel-pick" onclick="_wfPickGel(' + g.id + ',\'' + (g.image_file || '').replace(/[\\\'"]/g, '') + '\',\'' + (g.title || '').replace(/[\\\'"]/g, '') + '\',\'' + (g.annotated_file || '').replace(/[\\\'"]/g, '') + '\')">';
      html += '<img class="wf-gel-pick-thumb" src="' + thumb + '" alt="">';
      html += '<div style="flex:1;min-width:0">';
      html += '<div style="font-weight:500">' + _wfEsc(g.title || ('Gel ' + g.id)) + '</div>';
      html += '<div style="font-size:.72rem;color:#8a7f72">' + (g.lane_count || 0) + ' lanes' + (g.annotated_file ? ' \u00b7 annotated saved' : '') + '</div>';
      html += '</div></div>';
    });
    body.innerHTML = html;
  } catch (e) {
    var body = document.getElementById('wf-gel-modal-body');
    if (body) body.innerHTML = '<div style="color:#c25a4a;padding:12px">Failed to load gels.</div>';
  }
}
function _wfCloseGelPicker() {
  var m = document.getElementById('wf-gel-modal');
  if (m) m.remove();
  _wfGelPickerOpenFor = null;
}
function _wfPickGel(gelId, imageFile, title, annotatedFile) {
  if (!_wfGelPickerOpenFor) { _wfCloseGelPicker(); return; }
  /* Restore the editor's caret BEFORE insertion — opening the modal moved focus. */
  _wfGelPickerOpenFor.focus();
  var safeTitle = _wfEsc(title || ('Gel ' + gelId));
  // Use the /latest/ endpoint so the embed tracks the current annotated
  // snapshot dynamically — if the user re-saves annotations later, the
  // embed picks up the new version on next page load without needing
  // to re-insert. Server prefers annotated_file, falls back to raw
  // image_file when no snapshot has been saved. imageFile and
  // annotatedFile args are kept for signature compatibility (called
  // from inline onclick handlers on picker rows) but no longer used
  // to build the URL.
  var imgUrl = '/api/gel_images/latest/' + gelId;
  // Full-size embed: single block-level <a> around the image, caption
  // span below for context. Only class, href, data-gel-id, title, and
  // <img> src/alt / <span> content survive the sanitizer, so the click
  // handler works off href + data-gel-id (see _wfInstallGelClickHandler).
  var html = '<a class="wf-gel-link" data-gel-id="' + gelId +
             '" href="' + imgUrl +
             '" title="Click to preview · Cmd/Ctrl-click to open in Gel view">' +
             '<img class="wf-gel-thumb" src="' + imgUrl + '" alt="' + safeTitle + '">' +
             '<span>' + safeTitle + '</span></a>';
  _wfInsertHtmlAtCaret(html);
  _wfCloseGelPicker();
}

// Lightbox for inline gel thumbnails. Full-page overlay with the image
// centered; click anywhere or press Escape to close. Reads the image
// URL directly from the anchor's href (which survives sanitization).
function _wfGelLightbox(ev, imgUrl, title) {
  ev.preventDefault();
  var existing = document.getElementById('wf-gel-lightbox');
  if (existing) existing.remove();
  var overlay = document.createElement('div');
  overlay.id = 'wf-gel-lightbox';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.85);z-index:10000;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;cursor:zoom-out';
  var titleEl = document.createElement('div');
  titleEl.style.cssText = 'color:#fff;font-family:sans-serif;font-size:14px;margin-bottom:12px;text-align:center';
  titleEl.textContent = title || 'Gel';
  var img = document.createElement('img');
  img.src = imgUrl;
  img.style.cssText = 'max-width:calc(100vw - 48px);max-height:calc(100vh - 100px);object-fit:contain;box-shadow:0 4px 32px rgba(0,0,0,.5);background:#fff';
  var hint = document.createElement('div');
  hint.style.cssText = 'color:#c8c1b3;font-family:sans-serif;font-size:11px;margin-top:10px;letter-spacing:.04em';
  hint.textContent = 'click anywhere or press Esc to close';
  overlay.appendChild(titleEl);
  overlay.appendChild(img);
  overlay.appendChild(hint);
  var close = function() {
    overlay.remove();
    document.removeEventListener('keydown', escHandler);
  };
  var escHandler = function(e) { if (e.key === 'Escape') close(); };
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', escHandler);
  document.body.appendChild(overlay);
}

function _wfEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
  });
}

/* Expose to global for inline onclick attributes */
window._wfCloseGelPicker = _wfCloseGelPicker;
window._wfPickGel = _wfPickGel;

/* ── Click-through for gel embeds ─────────────────────────────────────────── */

/* One global click handler that delegates: any click on .wf-gel-link
   anywhere in the document handles the gel — plain click opens a
   lightbox preview, Cmd/Ctrl+click opens the full Gel Annotation view.
   Runs on script load, not via wfEditorAttach, so read-only workflow
   pages (which never touch the editor) still get the behaviour. */
function _wfInstallGelClickHandler() {
  if (window._wfGelClickInstalled) return;
  window._wfGelClickInstalled = true;
  document.addEventListener('click', function(e) {
    var link = e.target.closest && e.target.closest('a.wf-gel-link');
    if (!link) return;
    var inEditor = !!link.closest('.wf-editor-area');
    var modifier = e.metaKey || e.ctrlKey;
    /* In the editor without a modifier, don't hijack the click — the
       user might be trying to place a cursor next to the link to
       delete/edit it. Modifier click still navigates so the edit-mode
       user can jump to the gel view when they need to. */
    if (inEditor && !modifier) return;
    e.preventDefault();
    if (modifier) {
      // Navigate to Gel Annotation view with this gel selected.
      var gelId = parseInt(link.getAttribute('data-gel-id'), 10);
      if (!gelId) return;
      if (typeof navigateWith === 'function') {
        navigateWith('gel_annotation', { gelId: gelId });
      } else if (typeof setView === 'function') {
        if (typeof S !== 'undefined') S._pendingGel = { gelId: gelId };
        setView('gel_annotation');
      }
      return;
    }
    // Plain click: lightbox preview using the anchor's own href.
    var imgUrl = link.getAttribute('href');
    if (!imgUrl) return;
    var titleSpan = link.querySelector('span');
    var title = titleSpan ? titleSpan.textContent : '';
    _wfGelLightbox(e, imgUrl, title);
  });
}
// Install now — read-only workflow renders may run before any editor
// is ever attached this session.
_wfInstallGelClickHandler();

/* ── Public: attach editor to an element ──────────────────────────────────── */

window.wfEditorAttach = function(el, opts) {
  _wfInjectStyles();
  // (Gel click handler is installed at module load — see the IIFE call
  // below _wfInstallGelClickHandler.)
  opts = opts || {};

  /* Mark it editable. We *don't* render a toolbar inside the same element —
     the caller is responsible for rendering tool buttons that call methods
     on the returned API. This keeps the inline (small) and scratchpad
     (with toolbar) variants flexible. */
  el.className = (el.className || '') + ' wf-editor-area';
  el.setAttribute('contenteditable', 'true');
  el.setAttribute('spellcheck', 'true');
  if (opts.placeholder) el.setAttribute('data-placeholder', opts.placeholder);
  if (opts.minHeight) el.style.minHeight = opts.minHeight;

  /* Set initial content. setHtml accepts HTML; if the caller has only plain
     text, it should pre-wrap or pass it through esc() upstream. */
  if (opts.initialHtml) el.innerHTML = opts.initialHtml;

  var dirty = false;
  function markDirty() {
    dirty = true;
    if (opts.onChange) opts.onChange(el.innerHTML);
  }

  /* ── Floating "Delete table" button ────────────────────────────────────────
     Appears at the top-right of any table the user clicks into. Single shared
     element (one per editor instance) repositioned via getBoundingClientRect.
     Hidden when the click moves outside the table, when the table is removed,
     or when the editor loses focus. */
  var _wfDelTableBtn = null;
  var _wfActiveTable = null;
  function _wfShowDeleteTableBtn(table) {
    _wfActiveTable = table;
    if (!_wfDelTableBtn) {
      _wfDelTableBtn = document.createElement('button');
      _wfDelTableBtn.type = 'button';
      _wfDelTableBtn.className = 'wf-del-table-btn';
      _wfDelTableBtn.innerHTML = '\u00d7 Delete table';
      _wfDelTableBtn.title = 'Remove the entire table';
      /* Use mousedown not click — click fires after editor blurs the button
         which can lose the contenteditable selection. mousedown is reliable. */
      _wfDelTableBtn.addEventListener('mousedown', function(ev) {
        ev.preventDefault();
        ev.stopPropagation();
        if (!_wfActiveTable) return;
        if (!confirm('Delete this whole table?')) return;
        var t = _wfActiveTable;
        var next = t.nextElementSibling || t.previousElementSibling || el;
        t.parentNode.removeChild(t);
        if (next && el.contains(next)) _wfMoveCaretInto(next);
        _wfHideDeleteTableBtn();
        markDirty();
      });
      document.body.appendChild(_wfDelTableBtn);
    }
    var rect = table.getBoundingClientRect();
    _wfDelTableBtn.style.display = 'block';
    _wfDelTableBtn.style.position = 'fixed';
    /* Right-align with the table; sit just above it. clamp so it stays in
       viewport if the table is near the top of the screen. */
    var top = rect.top - 28;
    if (top < 4) top = rect.top + 4;
    _wfDelTableBtn.style.top = top + 'px';
    _wfDelTableBtn.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  }
  function _wfHideDeleteTableBtn() {
    _wfActiveTable = null;
    if (_wfDelTableBtn) _wfDelTableBtn.style.display = 'none';
  }
  /* Show/hide the button as the user clicks around */
  el.addEventListener('click', function(e) {
    var table = _wfFindAncestor(e.target, 'TABLE');
    if (table && el.contains(table)) {
      _wfShowDeleteTableBtn(table);
    } else {
      _wfHideDeleteTableBtn();
    }
  });
  /* Reposition on scroll/resize while a table is active */
  function _wfRepositionDelBtn() {
    if (_wfActiveTable && _wfDelTableBtn && _wfDelTableBtn.style.display !== 'none') {
      /* If the table was removed from the DOM (e.g. via Backspace), drop it */
      if (!document.body.contains(_wfActiveTable)) {
        _wfHideDeleteTableBtn();
        return;
      }
      _wfShowDeleteTableBtn(_wfActiveTable);
    }
  }
  window.addEventListener('scroll', _wfRepositionDelBtn, true);
  window.addEventListener('resize', _wfRepositionDelBtn);
  /* Hide when the editor loses focus — but not immediately, because the user
     might be clicking the delete button itself. The mousedown handler on the
     button preventDefaults to keep the editor focused, but blurring elsewhere
     should clear. Use a small timeout so the button click can fire first. */
  el.addEventListener('blur', function() {
    setTimeout(function() {
      if (document.activeElement !== el && _wfDelTableBtn !== document.activeElement) {
        _wfHideDeleteTableBtn();
      }
    }, 150);
  });


  el.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      /* If inside a list or table, let the browser handle it (creates new li/row). */
      if (_wfFindAncestor(window.getSelection().anchorNode, 'li') ||
          _wfFindAncestor(window.getSelection().anchorNode, 'td') ||
          _wfFindAncestor(window.getSelection().anchorNode, 'th')) {
        return;  // browser default
      }
      if (opts.onSubmit) {
        e.preventDefault();
        opts.onSubmit(el.innerHTML);
      }
      return;
    }

    if (e.key === 'Backspace') {
      /* Backspace inside an empty table cell: delete the current row. If that
         was the last row, delete the whole table.
         We only do this when the cell is empty (no text, no images, no nested
         elements with content) — otherwise normal Backspace character-delete
         applies. This is the "gentle" mode: you have to clear the cell first.
         The aggressive alternative (delete row on any Backspace at start of
         cell) is too easy to trigger accidentally and would lose data. */
      var sel = window.getSelection();
      var anchor = sel.anchorNode;
      var cell = _wfFindAncestor(anchor, 'TD') || _wfFindAncestor(anchor, 'TH');
      if (cell) {
        /* "Empty" = no visible content. textContent.trim() === '' covers text;
           we also reject cells that contain images or any non-empty children. */
        var hasMedia = cell.querySelector('img, video, .wf-time-chip, table');
        var isEmpty = !hasMedia && (cell.textContent || '').trim() === '';
        if (isEmpty) {
          e.preventDefault();
          var row = cell.parentNode;  /* TR */
          var table = _wfFindAncestor(row, 'TABLE');
          var nextFocus = null;
          /* Find where to put the caret after deletion: prefer the cell in the
             same column of the next row, then the previous row, then the
             element after the table (if we're deleting the whole table). */
          var rowIdx = Array.prototype.indexOf.call(table ? table.querySelectorAll('tr') : [], row);
          var cellIdx = Array.prototype.indexOf.call(row.children, cell);
          if (table) {
            var allRows = table.querySelectorAll('tr');
            if (allRows.length > 1) {
              /* Pick the row that will replace this one in screen position */
              var targetRow = allRows[rowIdx + 1] || allRows[rowIdx - 1];
              if (targetRow && targetRow.children[cellIdx]) {
                nextFocus = targetRow.children[cellIdx];
              } else if (targetRow) {
                nextFocus = targetRow.firstElementChild;
              }
              row.parentNode.removeChild(row);
            } else {
              /* Last row — drop the whole table. Caret goes to the element
                 after the table, or before it if there's nothing after. */
              nextFocus = table.nextElementSibling || table.previousElementSibling || el;
              table.parentNode.removeChild(table);
            }
          }
          if (nextFocus) _wfMoveCaretInto(nextFocus);
          markDirty();
          return;
        }
        /* Cell has content — fall through to default Backspace */
      }
    }

    if (e.key === 'Tab') {
      var sel = window.getSelection();
      var anchor = sel.anchorNode;
      var cell = _wfFindAncestor(anchor, 'TD') || _wfFindAncestor(anchor, 'TH');

      if (cell) {
        e.preventDefault();
        if (e.shiftKey) {
          /* Previous cell: previousElementSibling, else last cell of previous row */
          var prev = cell.previousElementSibling;
          if (!prev) {
            var prevRow = cell.parentNode.previousElementSibling;
            if (prevRow) prev = prevRow.lastElementChild;
          }
          if (prev) _wfMoveCaretInto(prev);
        } else {
          /* Next cell: nextElementSibling, else first cell of next row, else
             add a new row at the bottom. */
          var next = cell.nextElementSibling;
          if (!next) {
            var nextRow = cell.parentNode.nextElementSibling;
            if (nextRow) {
              next = nextRow.firstElementChild;
            } else {
              /* End of table — add a new row with the same number of cells */
              var row = cell.parentNode;
              var newRow = document.createElement('tr');
              for (var i = 0; i < row.children.length; i++) {
                newRow.appendChild(document.createElement('td'));
              }
              row.parentNode.appendChild(newRow);
              next = newRow.firstElementChild;
            }
          }
          if (next) _wfMoveCaretInto(next);
        }
        markDirty();
        return;
      }

      /* Not in a table — Tab inserts a 2x2 table at the caret. */
      e.preventDefault();
      var html = '<table><tbody>' +
                 '<tr><td><br></td><td><br></td></tr>' +
                 '<tr><td><br></td><td><br></td></tr>' +
                 '</tbody></table><p><br></p>';
      _wfInsertHtmlAtCaret(html);
      /* Try to place caret in the first cell of the just-inserted table. */
      setTimeout(function() {
        var tables = el.querySelectorAll('table');
        if (tables.length) {
          var firstCell = tables[tables.length - 1].querySelector('td');
          if (firstCell) _wfMoveCaretInto(firstCell);
        }
      }, 0);
      markDirty();
      return;
    }
  });

  /* ── Paste ── */
  el.addEventListener('paste', function(e) {
    var cd = e.clipboardData;
    if (!cd) return;
    /* 1. Image in clipboard → upload */
    if (cd.files && cd.files.length) {
      for (var i = 0; i < cd.files.length; i++) {
        if (cd.files[i].type && cd.files[i].type.startsWith('image/')) {
          e.preventDefault();
          _wfInsertImageFile(cd.files[i]).then(function(ok) { if (ok) markDirty(); });
          return;
        }
      }
    }
    /* 2. HTML → server-side sanitization will clean it on save, but strip
       <script> client-side too so the editor itself doesn't execute anything
       weird while you're typing. Browsers usually do this for paste, but be
       explicit. */
    var html = cd.getData('text/html');
    if (html) {
      e.preventDefault();
      /* Drop script/style blocks before letting execCommand insert. */
      var clean = html.replace(/<script[\s\S]*?<\/script>/gi, '')
                      .replace(/<style[\s\S]*?<\/style>/gi, '');
      _wfInsertHtmlAtCaret(clean);
      markDirty();
      return;
    }
    /* 3. Plain text → let browser handle it (it'll insert as text node, no
       formatting, which is what we want for plain). */
  });

  /* ── Drag & drop image ── */
  el.addEventListener('dragover', function(e) {
    if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.indexOf('Files') !== -1) {
      e.preventDefault();
    }
  });
  el.addEventListener('drop', function(e) {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    var f = e.dataTransfer.files[0];
    _wfInsertImageFile(f).then(function(ok) { if (ok) markDirty(); });
  });

  /* ── Input event for text typing → mark dirty ── */
  el.addEventListener('input', markDirty);

  /* ── Blur ── */
  if (opts.onBlur) el.addEventListener('blur', function() { opts.onBlur(el.innerHTML); });

  /* ── Public API exposed to caller ── */
  return {
    el: el,
    getHtml: function() { return el.innerHTML; },
    setHtml: function(html) { el.innerHTML = html || ''; dirty = false; },
    focus: function() { el.focus(); },
    clear: function() { el.innerHTML = ''; dirty = false; },
    isDirty: function() { return dirty; },
    markClean: function() { dirty = false; },
    /* Toolbar helpers — call these from buttons rendered alongside the editor */
    cmd: function(cmd, arg) {
      el.focus();
      document.execCommand(cmd, false, arg);
      markDirty();
    },
    insertTable: function() {
      el.focus();
      _wfInsertHtmlAtCaret('<table><tbody>' +
        '<tr><td><br></td><td><br></td></tr>' +
        '<tr><td><br></td><td><br></td></tr></tbody></table><p><br></p>');
      markDirty();
    },
    insertImage: function() {
      /* Open a file picker */
      var inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.onchange = function() {
        if (inp.files && inp.files[0]) {
          el.focus();
          _wfInsertImageFile(inp.files[0]).then(function(ok) { if (ok) markDirty(); });
        }
      };
      inp.click();
    },
    insertGel: function() {
      _wfOpenGelPicker({
        focus: function() { el.focus(); },
      });
    },
  };
};

/* ── Renderer for read-only display ───────────────────────────────────────── */

/* Sanitizer-lite for client-side render. The server already sanitised what's
   in storage; this is defense-in-depth and also catches anything that the
   server-side allowlist let through that we'd rather drop visually. Currently
   it just trusts the server — if you want stricter client filtering, add it
   here. We wrap in a div with .wf-rich-render so styles apply. */
window.wfRenderRich = function(html) {
  if (!html) return '';
  return '<div class="wf-rich-render">' + html + '</div>';
};

})();


/* BEGIN (wf-table-tools) */
/* ── Table tools for the Workflow editor (wf-table-tools) ───────────────────────────────────────────────────────────
   * "Table" button: pick the size (columns x rows) instead of always getting 2x2.
   * While the cursor is in a table, a small bar appears under it: + Col, - Col, + Row, - Row.
   * Keyboard (Cmd instead of Ctrl on a Mac):  Ctrl+Enter = new row below,  Ctrl+Shift+Enter = new column to the right.
     Tab / Shift+Tab keep moving between cells exactly as before (Tab in the last cell still adds a row).
   Works on the page's DOM and tells the editor via an `input` event, so autosave picks the change up. Browser Undo
   (Ctrl+Z) can not undo these structure changes, so removing a column or row that has text in it asks first. */
(function () {
  var MAXC = 10, MAXR = 20, bar = null, pop = null;
  function toast2(m) { if (typeof toast === 'function') toast(m); }
  function dims() { try { var d = JSON.parse(localStorage.getItem('wf_table_dims') || 'null'); if (d && d.c >= 1 && d.r >= 1) return d; } catch (e) {} return { c: 3, r: 3 }; }
  function saveDims(d) { try { localStorage.setItem('wf_table_dims', JSON.stringify(d)); } catch (e) {} }

  function cellFrom(node, off) {
    var n = node;
    while (n && !(n.nodeType === 1 && (n.tagName === 'TD' || n.tagName === 'TH'))) {
      if (n.nodeType === 1 && n.tagName === 'TR' && n.children.length) return n.children[Math.min(off || 0, n.children.length - 1)];
      n = n.parentNode;
    }
    return n;
  }
  function selCell() {
    var s = window.getSelection(); if (!s || !s.anchorNode) return null;
    var c = cellFrom(s.anchorNode, s.anchorOffset); if (!c) return null;
    var ed = c.closest ? c.closest('.wf-editor-area') : null;
    return ed && ed.getAttribute('contenteditable') === 'true' ? c : null;
  }
  function editorOf(el) { return el.closest('.wf-editor-area'); }
  function changed(el) { var ed = editorOf(el) || el; ed.dispatchEvent(new Event('input', { bubbles: true })); }
  function caretInto(cell) { var r = document.createRange(); r.setStart(cell, 0); r.collapse(true); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
  function merged(table) { return [].some.call(table.querySelectorAll('td,th'), function (c) { return (c.colSpan || 1) > 1 || (c.rowSpan || 1) > 1; }); }
  function newCell(like) { var c = document.createElement(like && like.tagName === 'TH' ? 'th' : 'td'); c.innerHTML = '<br>'; return c; }
  function hasText(cells) { return cells.some(function (c) { return c && (c.textContent || '').trim() !== '' || (c.querySelector && c.querySelector('img,table')); }); }
  function ncols(table) { return [].reduce.call(table.rows, function (m, r) { return Math.max(m, r.children.length); }, 0); }

  function addCol(cell, after) {
    var table = cell.closest('table'), ci = [].indexOf.call(cell.parentNode.children, cell);
    if (ncols(table) >= MAXC) { toast2('That is the most columns a table can have (' + MAXC + ').'); return null; }
    var mine = null;
    [].forEach.call(table.rows, function (r) {
      var ref = r.children[ci], nc = newCell(ref || cell);
      if (!ref) r.appendChild(nc); else r.insertBefore(nc, after ? ref.nextSibling : ref);
      if (r === cell.parentNode) mine = nc;
    });
    if (mine) caretInto(mine); changed(table); return mine;
  }
  function delCol(cell) {
    var table = cell.closest('table'), ci = [].indexOf.call(cell.parentNode.children, cell);
    if (ncols(table) <= 1) { toast2('That is the last column. Use \u201cDelete table\u201d to remove the table.'); return; }
    var cells = [].map.call(table.rows, function (r) { return r.children[ci]; });
    if (hasText(cells) && !confirm('Remove this column and the text in it?')) return;
    var row = cell.parentNode;
    cells.forEach(function (c) { if (c) c.parentNode.removeChild(c); });
    var near = row.children[Math.min(ci, row.children.length - 1)]; if (near) caretInto(near); changed(table);
  }
  function addRow(cell, below) {
    var row = cell.parentNode, table = row.closest('table');
    if (table.rows.length >= MAXR) { toast2('That is the most rows a table can have (' + MAXR + ').'); return null; }
    var nr = document.createElement('tr'); [].forEach.call(row.children, function (c) { var n = newCell(c); if (row.parentNode.tagName === 'THEAD') n = document.createElement('td'), n.innerHTML = '<br>'; nr.appendChild(n); });
    if (row.parentNode.tagName === 'THEAD' && below) {                     // a row under the header belongs in the body
      var tb = table.tBodies[0]; if (!tb) { tb = document.createElement('tbody'); table.appendChild(tb); }
      tb.insertBefore(nr, tb.firstChild);
    } else row.parentNode.insertBefore(nr, below ? row.nextSibling : row);
    var ci = [].indexOf.call(row.children, cell); caretInto(nr.children[Math.min(ci, nr.children.length - 1)] || nr.firstChild); changed(table); return nr;
  }
  function delRow(cell) {
    var row = cell.parentNode, table = row.closest('table');
    if (table.rows.length <= 1) { toast2('That is the last row. Use \u201cDelete table\u201d to remove the table.'); return; }
    if (hasText([].slice.call(row.children)) && !confirm('Remove this row and the text in it?')) return;
    var ci = [].indexOf.call(row.children, cell), next = row.nextElementSibling || row.previousElementSibling || (row.parentNode.nextElementSibling && row.parentNode.nextElementSibling.firstElementChild) || (row.parentNode.previousElementSibling && row.parentNode.previousElementSibling.lastElementChild);
    row.parentNode.removeChild(row); if (next && next.children) caretInto(next.children[Math.min(ci, next.children.length - 1)] || next.firstChild); changed(table);
  }

  /* ---- the bar under the table ---- */
  function css() {
    if (document.getElementById('wft-styles')) return;
    var s = document.createElement('style'); s.id = 'wft-styles';
    s.textContent = '.wft-bar{position:fixed;z-index:520;display:none;gap:4px;flex-wrap:wrap;background:#fff;border:1px solid #d5cec0;border-radius:8px;box-shadow:0 3px 14px rgba(0,0,0,.15);padding:4px;max-width:calc(100vw - 16px)}' +
      '.wft-bar button,.wft-pop button{font:inherit;font-size:12.5px;padding:5px 10px;min-height:32px;border:1px solid #d5cec0;border-radius:6px;background:#faf8f4;color:#4a4139;cursor:pointer}.wft-bar button:hover:not(:disabled),.wft-pop button:hover:not(:disabled){border-color:#5b7a5e;color:#2f5236}' +
      '.wft-bar button:disabled{opacity:.4;cursor:default}.wft-bar .wft-note{font-size:11.5px;color:#8a7f72;align-self:center;padding:0 6px}' +
      '.wft-pop{position:fixed;z-index:530;background:#fff;border:1px solid #d5cec0;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.2);padding:12px 14px;font-size:13px;color:#4a4139;width:min(300px,calc(100vw - 16px));box-sizing:border-box}' +
      '.wft-pop .wft-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0}.wft-pop .wft-n{min-width:2ch;text-align:center;font-weight:600;font-size:15px}.wft-pop .wft-tip{font-size:11.5px;color:#8a7f72;line-height:1.5;margin-top:8px}' +
      '.wft-pop .wft-go{background:#5b7a5e;color:#fff;border-color:#5b7a5e;font-weight:600}';
    document.head.appendChild(s);
  }
  function mkBar() {
    css(); bar = document.createElement('div'); bar.className = 'wft-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Table tools');
    bar.innerHTML = '<button type="button" data-a="addcol" title="Add a column to the right (Ctrl+Shift+Enter)">+ Col</button><button type="button" data-a="delcol" title="Remove this column">\u2212 Col</button>' +
      '<button type="button" data-a="addrow" title="Add a row below (Ctrl+Enter)">+ Row</button><button type="button" data-a="delrow" title="Remove this row">\u2212 Row</button><span class="wft-note" style="display:none">merged cells: tools off</span>';
    bar.addEventListener('mousedown', function (e) { e.preventDefault(); });          // keep the cursor in the table
    bar.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-a]'); if (!b || b.disabled) return;
      var c = selCell(); if (!c) return; var a = b.getAttribute('data-a');
      if (a === 'addcol') addCol(c, true); else if (a === 'delcol') delCol(c); else if (a === 'addrow') addRow(c, true); else if (a === 'delrow') delRow(c);
      place();
    });
    document.body.appendChild(bar);
  }
  function place() {
    var c = selCell();
    if (!c) { if (bar) bar.style.display = 'none'; return; }
    if (!bar) mkBar();
    var t = c.closest('table'), r = t.getBoundingClientRect(), m = merged(t);
    [].forEach.call(bar.querySelectorAll('button'), function (b) { b.disabled = m; });
    bar.querySelector('.wft-note').style.display = m ? '' : 'none';
    if (r.bottom < 0 || r.top > window.innerHeight) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    var bw = bar.offsetWidth, bh = bar.offsetHeight;
    bar.style.left = Math.max(8, Math.min(r.left, window.innerWidth - bw - 8)) + 'px';
    bar.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - bh - 8)) + 'px';
  }
  document.addEventListener('selectionchange', place);
  window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
  document.addEventListener('input', function () { if (bar && bar.style.display !== 'none') place(); });

  /* ---- keyboard ---- */
  document.addEventListener('keydown', function (e) {
    var _scRow = window._sc ? _sc.match(e, 'tblrow') : (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey);
    var _scCol = window._sc ? _sc.match(e, 'tblcol') : (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && e.shiftKey);
    if (!_scRow && !_scCol) return;
    var c = selCell(); if (!c || merged(c.closest('table'))) return;
    e.preventDefault(); e.stopPropagation();
    if (_scCol) addCol(c, true); else addRow(c, true);
    place();
  }, true);

  /* ---- the Table button: choose the size ---- */
  function closePop() { if (pop) { pop.remove(); pop = null; } document.removeEventListener('keydown', popKey, true); }
  function popKey(e) { if (e.key === 'Escape') { closePop(); } else if (e.key === 'Enter' && pop) { e.preventDefault(); e.stopPropagation(); doInsert(); } }
  function doInsert() {
    var d = dims(); saveDims(d); closePop();
    var api = window._wfDocApi; if (!api || !api.insertTable) return;
    var ed = api.el, before = [].slice.call(ed.querySelectorAll('table'));
    api.insertTable();
    var t = [].slice.call(ed.querySelectorAll('table')).filter(function (x) { return before.indexOf(x) < 0; })[0]; if (!t) return;
    var first = t.rows[0].children[0];
    while (ncols(t) < d.c) { [].forEach.call(t.rows, function (r) { r.appendChild(newCell(r.children[0])); }); }
    while (ncols(t) > d.c) { [].forEach.call(t.rows, function (r) { if (r.children.length > d.c) r.removeChild(r.lastElementChild); }); }
    while (t.rows.length < d.r) { var nr = document.createElement('tr'); for (var i = 0; i < d.c; i++) nr.appendChild(newCell()); t.tBodies[0].appendChild(nr); }
    while (t.rows.length > d.r) { t.rows[t.rows.length - 1].parentNode.removeChild(t.rows[t.rows.length - 1]); }
    caretInto(first); changed(t); place();
  }
  function openPop(btn) {
    closePop(); css(); var d = dims(); pop = document.createElement('div'); pop.className = 'wft-pop';
    function render() {
      pop.innerHTML = '<div style="font-weight:600">Insert a table</div>' +
        '<div class="wft-row"><span>Columns</span><span><button type="button" data-k="c-">\u2212</button> <span class="wft-n">' + d.c + '</span> <button type="button" data-k="c+">+</button></span></div>' +
        '<div class="wft-row"><span>Rows</span><span><button type="button" data-k="r-">\u2212</button> <span class="wft-n">' + d.r + '</span> <button type="button" data-k="r+">+</button></span></div>' +
        '<div class="wft-row" style="margin-top:12px"><button type="button" data-k="cancel">Cancel</button><button type="button" class="wft-go" data-k="go">Insert ' + d.c + ' \u00d7 ' + d.r + '</button></div>' +
        '<div class="wft-tip">Tab on an empty line still makes a quick 2 \u00d7 2. In a table: <b>Ctrl+Enter</b> adds a row, <b>Ctrl+Shift+Enter</b> adds a column (Cmd on a Mac), or use the buttons under the table. Tab / Shift+Tab move between cells.</div>';
    }
    render(); document.body.appendChild(pop);
    pop.addEventListener('mousedown', function (e) { e.preventDefault(); });
    pop.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-k]'); if (!b) return; var k = b.getAttribute('data-k');
      if (k === 'c-') d.c = Math.max(1, d.c - 1); else if (k === 'c+') d.c = Math.min(MAXC, d.c + 1); else if (k === 'r-') d.r = Math.max(1, d.r - 1); else if (k === 'r+') d.r = Math.min(MAXR, d.r + 1);
      else if (k === 'cancel') { closePop(); return; } else if (k === 'go') { saveDims(d); doInsert(); return; }
      saveDims(d); render();
    });
    var r = btn.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px'; pop.style.top = Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 8) + 'px';
    document.addEventListener('keydown', popKey, true);
    setTimeout(function () { document.addEventListener('click', function off(ev) { var path = ev.composedPath ? ev.composedPath() : [ev.target];   /* the path as it was when clicked: the picker redraws itself, so ev.target may already be detached */
      if (pop && path.indexOf(pop) < 0 && path.indexOf(btn) < 0) { closePop(); } if (!pop) document.removeEventListener('click', off); }); }, 0);
  }
  function decorate() {
    [].forEach.call(document.querySelectorAll('button[onclick="_wfDocApi.insertTable()"]'), function (b) {
      if (b.getAttribute('data-wft')) return; b.setAttribute('data-wft', '1'); b.title = 'Insert a table: choose how many columns and rows';
      b.onclick = function (e) { if (e && e.preventDefault) e.preventDefault(); if (pop) closePop(); else openPop(b); return false; };
    });
  }
  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; try { decorate(); } catch (e) { if (window.console) console.warn('wf-table-tools:', e && e.message ? e.message : e); } }); }
  function start() { var c = document.getElementById('content'); if (!c || !window.MutationObserver) return; new MutationObserver(schedule).observe(c, { childList: true, subtree: true }); schedule(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
/* END (wf-table-tools) */
