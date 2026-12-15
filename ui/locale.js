// Texts of the app (locales/<language>.json), handed over by client/main.lua. app.js starts when they are here.
(() => {
    let texts = {}, rules = new Intl.PluralRules('en');
    const fill = (text, args) => { let i = 0; return String(text).replace(/%s/g, () => args[i++] ?? ''); };

    const Locale = window.Locale = {
        tag: 'en-GB',
        /** tr('pay_amount', '$50') */
        tr: (key, ...args) => fill(texts[key] ?? key, args),
        /** a text that depends on a number: { one, few, many, other } in the file */
        n(key, count) {
            const forms = texts[key];
            return fill(forms?.[rules.select(count)] ?? forms?.other ?? key, [count]);
        },
    };

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    Locale.ready = (async () => {
        for (;;) {
            // the phone needs a moment after load before we can talk to the client
            const r = window.Phone.ready() ? await window.Phone.post('locale', {}).catch(() => null) : null;
            if (r?.texts) {
                texts = r.texts;
                Locale.tag = r.tag;
                try { rules = new Intl.PluralRules(r.tag); } catch { Locale.tag = 'en-GB'; }
                document.documentElement.lang = r.lang;
                return;
            }
            await wait(150);
        }
    })();

    // Escape closes the phone, as everywhere else on it; the phone does not hear keys pressed inside an app
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || e.repeat || !window.Phone.ready()) return;
        e.preventDefault();
        document.activeElement?.blur(); // tells the phone that typing is over
        window.Phone.post('close', {}).catch(() => {});
    }, true);
})();
