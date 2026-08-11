/* Cortex app JS — extracted from web/templates/__init__.py.
   Loaded by every page via the layout() function. */

// ── PWA ──────────────────────────────────────────────────────────────────────

var deferredPrompt = null;

window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    deferredPrompt = e;
    var b = document.getElementById('install-btn');
    if (b) b.classList.add('ready');
});

function installPWA() {
    if (_isStandalone()) { openInstallModal('already'); return; }
    if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt.userChoice.then(function() {
            deferredPrompt = null;
            var b = document.getElementById('install-btn');
            if (b) b.classList.remove('ready');
        });
        return;
    }
    openInstallModal(_isIOS() ? 'ios' : 'other');
}

function _isIOS() {
    var ua = navigator.userAgent || navigator.vendor || window.opera;
    return /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
}

function _isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches ||
           window.navigator.standalone === true;
}

function openInstallModal(kind) {
    var m = document.getElementById('install-modal');
    if (!m) return;
    var body = document.getElementById('install-modal-body');
    if (kind === 'already') {
        body.innerHTML = '<p>Cortex is already installed and running as an app on this device.</p>';
    } else if (kind === 'ios') {
        body.innerHTML =
            '<p><b>iOS Safari does not prompt automatically.</b></p>' +
            '<ol class="ios-steps">' +
            '<li>Tap the <b>Share</b> button ' +
            '<span class="ios-icon bi bi-square-arrow-up"></span> in the toolbar.</li>' +
            '<li>Choose <b>Add to Home Screen</b>.' +
            '<span class="ios-icon bi bi-plus-square"></span></li>' +
            '<li>Tap <b>Add</b>. Cortex will launch full-screen from the icon.</li>' +
            '</ol>';
    } else {
        body.innerHTML =
            '<p>Install Cortex from your browser menu:</p>' +
            '<ol class="ios-steps">' +
            '<li>Open the browser menu ' +
            '<span class="ios-icon bi bi-three-dots-vertical"></span> (⋮).</li>' +
            '<li>Choose <b>Install app</b> / <b>Install Cortex</b>.</li>' +
            '<li>Confirm. It launches in its own window.</li>' +
            '</ol>';
    }
    m.classList.add('open');
}

// Generic modal open/close, used by every modal's backdrop/X (install-modal
// included -- its body content is set dynamically above, but closing it is
// the same as any other modal).
function openModal(id) {
    var m = document.getElementById(id);
    if (m) m.classList.add('open');
}

function closeModal(id) {
    var m = document.getElementById(id);
    if (m) m.classList.remove('open');
}

// ── Session rename ────────────────────────────────────────────────────────────

function showRenameForm(sid) {
    document.querySelectorAll('.rename-form-visible').forEach(function(form) {
        form.classList.add('d-none');
        form.classList.remove('rename-form-visible');
        var titleEl = form.previousElementSibling;
        if (titleEl) titleEl.classList.remove('d-none');
    });
    var form = document.getElementById('rename-form-' + sid);
    document.getElementById('title-' + sid).classList.add('d-none');
    form.classList.remove('d-none');
    form.classList.add('rename-form-visible');
    var input = form.querySelector('input[name="title"]');
    if (input) { input.focus(); input.select(); }
}

function hideRenameForm(sid) {
    var titleEl = document.getElementById('title-' + sid);
    if (titleEl) titleEl.classList.remove('d-none');
    var form = document.getElementById('rename-form-' + sid);
    if (form) {
        form.classList.add('d-none');
        form.classList.remove('rename-form-visible');
    }
}

// ── Session id ───────────────────────────────────────────────────────────────

