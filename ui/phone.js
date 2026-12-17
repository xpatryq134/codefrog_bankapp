// Phone bridge for the UI. Everything phone-specific in the app goes through window.Phone.
// lb-phone:    injects fetchNui and components, posts 'componentsLoaded', messages are { action, data }.
// sd-phone:    same globals through its SDK (index.html), messages come through useNuiEvent.
// 17mov_Phone: nothing injected, calls window.LoadRoot() when ready, messages are { action, payload }.
// yseries:     nothing injected, messages are { action, data }, settings come from the yseries resource.
// Without fetchNui the app posts to its own NUI callbacks directly.
(() => {
    const loadedAt = Date.now();
    let mov = false, ys = false;

    // sizes are in rem; lb-phone/sd-phone set the root size (fixBlur), other phones get the same formula
    const fitRoot = () => { if (!document.documentElement.style.fontSize) document.documentElement.style.fontSize = 'calc((1vh + 1vw) * 1.214)'; };
    window.LoadRoot = () => { mov = true; fitRoot(); };
    setTimeout(fitRoot, 1500);

    const resource = () => location.hostname.replace(/^cfx-nui-/, '') || window.name || 'codefrog_bankapp';
    const nui = async (res, name, data) => {
        const r = await fetch(`https://${res}/${name}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=UTF-8' },
            body: JSON.stringify(data ?? {}),
        });
        return r.json();
    };
    const injected = () => typeof window.fetchNui === 'function';
    // no phone globals after a moment: talk to our resource directly
    const direct = () => !injected() && (mov || Date.now() - loadedAt > 1500);

    const isSd = () => typeof window.sdphone === 'object' && window.sdphone !== null && typeof window.useNuiEvent === 'function';
    const has = (name) => {
        try {
            if (typeof window.componentsSupports === 'function') return !!window.componentsSupports(name);
            return typeof window[name] === 'function';
        } catch { return false; }
    };
    const lbPicker = () => { try { return typeof components !== 'undefined' && typeof components.setContactSelector === 'function'; } catch { return false; } };
    const numberOf = (c) => {
        const n = typeof c === 'object' && c !== null ? (c.number ?? c.phoneNumber ?? c.phone_number ?? c.phone) : c;
        return n != null && n !== '' ? String(n) : null;
    };

    // yseries: light/dark from its settings, no change event so it is checked now and then
    const ysSettings = async () => {
        if (injected() || mov) return;
        try {
            const s = await nui('yseries', 'main:get-settings');
            ys = true;
            const theme = s?.theme ?? s?.data?.theme;
            if ((theme === 'light' || theme === 'dark') && document.body.dataset.theme !== theme) document.body.dataset.theme = theme;
        } catch { /* not yseries */ }
    };
    setTimeout(function check() {
        if (injected() || mov) return;
        ysSettings().finally(() => { if (ys) setTimeout(check, 5000); });
    }, 1600);

    // yseries: keys go to the game unless the app says the player is typing
    const typingField = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    document.addEventListener('focusin', (e) => { if (ys && typingField(e.target)) nui(resource(), 'keepInput', { on: false }).catch(() => {}); });
    document.addEventListener('focusout', (e) => { if (ys && typingField(e.target)) nui(resource(), 'keepInput', { on: true }).catch(() => {}); });

    // 17mov home bar calls these on the app window: any route but '/' gets a Navigate (= one step back) instead of closing the app
    let backFn = null;
    window.__dispatchAction = (action) => {
        if (action === 'GetCurrentRoute') return backFn && backFn(true) ? '/app/back' : '/';
        if (action === 'Navigate') { if (backFn) backFn(false); return true; }
        return null;
    };

    window.Phone = {
        // fn(dry): returns true if the app has somewhere to go back to, steps back when dry is false
        onBack: (fn) => { backFn = fn; },
        ready: () => injected() || direct(),
        post: (name, data) => (injected() ? window.fetchNui(name, data) : nui(resource(), name, data)),

        canPickContact: () => (isSd() && has('contactSelector')) || lbPicker() || (mov && typeof window.openContactPicker === 'function'),
        pickContact(cb) {
            const done = (c) => { const n = numberOf(c); if (n) cb(n); };
            if (isSd() && has('contactSelector')) return window.contactSelector(done);
            if (!lbPicker() && typeof window.openContactPicker === 'function') return window.openContactPicker(done);
            components.setContactSelector({ onSelect: done });
        },

        // light/dark is kept in body[data-theme]
        mode: () => document.body.dataset.theme || null,
        onMode: (fn) => new MutationObserver(fn).observe(document.body, { attributes: true, attributeFilter: ['data-theme'] }),

        isReadyMessage: (data) => data === 'componentsLoaded',

        /** fn(action, data) for messages sent from Lua */
        onMessage(actions, fn) {
            let sd = false;
            const hookSd = () => {
                if (sd || !isSd()) return;
                sd = true;
                for (const a of actions) window.useNuiEvent(a, (data) => fn(a, data));
            };
            hookSd();
            const t = setInterval(hookSd, 250);
            setTimeout(() => clearInterval(t), 10000);
            window.addEventListener('message', (e) => {
                const d = e.data;
                if (!sd && d && typeof d === 'object' && actions.includes(d.action)) fn(d.action, 'payload' in d ? d.payload : d.data);
            });
        },
    };
})();
