export function connectEmberModule(timeoutMs = 8000) {
    if (window.parent === window)
        return Promise.reject(Error('Open this game as an Ember module'));
    return new Promise((resolve, reject) => {
        const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4)), v => v.toString(16)).join('');
        // An iframe's own service-worker reload can replace referrer with its own URL.
        const target = (() => { try {
            const ancestor = location.ancestorOrigins?.[0];
            if (ancestor)
                return new URL(ancestor).origin;
            const origin = new URL(document.referrer).origin;
            return origin === location.origin ? '*' : origin;
        }
        catch {
            return '*';
        } })();
        const announce = () => window.parent.postMessage({ scope: 'ember.remote-play', version: 1, type: 'ready', nonce }, target);
        const timer = setTimeout(() => { cleanup(); reject(Error('Ember remote-play API is unavailable')); }, timeoutMs), retry = setInterval(announce, 250);
        function cleanup() { clearTimeout(timer); clearInterval(retry); window.removeEventListener('message', receive); }
        function receive(event) { if (event.source !== window.parent || target !== '*' && event.origin !== target || event.data?.scope !== 'ember.remote-play' || event.data?.version !== 1 || event.data?.type !== 'connected' || event.data.nonce !== nonce || !event.ports[0])
            return; cleanup(); resolve(session(event.ports[0])); }
        window.addEventListener('message', receive);
        announce();
    });
}
function session(port) {
    let serial = 0, closed = false;
    const pending = new Map(), listeners = new Set();
    port.onmessage = ({ data: m }) => { if (m.type === 'response') {
        const job = pending.get(m.id);
        if (job) {
            clearTimeout(job.timer);
            pending.delete(m.id);
            if (m.error)
                job.reject(Error(m.error));
            else
                job.resolve(m.value);
        }
    }
    else if (m.type === 'event')
        for (const fn of listeners)
            fn(m.event); };
    port.start();
    function request(method, params) { if (closed)
        return Promise.reject(Error('Module disconnected')); return new Promise((resolve, reject) => { const id = String(++serial), timer = setTimeout(() => { pending.delete(id); reject(Error('Ember request timed out')); }, method === 'files:upload' ? 130000 : (method === 'open' || method === 'open-local' || method === 'join') ? 20000 : 12000); pending.set(id, { resolve, reject, timer }); port.postMessage({ id, method, params }); }); }
    const files = { upload: (file, name) => request('files:upload', { file, name: name ?? (file instanceof File ? file.name : 'shared-file') }) };
    const input = {
        get: () => request('input:get'),
        open: () => request('input:open'),
    };
    const sensors = {
        start: (options = { orientation: true }) => request('sensors:start', options),
        stop: () => request('sensors:stop'),
    };
    const qr = { svg: (content, options = {}) => request('qr:svg', { ...options, content }) };
    const toast = { show: (message, options = {}) => request('toast:show', { ...options, message }), remove: () => request('toast:remove') };
    const notify = (title, options = {}) => request('notify', { ...options, title });
    const screen = { keepAwake: (enabled) => request('screen:keep-awake', { enabled }) };
    return { request, files, capabilities: () => request('capabilities'), input, sensors, qr, toast, notify, screen, vibrate: (pattern) => request('vibrate', { pattern }), chat: { open: () => request('chat:open'), publish: (message) => request('chat:publish', { message }) }, onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }, send(to, data) { if (closed)
            return false; port.postMessage({ id: 'send-' + (++serial), method: 'send', params: { to, data } }); return true; }, dispose() { if (closed)
            return; port.postMessage({ id: 'screen-' + (++serial), method: 'screen:keep-awake', params: { enabled: false } }); port.postMessage({ id: 'notices-' + (++serial), method: 'notices:clear' }); port.postMessage({ id: 'close-' + (++serial), method: 'close' }); closed = true; port.close(); for (const job of pending.values()) {
            clearTimeout(job.timer);
            job.reject(Error('Module disconnected'));
        } pending.clear(); listeners.clear(); } };
}