function getSessionId() {
    return (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
}

// ── Mobile sidebar ─────────────────────────────────────────────────────────────

function toggleSidebar() { document.body.classList.toggle('sidebar-open'); }

document.addEventListener('click', function(e) {
    if (e.target.closest('.drawer-backdrop')) {
        document.body.classList.remove('sidebar-open');
    }
});

// ── Tool call accordion ────────────────────────────────────────────────────────

document.addEventListener('click', function(e) {
    var header = e.target.closest('.tc-head');
    if (!header) return;
    var card = header.closest('.tool-call');
    if (!card) return;
    document.querySelectorAll('.tool-call.open').forEach(function(other) {
        if (other !== card) other.classList.remove('open');
    });
    card.classList.toggle('open');
});

// ── Chat header "more" popover (thinking effort, real browser toggle) ──────────
// Tucked behind one icon button instead of always-visible pills -- these
// are changed rarely, unlike the mode pill (safety tier), which stays in
// the header at all times. See Apple HIG's progressive-disclosure
// principle: common path visible, advanced options one level deeper.

function toggleHeaderMore() {
    var p = document.getElementById('header-more-panel');
    if (p) p.classList.toggle('open');
}

document.addEventListener('click', function(e) {
    var panel = document.getElementById('header-more-panel');
    if (!panel || !panel.classList.contains('open')) return;
    if (e.target.closest('.header-more-wrap')) return;
    panel.classList.remove('open');
});

// ── Browser panel ─────────────────────────────────────────────────────────────

var _browserWs = null;

function toggleBrowserPanel() {
    var panel = document.getElementById('browser-panel');
    if (!panel) return;
    var opening = panel.classList.contains('d-none');
    panel.classList.toggle('d-none');
    if (opening && !_browserWs) connectBrowserStream();
}

function connectBrowserStream() {
    var sessionId = getSessionId();
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    _browserWs = new WebSocket(proto + '//' + location.host + '/browser/ws?session=' + sessionId);
    _browserWs.binaryType = 'blob';
    var img = document.getElementById('browser-frame');
    var status = document.getElementById('browser-conn-status');
    _browserWs.onopen = function() { if (status) status.textContent = 'connected'; };
    _browserWs.onclose = function() { if (status) status.textContent = 'disconnected'; _browserWs = null; };
    _browserWs.onerror = function() { if (status) status.textContent = 'error'; };
    _browserWs.onmessage = function(evt) {
        if (!img) return;
        if (evt.data instanceof Blob) {
            var url = URL.createObjectURL(evt.data);
            img.src = url;
            img.onload = function() { URL.revokeObjectURL(url); };
        } else {
            try {
                var msg = JSON.parse(evt.data);
                if (msg.error && status) { status.textContent = msg.error; return; }
                var b64 = msg.data || msg.frame || msg.image;
                if (b64) img.src = 'data:image/jpeg;base64,' + b64;
            } catch (e) { /* not JSON, ignore */ }
        }
    };
}

function browserTakeControl() {
    var sessionId = getSessionId();
    var img = document.getElementById('browser-frame');
    if (img) img.classList.add('controllable');
    htmx.ajax('POST', '/browser/take-control', {
        values: { session_id: sessionId },
        target: '#browser-control-badge',
        swap: 'innerHTML'
    });
}

function browserReturnControl() {
    var sessionId = getSessionId();
    var img = document.getElementById('browser-frame');
    if (img) img.classList.remove('controllable');
    htmx.ajax('POST', '/browser/return-control', {
        values: { session_id: sessionId },
        target: '#browser-control-badge',
        swap: 'innerHTML'
    });
}

// Click-to-click on the browser frame (human-in-the-loop input routing)
document.addEventListener('click', function(e) {
    var img = e.target.closest('#browser-frame.controllable');
    if (!img) return;
    var rect = img.getBoundingClientRect();
    var sessionId = getSessionId();
    var x = (e.clientX - rect.left) * (img.naturalWidth ? img.naturalWidth / rect.width : 1);
    var y = (e.clientY - rect.top) * (img.naturalHeight ? img.naturalHeight / rect.height : 1);
    fetch('/browser/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, type: 'click', x: x, y: y })
    });
});

// Keyboard input routing
document.addEventListener('keydown', function(e) {
    var img = document.getElementById('browser-frame');
    if (!img || !img.classList.contains('controllable')) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    var sessionId = getSessionId();
    e.preventDefault();
    fetch('/browser/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, type: 'key', key: e.key })
    });
});

