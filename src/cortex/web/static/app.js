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

function closeInstallModal() {
    var m = document.getElementById('install-modal');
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
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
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
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    var img = document.getElementById('browser-frame');
    if (img) img.classList.add('controllable');
    htmx.ajax('POST', '/browser/take-control', {
        values: { session_id: sessionId },
        target: '#browser-control-badge',
        swap: 'innerHTML'
    });
}

function browserReturnControl() {
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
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
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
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
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    e.preventDefault();
    fetch('/browser/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, type: 'key', key: e.key })
    });
});

// ── SSE live updates ──────────────────────────────────────────────────────────

// htmx SSE extension dispatches htmx:sseSwap for every incoming SSE event.
// We use this to handle session_renamed and other live DOM updates.
document.body.addEventListener('htmx:sseSwap', function(evt) {
    var detail = evt.detail || {};
    var eventName = detail.name || '';
    var data = detail.data || '';
    if (eventName === 'session_renamed') {
        // Update sidebar item title
        var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
        var sessionItem = document.getElementById('session-' + sessionId);
        if (sessionItem) {
            var titleEl = sessionItem.querySelector('.title');
            if (titleEl) titleEl.textContent = data;
        }
        // Update chat header title
        var sessName = document.querySelector('.sess-name');
        if (sessName) sessName.textContent = data;
    } else if (eventName === 'tool_start') {
        // Agent started — show the stop button in the header
        var stopBtn = document.getElementById('header-stop-btn');
        if (stopBtn) stopBtn.style.display = '';
    } else if (eventName === 'done') {
        // Agent finished — hide the stop button; the SSE div is also
        // replaced by outerHTML swap so the SSE connection closes.
        var stopBtn = document.getElementById('header-stop-btn');
        if (stopBtn) stopBtn.style.display = 'none';
    }
});

// ── Steering / agent status bar ───────────────────────────────────────────────

// Stop the running agent for this session
function stopAgent() {
    var sessionId = (document.cookie.match(/session_id=([^;]+)/) || [])[1] || 'default';
    fetch('/chat/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'session_id=' + encodeURIComponent(sessionId)
    });
}