// ── Run state (single source of truth, driven by /chat/status) ────────────────
// The #chat-status div polls /chat/status every 3s; the response OOB-swaps
// #run-state with data-running/data-stream-id. Everything that depends on
// "is a run active right now" -- the stop button, SSE reconnect -- reacts to
// that one element instead of tracking SSE open/close events directly. This
// is what makes reload and hx-boost navigation agree: both render the same
// shell with the same poll div, so both converge on the same state instead
// of one path resuming a stream and the other never trying to.

// htmx polling doesn't wait for one request to finish before firing the
// next, so two /chat/status responses can land close together. Without this
// guard, both would pass the "already connected?" check before the first
// one's fetch().then() actually inserts the reconnect div -- a classic
// check-then-async-act race that duplicated the SSE connection in testing.
// Set synchronously, before the fetch, so a near-simultaneous second call
// sees it immediately.
var _reconnecting = {};

document.addEventListener('htmx:oobAfterSwap', function(evt) {
    var el = evt.detail && evt.detail.target;
    if (!el || el.id !== 'run-state') return;

    var running = el.getAttribute('data-running') === 'true';
    var streamId = el.getAttribute('data-stream-id') || '';

    var btn = document.getElementById('header-stop-btn');
    if (btn) btn.style.display = running ? '' : 'none';

    if (!running || !streamId || _reconnecting[streamId]) return;
    var already = document.querySelector('[sse-connect*="stream_id=' + streamId + '"]');
    if (already) return;

    // A run is active but this tab has no SSE connection to it yet (e.g. a
    // reload landed after the run started, or hx-boost navigated back into
    // a session with a run still going). Fetch the same SSE-connect fragment
    // chat_send builds and append it INSIDE .messages-list -- same target
    // chat_send's own hx-target=".messages-list" hx-swap="beforeend" uses --
    // so tool cards streamed in after a reconnect get the same layout/quote
    // styling as ones appended by a normal send. Appending it as a sibling
    // after .messages-list instead used to leave reconnected tool cards
    // rendered outside that container, visibly unindented/misaligned.
    var container = document.querySelector('.messages-list');
    if (!container) return;
    _reconnecting[streamId] = true;
    fetch('/chat/reconnect?stream_id=' + encodeURIComponent(streamId))
        .then(function(r) { return r.text(); })
        .then(function(html) {
            var wrap = document.createElement('div');
            wrap.innerHTML = html.trim();
            var div = wrap.firstElementChild;
            if (!div) return;
            container.appendChild(div);
            htmx.process(div);
        })
        .finally(function() { delete _reconnecting[streamId]; });
});

// ── Auto-scroll chat to bottom ─────────────────────────────────────────────

function _scrollMessagesToBottom(el) {
    el.scrollTop = el.scrollHeight;
}

// Opening a chat -- full page load or an hx-boost nav into <main> -- should
// land at the bottom of the conversation. htmx:load fires for both cases
// (see the monaco eager-mount comment below), so one handler covers them.
document.body.addEventListener('htmx:load', function(e) {
    var messages = e.target.id === 'messages' ? e.target :
        (e.target.querySelector && e.target.querySelector('#messages'));
    if (messages) _scrollMessagesToBottom(messages);
});

// Content appended into an open chat (a sent message, a streamed tool card,
// an SSE reconnect) should keep the view pinned to the bottom too -- but
// only if the user hasn't scrolled up to read earlier history.
document.body.addEventListener('htmx:afterSwap', function(e) {
    var messages = document.getElementById('messages');
    if (!messages || !messages.contains(e.target)) return;
    var nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 150;
    if (nearBottom) _scrollMessagesToBottom(messages);
});

// ── Vault secret reveal toggle ──────────────────────────────────────────────

// The eye button cycles hidden dots <-> the partial-mask+"Show all" fragment
// fetched from the server, caching that fragment so repeat clicks don't hit
// the network. State lives on the span's data-state attribute (not just
// "was this ever revealed") because the inline "Show all" button mutates it
// to 'full' out from under us -- without that, pressing the eye after "Show
// all" would just silently re-render the same fragment again instead of
// hiding the now-fully-revealed value.
function vaultToggleReveal(btn) {
    var name = btn.getAttribute('data-vault-name');
    var span = document.getElementById('vault-val-' + name);
    if (!span) return;
    var state = span.getAttribute('data-state') || 'hidden';
    if (state === 'hidden') {
        var cached = span.getAttribute('data-partial-html');
        if (cached) {
            span.innerHTML = cached;
            span.setAttribute('data-state', 'partial');
            return;
        }
        fetch('/settings/vault/' + encodeURIComponent(name))
            .then(function(r) { return r.text(); })
            .then(function(html) {
                span.innerHTML = html;
                span.setAttribute('data-partial-html', html);
                span.setAttribute('data-state', 'partial');
            });
    } else {
        span.textContent = '••••••••';
        span.setAttribute('data-state', 'hidden');
    }
}

// Reads the full value back out of a data attribute rather than being
// generated as a JS string literal per-secret -- a secret value containing
// a quote would otherwise break out of an inline onclick's JS context.
function vaultShowAll(btn) {
    var code = btn.previousElementSibling;
    var span = btn.parentElement;
    code.textContent = code.getAttribute('data-full');
    span.setAttribute('data-state', 'full');
    btn.remove();
}

// ── Steering / agent status bar ───────────────────────────────────────────────

// Stop the running agent for this session
function stopAgent() {
    var sessionId = getSessionId();
    fetch('/chat/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'session_id=' + encodeURIComponent(sessionId)
    });
}

// ── Attachments ──────────────────────────────────────────────────────────────

function updateAttachHint(selectEl) {
    var opt = selectEl.options[selectEl.selectedIndex];
    var btn = document.querySelector('.btn-attach');
    if (!btn || !opt) return;
    btn.title = opt.dataset.vision === '1'
        ? 'Attach a file'
        : 'Attach a file (images need a vision-capable model to be seen)';
}

function _uploadFile(file) {
    var body = new FormData();
    body.append('file', file);
    fetch('/chat/upload', { method: 'POST', body: body })
        .then(function(r) { return r.text(); })
        .then(function(html) {
            var container = document.getElementById('pending-attachments');
            if (!container) return;
            var wrap = document.createElement('div');
            wrap.innerHTML = html.trim();
            while (wrap.firstChild) {
                var node = wrap.firstChild;
                container.appendChild(node);
                if (node.nodeType === 1) htmx.process(node);
            }
        });
}

// Drag-and-drop onto the composer -- same _uploadFile() path as the
// paperclip button and paste, so a dropped file goes through the same
// vision-gating and chip rendering regardless of how it got attached.
document.addEventListener('dragover', function(e) {
    if (!e.target.closest('.chat-input')) return;
    e.preventDefault();
});
document.addEventListener('drop', function(e) {
    var dropZone = e.target.closest('.chat-input');
    if (!dropZone || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    for (var i = 0; i < e.dataTransfer.files.length; i++) _uploadFile(e.dataTransfer.files[i]);
});

// Clipboard paste of an image (e.g. a screenshot) into the message box.
document.addEventListener('paste', function(e) {
    if (!e.target.closest('.input-row')) return;
    if (!e.clipboardData || !e.clipboardData.items) return;
    for (var i = 0; i < e.clipboardData.items.length; i++) {
        var item = e.clipboardData.items[i];
        if (item.kind === 'file') {
            var file = item.getAsFile();
            if (file) { e.preventDefault(); _uploadFile(file); }
        }
    }
});

// Memory page: table multi-select + bulk delete (shared by sessions and
// facts, keyed by a "prefix" -- e.g. updateBulkBar('sessions') expects
// .session-select checkboxes, #sessions-bulk-bar, #sessions-selected-count,
// #sessions-select-all; updateBulkBar('fact') the same with "fact-select"
// etc. One implementation instead of a near-duplicate per table.
function updateBulkBar(prefix) {
    var checked = document.querySelectorAll('.' + prefix + '-select:checked');
    var bar = document.getElementById(prefix + '-bulk-bar');
    var count = document.getElementById(prefix + '-selected-count');
    if (!bar || !count) return;
    if (checked.length > 0) {
        bar.style.display = 'flex';
        count.textContent = checked.length + ' selected';
    } else {
        bar.style.display = 'none';
    }
    var all = document.getElementById(prefix + '-select-all');
    var total = document.querySelectorAll('.' + prefix + '-select').length;
    if (all) all.checked = total > 0 && checked.length === total;
}
function toggleAllRows(prefix, master) {
    document.querySelectorAll('.' + prefix + '-select').forEach(function(cb) { cb.checked = master.checked; });
    updateBulkBar(prefix);
}
function toggleRename(sessionId) {
    var view = document.getElementById('title-view-' + sessionId);
    var edit = document.getElementById('title-edit-' + sessionId);
    if (!view || !edit) return;
    var editing = edit.style.display !== 'none';
    view.style.display = editing ? '' : 'none';
    edit.style.display = editing ? 'none' : 'flex';
    if (!editing) edit.querySelector('input[name=title]').focus();
}

// ── Monaco (skills.py review/edit) ──────────────────────────────────────────
// Vendored at static/vendor/monaco-editor -- its ~5MB bundle is only fetched
// the first time a .monaco-mount is actually mounted (not on page load), and
// the browser caches it after that. A <textarea> is the real source of
// truth for every mount: read-only ones just display it; editable ones
// (data-eager, has a name= so it's an actual <form> field) get every
// keystroke written back into it via onDidChangeModelContent, so the
// textarea is what a submit actually sends -- Monaco never becomes a second
// source of truth the server has to reconcile.
var _monacoReady = null;
function _loadMonaco() {
    if (!_monacoReady) _monacoReady = new Promise(function(resolve) {
        var s = document.createElement('script');
        s.src = '/static/vendor/monaco-editor/min/vs/loader.js';
        s.onload = function() {
            require.config({ paths: { vs: '/static/vendor/monaco-editor/min/vs' } });
            require(['vs/editor/editor.main'], resolve);
        };
        document.head.appendChild(s);
    });
    return _monacoReady;
}

function mountMonaco(mount) {
    if (mount.dataset.mounted) return;
    mount.dataset.mounted = '1';
    var src = mount.querySelector('.monaco-src');
    var modified = mount.querySelector('.monaco-modified');
    var target = document.createElement('div');
    target.style.height = src.style.height;
    mount.appendChild(target);
    _loadMonaco().then(function() {
        src.style.display = 'none';
        if (modified) {
            modified.style.display = 'none';
            var diffEd = monaco.editor.createDiffEditor(target, {
                readOnly: true, automaticLayout: true, theme: 'vs-dark', renderSideBySide: false
            });
            diffEd.setModel({
                original: monaco.editor.createModel(src.value, mount.dataset.lang),
                modified: monaco.editor.createModel(modified.value, mount.dataset.lang)
            });
        } else {
            var ed = monaco.editor.create(target, {
                value: src.value, language: mount.dataset.lang, readOnly: mount.dataset.readonly === 'true',
                automaticLayout: true, theme: 'vs-dark', minimap: { enabled: false }
            });
            ed.onDidChangeModelContent(function() { src.value = ed.getValue(); });
        }
    });
}

// Lazy panels (review diffs/source behind an accordion <details>): mount
// only once actually opened, so viewing a proposal without expanding a file
// never fetches Monaco at all.
document.addEventListener('toggle', function(e) {
    if (e.target.tagName !== 'DETAILS' || !e.target.open) return;
    var mount = e.target.querySelector('.monaco-mount');
    if (mount) mountMonaco(mount);
}, true);

// Eager mounts (edit forms): mount as soon as they land in the DOM, on
// initial page load or after an htmx swap alike -- htmx:load covers both.
document.body.addEventListener('htmx:load', function(e) {
    e.target.querySelectorAll('.monaco-mount[data-eager]').forEach(mountMonaco);
});
