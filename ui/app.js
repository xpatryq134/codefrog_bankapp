// The app itself. It only shows what the server answers and sends what the player typed; every rule is checked there.
Locale.ready.then(() => {
    const { tr } = Locale;
    const $ = (sel, root = document) => root.querySelector(sel);
    const app = $('#app');
    app.innerHTML = '<div id="view"></div><div id="sheets"></div><div id="toasts"></div>';
    const view = $('#view'), sheets = $('#sheets'), toasts = $('#toasts');

    // ---------------------------------------------------------------- helpers
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const arr = (v) => Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []; // an empty Lua table may arrive as {}
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const newOp = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const digits = (v) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 10);
    const toInt = (v) => Number(digits(v)) || 0;
    const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
    const plain = (v) => String(v ?? '').replace(/[^\da-z]/gi, '').toUpperCase();

    const OFFLINE = { ok: false, code: 'offline', message: tr('no_connection_to_the_bank') };
    async function api(name, data = {}) {
        try {
            const r = await window.Phone.post('api', { name, data });
            return r && typeof r === 'object' ? r : OFFLINE;
        } catch { return OFFLINE; }
    }

    const group = (n, max = 0) => {
        const opt = { maximumFractionDigits: max, useGrouping: true };
        try { return new Intl.NumberFormat(S.home?.currency?.locale || Locale.tag, opt).format(n); } catch { return new Intl.NumberFormat(Locale.tag, opt).format(n); }
    };
    const withSymbol = (text) => {
        const c = S.home?.currency || { symbol: '$' };
        return c.suffix ? `${text} ${c.symbol}` : `${c.symbol}${text}`;
    };
    const money = (n) => (n < 0 ? '−' : '') + withSymbol(group(Math.abs(Number(n) || 0)));
    const signed = (n, incoming) => (incoming ? '+' : '−') + withSymbol(group(Math.abs(Number(n) || 0)));
    const short = (n) => {
        const a = Math.abs(n), sign = n < 0 ? '−' : '';
        return sign + withSymbol(a >= 1e6 ? `${group(a / 1e6, 1)}${tr('million')}` : a >= 1e4 ? `${group(a / 1e3, a < 1e5 ? 1 : 0)}${tr('thousand')}` : group(a));
    };
    const fmt = (opt) => { const f = new Intl.DateTimeFormat(Locale.tag, opt); return (at) => f.format(new Date(at * 1000)); };
    const time = fmt({ hour: '2-digit', minute: '2-digit' });
    const dayMonth = fmt({ day: 'numeric', month: 'short' });
    const fullDay = fmt({ day: 'numeric', month: 'long', year: 'numeric' });
    const dateTime = (at) => at ? `${fullDay(at)}, ${time(at)}` : '';
    const dayName = (at) => {
        const d = new Date(at * 1000), now = new Date(), start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
        const diff = Math.round((start(now) - start(d)) / 864e5);
        return diff === 0 ? tr('today') : diff === 1 ? tr('yesterday') : fullDay(at);
    };
    const accNumber = (n) => n ? String(n) : '';

    // ---------------------------------------------------------------- state
    const S = {
        home: null, homeErr: null, stack: [{ name: 'home' }], acc: 'personal', sheet: null,
        slots: {}, // everything read from the server: name -> { key, data, err, loading }
        hist: { group: '', search: '', from: '', to: '', dates: false },
        stat: { range: '7d' },
        pay: { mode: 'send', from: 'personal', firm: null, to: null, amount: '', note: '' },
        bills: { tab: 'open' },
    };
    const cur = () => S.stack[S.stack.length - 1];
    const accounts = () => arr(S.home?.accounts);
    const account = (id) => accounts().find((a) => a.id === id);
    const picked = () => account(S.acc) || accounts()[0];

    const TYPE = { personal: tr('personal'), shared: tr('shared'), society: tr('company'), savings: tr('savings'), business: tr('business') };
    const TYPE_ICON = { personal: 'user', shared: 'users', society: 'building', savings: 'piggy', business: 'building' };
    const ROLE = { owner: tr('owner'), boss: tr('boss'), member: tr('member') };

    // ---------------------------------------------------------------- reading from the server
    let seq = 0;
    /** Keeps the answer in S.slots[slot]. With `quiet` the old data stays on the screen while the new is read. */
    async function load(slot, key, name, data, quiet) {
        const old = S.slots[slot];
        const same = old && old.key === key;
        const id = ++seq;
        const next = S.slots[slot] = { key, id, loading: true, data: same && quiet ? old.data : null, err: null };
        const r = await api(name, data);
        if (S.slots[slot] !== next) return; // something newer was asked for
        next.loading = false;
        if (r.ok) next.data = r;
        else if (!(quiet && next.data)) next.err = r.message || tr('could_not_load_the_data');
        render(true);
    }
    /** Reads once per key; a view may call it on every draw. */
    function need(slot, key, name, data) {
        if (S.slots[slot]?.key !== key) load(slot, key, name, data);
        return S.slots[slot];
    }
    async function loadHome() {
        const r = await api('home');
        if (r.ok) {
            S.home = r; S.homeErr = null;
            if (!account(S.acc)) S.acc = 'personal';
            if (!account(S.pay.from)) S.pay.from = 'personal';
        } else if (!S.home) S.homeErr = r.message;
        render(true);
        return r.ok;
    }

    const histKey = () => JSON.stringify([S.acc, S.hist.group, S.hist.search, S.hist.from, S.hist.to]);
    const histArgs = (page = 1) => ({ account: S.acc, page, group: S.hist.group, search: S.hist.search, from: S.hist.from, to: S.hist.to });
    const REFRESH = {
        home: () => [['recent', S.acc, 'history', { account: S.acc, page: 1 }], ['stats', S.acc + '7d', 'stats', { account: S.acc, range: '7d' }]],
        history: () => [['hist', histKey(), 'history', histArgs()]],
        stats: () => [['stats', S.acc + S.stat.range, 'stats', { account: S.acc, range: S.stat.range }]],
        bills: () => [['bills', S.bills.tab, 'bills', { tab: S.bills.tab }]],
        loans: () => [['loans', 'loans', 'loans', {}]],
        account: () => account(cur().id)?.canManage ? [['members', cur().id, 'members', { account: cur().id }]] : [],
    };
    let refreshTimer;
    /** After a change in the bank; many changes at once are one refresh. */
    function refresh(delay = 350) {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            loadHome();
            const now = (REFRESH[cur().name]?.() || []);
            const shown = now.map((x) => x[0]);
            for (const k of Object.keys(S.slots)) if (!shown.includes(k)) delete S.slots[k];
            for (const args of now) load(...args, true);
        }, delay);
    }

    // ---------------------------------------------------------------- pieces
    const btn = (label, act, cls = 'primary', attrs = '') => `<button class="btn ${cls}" data-act="${act}" ${attrs}>${label}</button>`;
    const empty = (ico, title, text = '', extra = '') => `<div class="empty">${icon(ico)}<b>${esc(title)}</b>${text ? `<p>${esc(text)}</p>` : ''}${extra}</div>`;
    const failed = (message, act = 'retry') => empty('warn', tr('something_went_wrong'), message, btn(`${icon('refresh', 's')}${tr(`try_again`)}`, act, 'plain small'));
    const skRows = (n = 4) => Array.from({ length: n }, () => `<div class="item"><div class="sk" style="width:2.35rem;height:2.35rem"></div><div class="grow"><div class="sk" style="width:55%;height:.85rem"></div><div class="sk" style="width:35%;height:.65rem;margin-top:.45rem"></div></div><div class="sk" style="width:4rem;height:.9rem"></div></div>`).join('');
    const note = (text, cls = '', ico = 'info') => `<div class="note ${cls}">${icon(ico)}<div class="grow">${text}</div></div>`;
    const seg = (act, items, on, cls = '') => `<div class="seg ${cls}" role="tablist">${items.map(([v, l]) => `<button role="tab" aria-selected="${v === on}" class="${v === on ? 'on' : ''}" data-act="${act}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;
    const chips = (act, items, on, cls = '') => `<div class="chips ${cls}">${items.map(([v, l]) => `<button class="chip ${v === on ? 'on' : ''}" data-act="${act}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;
    const row = (ico, title, desc, { act = '', attrs = '', right = '', cls = '' } = {}) => {
        const body = `<div class="dot ${cls}">${/^[a-z]+$/.test(ico) ? icon(ico) : esc(ico)}</div><div class="grow"><div class="t cut">${esc(title)}</div>${desc ? `<div class="d cut">${desc}</div>` : ''}</div>${right}`;
        return act ? `<button class="item" data-act="${act}" ${attrs}>${body}</button>` : `<div class="item">${body}</div>`;
    };
    const next = () => icon('right', 's');
    const sum = (pairs) => `<div class="sum">${pairs.filter((p) => p && p[1] !== undefined && p[1] !== null && p[1] !== '').map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
    const accPicker = (act, acc) => `<button class="box" data-act="${act}">${icon(TYPE_ICON[acc?.type] || 'card')}<div class="grow"><div class="cut" style="font-size:.92rem;font-weight:500">${esc(acc?.name || tr('choose_account'))}</div><div class="muted tnum" style="font-size:.78rem">${acc ? money(acc.balance) : ''}</div></div>${icon('drop', 's')}</button>`;

    const TX = {
        deposit: ['cash', tr('cash_deposit')], withdraw: ['cash', tr('cash_withdrawal')], transfer_in: ['down', tr('incoming_transfer')],
        transfer_out: ['up', tr('outgoing_transfer')], income: ['down', tr('incoming_payment')], expense: ['up', tr('expense')],
    };
    const txTitle = (t) => t.who || t.note || TX[t.type]?.[1] || tr('transaction');
    function txRow(t, i, list) {
        const [ico, label] = TX[t.type] || ['swap', tr('transaction')];
        return row(ico, txTitle(t), `${time(t.at)} · ${esc(t.who && t.note ? t.note : label)}`, {
            act: 'tx', attrs: `data-i="${i}" data-list="${list}"`, cls: t.incoming ? 'in' : 'out',
            right: `<div class="v tnum ${t.incoming ? 'pos' : ''}">${signed(t.amount, t.incoming)}</div>`,
        });
    }

    // ---------------------------------------------------------------- frame
    const NAV = [['home', 'home', tr('overview')], ['history', 'list', tr('history')], ['pay', 'send', tr('transfer')], ['bills', 'bill', tr('bills')], ['more', 'more', tr('more')]];
    const head = (title, sub = '', right = '') => `<header>${S.stack.length > 1 ? `<button class="iconbtn" data-act="back" aria-label="${tr(`back`)}" style="margin-left:-.6rem">${icon('left')}</button>` : ''}<div class="grow">${sub ? `<div class="sub cut">${esc(sub)}</div>` : ''}<h1 class="cut">${esc(title)}</h1></div>${right}</header>`;
    const nav = () => `<nav>${NAV.map(([v, ico, l]) => `<button class="${S.stack[0].name === v ? 'on' : ''}" data-act="tab" data-v="${v}">${icon(ico)}${l}${v === 'bills' && S.home?.openBills ? `<span class="badge">${S.home.openBills > 99 ? '99+' : S.home.openBills}</span>` : ''}</button>`).join('')}</nav>`;

    let dirty = false, drawn = null;
    const typing = () => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '') && view.contains(document.activeElement);

    /** quiet = new data only: the screen is left alone while the player types in it, and the scroll position stays */
    function render(quiet = false) {
        if (quiet && typing()) {
            dirty = true;
            if (cur().name === 'history') drawHistory();
            return;
        }
        dirty = false;
        if (typing()) document.activeElement.blur(); // the phone counts focused fields
        const same = drawn === cur();
        const main = $('main', view), top = same && main ? main.scrollTop : 0, left = same ? $('.accounts', view)?.scrollLeft || 0 : 0;

        if (!S.home) {
            view.innerHTML = `${head('Bank')}<main><div class="full-state">${S.homeErr ? failed(S.homeErr, 'retryHome') : `<div class="spin" role="status" aria-label="${tr(`loading`)}"></div>`}</div></main>`;
            drawn = null;
        } else {
            const v = VIEWS[cur().name]();
            view.innerHTML = `${head(v.title, v.sub, v.right)}<main>${v.body}</main>${nav()}`;
            $('main', view).scrollTop = top;
            const rail = $('.accounts', view);
            if (rail) {
                const card = $('.acct.on', rail);
                rail.scrollLeft = same ? left : card ? card.offsetLeft - (rail.clientWidth - card.offsetWidth) / 2 : 0;
                rail.addEventListener('scroll', onRail, { passive: true });
            }
            drawn = cur();
        }
        drawCharts(view);
        if (S.sheet && !S.sheet.input) drawSheet();
    }

    const go = (name, extra = {}) => { S.stack.push({ name, ...extra }); render(); };
    const tab = (name) => { S.stack = [{ name }]; render(); };
    const back = () => { if (S.stack.length > 1) S.stack.pop(); render(); };

    // swiping the account cards picks the one in the middle
    let railTimer;
    function onRail(e) {
        const rail = e.currentTarget;
        clearTimeout(railTimer);
        railTimer = setTimeout(() => {
            if (!rail.isConnected) return;
            const mid = rail.scrollLeft + rail.clientWidth / 2;
            let best, dist = Infinity;
            for (const c of rail.children) {
                const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid);
                if (d < dist) { dist = d; best = c; }
            }
            if (best && best.dataset.id !== S.acc) { S.acc = best.dataset.id; render(); }
        }, 160);
    }

    // ---------------------------------------------------------------- screens
    const VIEWS = {
        home() {
            const h = S.home, acc = picked(), f = h.features;
            const recent = need('recent', S.acc, 'history', { account: S.acc, page: 1 });
            const stats = need('stats', S.acc + '7d', 'stats', { account: S.acc, range: '7d' });
            const cards = accounts().map((a) => `<div class="acct ${a.id === acc.id ? 'on' : ''}" data-act="pickAcc" data-id="${esc(a.id)}">
                <div class="row"><span class="name cut grow">${esc(a.name)}</span>${a.frozen ? `<span class="tag bad">${icon('snow', 's')}${tr(`frozen_2`)}</span>` : `<span class="tag">${TYPE[a.type] || tr('account')}</span>`}</div>
                <div class="bal tnum cut">${money(a.balance)}</div>
                ${a.number ? `<button class="num tnum" data-act="copy" data-text="${esc(a.number)}" aria-label="${tr(`copy_account_number`)}">${esc(accNumber(a.number))}${icon('copy', 's')}</button>` : '<div class="num">&nbsp;</div>'}</div>`).join('');
            const actions = [['send', tr('send'), 'quickSend', false], f.requests ? ['ask', tr('request'), 'quickAsk', false] : ['copy', tr('number'), 'copyMine', !acc.number],
                ['chart', tr('insights'), 'stats', false], ['card', tr('account'), 'openAcc', false]];
            const d = stats.data, flow = arr(d?.flow);
            const list = arr(recent.data?.items).slice(0, 5);
            return {
                title: h.name, sub: tr('your_bank'), right: `<button class="iconbtn" data-act="refresh" aria-label="${tr(`refresh`)}">${icon('refresh')}</button>`,
                body: `<div class="accounts">${cards}</div>
                ${acc.frozen ? note(tr('this_account_is_frozen_money_can'), 'bad', 'snow') : ''}
                <div class="quick">${actions.map(([i, l, a, off]) => `<button data-act="${a}" ${off ? 'disabled' : ''}>${icon(i)}${l}</button>`).join('')}</div>
                ${h.openBills ? `<button class="note warn" data-act="tab" data-v="bills">${icon('bill')}<div class="grow">${Locale.n('payments_waiting', h.openBills)}</div>${next()}</button>` : ''}
                <div class="panel"><div class="head">${icon('chart', 's')}<span class="grow">${tr(`last_7_days`)}</span><button class="btn plain small" data-act="stats">${tr(`more`)}</button></div>
                ${stats.err ? failed(stats.err) : `<div class="body">${d ? `<div class="two" style="margin-bottom:.9rem"><div><div class="eyebrow">${tr(`money_in`)}</div><div class="tnum" style="font-size:1.1rem;font-weight:700;margin-top:.2rem">${money(d.income)}</div></div><div><div class="eyebrow">${tr(`money_out`)}</div><div class="tnum" style="font-size:1.1rem;font-weight:700;margin-top:.2rem">${money(d.expense)}</div></div></div>
                    ${chart('line', flow, '7d', 6.5)}` : '<div class="sk" style="height:11rem"></div>'}</div>`}</div>
                <div class="panel"><div class="head">${icon('list', 's')}<span class="grow">${tr(`recent_transactions`)}</span>${list.length ? `<button class="btn plain small" data-act="tab" data-v="history">${tr(`view_all`)}</button>` : ''}</div>
                ${recent.err ? failed(recent.err) : !recent.data ? skRows() : list.length ? list.map((t, i) => txRowDated(t, i, 'recent')).join('') : empty('list', tr('no_transactions_yet'), tr('money_going_in_and_out_of'))}</div>`,
            };
        },

        history() {
            const h = S.hist, acc = picked();
            return {
                title: tr('history'),
                right: `<button class="iconbtn" data-act="histDates" aria-label="${tr(`date_range`)}" style="${h.dates || h.from || h.to ? 'color:rgb(var(--accent-soft))' : ''}">${icon('filter')}</button>`,
                body: `${accPicker('histAcc', acc)}
                <label class="box">${icon('search')}<input data-in="search" maxlength="40" placeholder="${tr(`search_by_person_or_note`)}" value="${esc(h.search)}" autocomplete="off"></label>
                ${h.dates ? `<div class="two"><label class="field"><span class="lab">${tr(`from`)}</span><span class="box"><input type="date" data-in="from" value="${esc(h.from)}"></span></label><label class="field"><span class="lab">${tr(`to`)}</span><span class="box"><input type="date" data-in="to" value="${esc(h.to)}"></span></label></div>` : ''}
                ${chips('histGroup', [['', tr('all')], ['income', tr('money_in')], ['expense', tr('money_out')], ['transfer', tr('transfers')], ['cash', tr('cash')]], h.group)}
                <div id="hist" style="display:flex;flex-direction:column;gap:.9rem">${historyList()}</div>`,
            };
        },

        pay() {
            const p = S.pay, h = S.home, f = h.features, firms = arr(h.billing);
            const modes = [['send', tr('send')], f.requests && ['ask', tr('request')], firms.length && ['bill', tr('bill')]].filter(Boolean);
            if (!modes.some((m) => m[0] === p.mode)) p.mode = 'send';
            const firm = firms.find((x) => x.id === p.firm) || firms[0];
            const acc = account(p.from) || accounts()[0];
            const presets = p.mode === 'bill' ? arr(firm.presets) : [];
            const quick = p.mode === 'send' ? arr(h.amounts?.transfer) : arr(h.amounts?.bill);
            const known = p.to && p.to.number && !p.to.own && p.to.kind !== 'own' && !arr(h.contacts).some((c) => c.number === p.to.number);
            return {
                title: p.mode === 'send' ? tr('new_transfer') : p.mode === 'ask' ? tr('money_request') : tr('new_bill'),
                body: `${modes.length > 1 ? seg('payMode', modes, p.mode) : ''}
                ${p.mode === 'send' ? `<div class="field"><div class="lab">${tr(`from_account`)}</div>${accPicker('payFrom', acc)}</div>${!acc.canSend ? note(esc(cantSend(acc)), 'warn', 'warn') : ''}` : ''}
                ${p.mode === 'bill' ? `<div class="field"><div class="lab">${tr(`billed_by`)}</div><button class="box" data-act="payFirm" ${firms.length < 2 ? 'disabled style="opacity:1"' : ''}>${icon('building')}<span class="grow cut">${esc(firm.name)}</span>${firms.length > 1 ? icon('drop', 's') : ''}</button></div>` : ''}
                <div class="field"><div class="lab">${p.mode === 'ask' ? tr('request_from') : tr('recipient')}</div>
                ${p.to ? `<button class="box" data-act="payTo"><div class="dot acc">${p.to.type === 'personal' ? esc(initials(p.to.name)) : icon(TYPE_ICON[p.to.type] || 'card')}</div><div class="grow"><div class="cut" style="font-size:.92rem;font-weight:500">${esc(p.to.name)}</div><div class="muted tnum cut" style="font-size:.78rem">${esc(p.to.number || TYPE[p.to.type] || '')}</div></div>${icon('edit', 's')}</button>`
        : `<button class="box" data-act="payTo">${icon('user')}<span class="grow muted">${tr(`choose_recipient`)}</span>${icon('right', 's')}</button>`}
                ${known ? `<button class="chip" data-act="saveTo" style="align-self:flex-start">${icon('plus', 's')} ${tr(`save_to_contacts`)}</button>`.replace('class="chip"', 'class="btn plain small"') : ''}
                ${p.to?.offline && p.mode === 'send' ? note(tr('this_person_is_out_of_town'), 'warn', 'warn') : ''}</div>
                <div class="field"><div class="lab"><span>${tr(`amount`)}</span>${p.mode === 'send' ? `<span class="tnum">${tr('available', money(acc.balance))}</span>` : ''}</div>
                <label class="box amount">${h.currency.suffix ? '' : `<span class="cur">${esc(h.currency.symbol)}</span>`}<input data-in="amount" inputmode="numeric" placeholder="0" maxlength="14" value="${p.amount ? group(Number(p.amount)) : ''}" autocomplete="off" aria-label="${tr(`amount`)}">${h.currency.suffix ? `<span class="cur">${esc(h.currency.symbol)}</span>` : ''}</label>
                <div class="err" id="amount-err">${esc(amountError(true))}</div>
                ${presets.length ? `<div class="chips wrap">${presets.map((x, i) => `<button class="chip" data-act="preset" data-i="${i}">${esc(x.label)}${x.amount ? ` · ${money(x.amount)}` : ''}</button>`).join('')}</div>` : ''}
                ${quick.length ? `<div class="chips wrap">${quick.map((x) => `<button class="chip tnum" data-act="amount" data-v="${x}">${money(x)}</button>`).join('')}${p.mode === 'send' ? `<button class="chip" data-act="amountMax">${tr(`max`)}</button>` : ''}</div>` : ''}</div>
                <div class="field"><div class="lab">${tr(`note`)}</div><label class="box">${icon('edit')}<input data-in="note" maxlength="${h.noteLength || 100}" placeholder="${tr(`optional`)}" value="${esc(p.note)}" autocomplete="off"></label></div>
                ${btn(tr('continue'), 'payNext', 'primary full')}`,
            };
        },

        bills() {
            const t = S.bills.tab, s = need('bills', t, 'bills', { tab: t }), items = arr(s.data?.items), ongoing = arr(s.data?.ongoing);
            let body;
            if (s.err) body = `<div class="panel">${failed(s.err)}</div>`;
            else if (!s.data) body = `<div class="panel">${skRows(5)}</div>`;
            else if (t === 'open') {
                body = (items.length ? `<div class="panel">${items.map((b, i) => billRow(b, i)).join('')}</div>`
                    : ongoing.length ? '' : `<div class="panel">${empty('check', tr('all_paid_up'), tr('new_bills_and_money_requests_will'))}</div>`)
                    + (ongoing.length ? `<div class="panel"><div class="head">${icon('car', 's')}<span class="grow">${tr(`ongoing_payments`)}</span></div>${ongoing.map((o, i) => {
                        const paid = Number(o.progress?.paid) || 0, total = Number(o.progress?.total) || 0;
                        return `<button class="item" data-act="ongoing" data-i="${i}"><div class="grow"><div class="row" style="gap:.5rem"><span class="t cut">${esc(o.label)}</span>${o.warning ? `<span class="tag bad">${tr(`overdue`)}</span>` : ''}</div><div class="d cut">${esc(o.note || '')}${o.dueAt ? `${o.note ? ' · ' : ''}${tr('due_by', dayMonth(o.dueAt))}` : ''}</div>${total ? `<div class="meter" style="margin-top:.5rem"><i style="width:${Math.min(100, paid / total * 100)}%"></i></div>` : ''}</div>${o.amount ? `<div class="v tnum">${money(o.amount)}</div>` : ''}</button>`;
                    }).join('')}</div>` : '');
            } else if (!items.length) body = `<div class="panel">${t === 'sent' ? empty('send', tr('nothing_sent_yet'), tr('bills_and_requests_sent_from_your')) : empty('list', tr('no_history_yet'), tr('paid_and_closed_bills_will_show'))}</div>`;
            else body = `<div class="panel">${items.map((b, i) => billRow(b, i)).join('')}</div>`;
            const can = S.home.features.requests || arr(S.home.billing).length;
            return {
                title: tr('bills'), right: can ? `<button class="iconbtn" data-act="newBill" aria-label="${tr(`new_bill_or_request`)}">${icon('plus')}</button>` : '',
                body: `${seg('billTab', [['open', tr('to_pay')], ['sent', tr('sent')], ['history', tr('history')]], t)}${body}`,
            };
        },

        more() {
            const f = S.home.features, full = S.home.fullBank;
            const go_ = (ico, t, d, v) => row(ico, t, d, { act: 'go', attrs: `data-v="${v}"`, right: next() });
            return {
                title: tr('more'),
                body: `<div class="panel">${go_('card', tr('accounts'), Locale.n('accounts_line', accounts().length), 'accounts')}
                ${go_('chart', tr('insights'), tr('balance_money_in_and_money_out'), 'stats')}
                ${f.loans ? go_('loan', tr('loans'), tr('repayment_and_terms'), 'loans') : ''}
                ${go_('book', tr('contacts'), arr(S.home.contacts).length ? tr('contacts_saved', arr(S.home.contacts).length) : tr('saved_recipients'), 'contacts')}</div>
                <div class="panel">${S.home.notify ? go_('bell', tr('notifications'), tr('what_your_phone_tells_you_about'), 'prefs') : ''}
                ${f.pin ? go_('lock', 'PIN', f.pinFrom ? tr('pin_confirms', money(f.pinFrom)) : tr('account_security'), 'pin') : ''}
                ${go_('cash', tr('cash'), tr('deposits_and_withdrawals'), 'cash')}
                ${full ? row('open', tr('full_bank'), tr('opens_the_bank_window_and_puts'), { act: 'fullBank', right: next() }) : ''}</div>`,
            };
        },

        stats() {
            const acc = picked(), r = S.stat.range, s = need('stats', S.acc + r, 'stats', { account: S.acc, range: r }), d = s.data;
            const ranges = `${accPicker('statAcc', acc)}${seg('statRange', [['24h', tr('range_24h')], ['7d', tr('range_7d')], ['30d', tr('range_30d')]], r)}`;
            if (s.err) return { title: tr('insights'), body: `${ranges}<div class="panel">${failed(s.err)}</div>` };
            if (!d) return { title: tr('insights'), body: `${ranges}<div class="two"><div class="panel stat"><div class="sk" style="height:3rem"></div></div><div class="panel stat"><div class="sk" style="height:3rem"></div></div></div><div class="panel"><div class="body"><div class="sk" style="height:11rem"></div></div></div><div class="panel"><div class="body"><div class="sk" style="height:11rem"></div></div></div>` };
            const flow = arr(d.flow), end = flow.length ? flow[flow.length - 1].balance : acc.balance, change = end - d.start;
            const versus = (now, was) => {
                if (was === undefined || was === null) return '';
                if (!was) return now ? tr('nothing_before') : tr('no_change');
                const p = Math.round((now - was) / was * 100);
                return p === 0 ? tr('same_as_the_previous_period') : Math.abs(p) > 999 ? (p > 0 ? tr('much_more_than_before') : tr('much_less_than_before')) : tr('versus_previous', `${p > 0 ? '+' : '−'}${Math.abs(p)}%`);
            };
            const groups = (title, list, other, total, none) => {
                list = arr(list).map((g) => [g.label, g.amount, g.count]);
                if (other > 0) list.push([tr('other'), other]);
                return `<div class="panel"><div class="head"><span class="grow">${title}</span></div>${list.length ? `<div class="body" style="padding-block:.4rem">${list.map(([l, a, n]) => `<div class="group"><div class="row"><span class="cut grow">${esc(l)}${n ? ` <span class="muted">· ${Locale.n('operations', n)}</span>` : ''}</span><b class="tnum">${money(a)}</b></div><div class="meter"><i style="width:${total ? Math.max(2, a / total * 100) : 0}%"></i></div></div>`).join('')}</div>` : empty('chart', none)}</div>`;
            };
            return {
                title: tr('insights'),
                body: `${ranges}
                <div class="two"><div class="panel stat"><div class="eyebrow">${tr(`money_in`)}</div><div class="n tnum cut">${money(d.income)}</div><div class="h">${versus(d.income, d.previous?.income)}</div></div>
                <div class="panel stat"><div class="eyebrow">${tr(`money_out`)}</div><div class="n tnum cut">${money(d.expense)}</div><div class="h">${versus(d.expense, d.previous?.expense)}</div></div></div>
                <div class="panel"><div class="head"><span class="grow">${tr(`balance`)}</span><span class="tnum ${change > 0 ? 'pos' : change < 0 ? 'neg' : 'muted'}" style="font-size:.84rem">${change ? signed(change, change > 0) : tr('no_change')}</span></div><div class="body">${chart('line', flow, r, 9)}</div></div>
                <div class="panel"><div class="head"><span class="grow">${tr(`cash_flow`)}</span></div><div class="body">${d.rows ? `<div class="legend" style="margin-bottom:.8rem"><span><i style="background:rgb(var(--success))"></i>${tr(`money_in`)}</span><span><i style="background:rgb(var(--error))"></i>${tr(`money_out`)}</span></div>${chart('bars', flow, r, 10)}` : empty('chart', tr('no_transactions_in_this_period'))}</div></div>
                ${groups(tr('where_it_goes'), d.spend, d.otherOut, d.expense, tr('no_spending_in_this_period'))}
                ${groups(tr('where_it_comes_from'), d.sources, d.otherIn, d.income, tr('no_money_in_during_this_period'))}
                ${d.partial ? note(tr('this_account_has_a_lot_of')) : ''}`,
            };
        },

        accounts() {
            const f = S.home.features, l = S.home.limits, full = l.shared > 0 && l.ownShared >= l.shared;
            return {
                title: tr('accounts'),
                body: `<div class="panel">${accounts().map((a) => row(TYPE_ICON[a.type] || 'card', a.name, `${TYPE[a.type] || tr('account')}${a.type !== 'personal' && a.type !== 'savings' && ROLE[a.role] ? ` · ${ROLE[a.role]}` : ''}${a.frozen ? ` · ${tr('frozen_2')}` : ''}`, { act: 'go', attrs: `data-v="account" data-id="${esc(a.id)}"`, right: `<div class="v tnum">${money(a.balance)}</div>` })).join('')}</div>
                ${f.savings && !f.hasSavings ? `<div class="panel"><div class="body"><div class="row"><div class="dot acc">${icon('piggy')}</div><div class="grow"><div style="font-weight:600">${tr(`savings_account`)}</div><div class="muted" style="font-size:.82rem;margin-top:.15rem">${l.rate ? tr('rate_daily', `${group(l.rate, 2)}%`) : tr('a_separate_place_to_put_money')}</div></div></div>${btn(tr('open'), 'newSavings', 'primary full', 'style="margin-top:.9rem"')}</div></div>` : ''}
                ${f.shared ? `<div class="panel"><div class="body"><div class="row"><div class="dot acc">${icon('users')}</div><div class="grow"><div style="font-weight:600">${tr(`shared_account`)}</div><div class="muted" style="font-size:.82rem;margin-top:.15rem">${l.shared > 0 ? tr('shared_used', l.ownShared, l.shared) : tr('for_family_a_crew_or_a')}</div></div></div>${btn(tr('open'), 'newShared', 'plain full', `style="margin-top:.9rem" ${full ? 'disabled' : ''}`)}</div></div>` : ''}`,
            };
        },

        account() {
            const a = account(cur().id);
            if (!a) return { title: tr('account'), body: `<div class="panel">${empty('card', tr('this_account_is_gone'), tr('it_was_closed_or_you_no'))}</div>` };
            const l = S.home.limits;
            const m = a.canManage ? need('members', a.id, 'members', { account: a.id }) : null;
            const members = arr(m?.data?.members);
            const owner = a.role === 'owner';
            const closable = owner && (a.type === 'savings' || a.type === 'shared' && S.home.features.closeShared);
            return {
                title: a.name, sub: TYPE[a.type],
                right: a.canManage ? `<button class="iconbtn" data-act="rename" aria-label="${tr(`rename`)}">${icon('edit')}</button>` : '',
                body: `<div class="acct on" style="flex-basis:auto"><div class="eyebrow">${tr(`balance`)}</div><div class="bal tnum cut" style="margin-top:.4rem">${money(a.balance)}</div>${a.number ? `<button class="num tnum" data-act="copy" data-text="${esc(a.number)}">${esc(a.number)}${icon('copy', 's')}</button>` : ''}</div>
                ${a.frozen ? note(tr('this_account_is_frozen_contact_the'), 'bad', 'snow') : ''}
                <div class="btns">${btn(`${icon('send', 's')}${tr(`transfer`)}`, 'sendFrom', 'primary', a.canSend ? '' : 'disabled')}${btn(`${icon('list', 's')}${tr(`history`)}`, 'histOf', 'plain')}</div>
                ${a.type === 'savings' ? note(`${l.rate ? (l.savingsMax ? tr('savings_rate_cap', `${group(l.rate, 2)}%`, money(l.savingsMax)) : tr('savings_rate', `${group(l.rate, 2)}%`)) + ' ' : ''}${tr('savings_rules')}`) : ''}
                ${a.canManage ? `<div class="panel"><div class="head">${icon('users', 's')}<span class="grow">${tr(`members`)}</span><button class="btn plain small" data-act="addMember">${icon('plus', 's')}${tr(`add`)}</button></div>
                    ${m.err ? failed(m.err) : !m.data ? skRows(2) : `${m.data.owner ? row(initials(m.data.owner), m.data.owner, tr('owner')) : ''}${members.map((x, i) => row(initials(x.name), x.name || tr('unknown_person'), esc(permText(x.permissions)), { act: 'member', attrs: `data-i="${i}"`, right: next() })).join('')}${!members.length ? `<div class="item muted" style="font-size:.84rem">${tr(`only_the_owner_has_access`)}</div>` : ''}`}</div>`
        : a.type === 'shared' ? note(tr('the_owner_manages_the_name_and')) : ''}
                ${a.type === 'society' ? note(tr('access_to_a_company_account_depends')) : ''}
                ${a.type === 'shared' && a.role === 'member' ? btn(`${icon('exit', 's')}${tr(`leave_account_2`)}`, 'leave', 'danger full') : ''}
                ${closable ? btn(`${icon('trash', 's')}${tr(`close_account`)}`, 'close', 'danger full', a.frozen ? 'disabled' : '') : ''}`,
            };
        },

        loans() {
            const s = need('loans', 'loans', 'loans', {}), d = s.data;
            if (s.err) return { title: tr('loans'), body: `<div class="panel">${failed(s.err)}</div>` };
            if (!d) return { title: tr('loans'), body: `<div class="panel"><div class="body"><div class="sk" style="height:8rem"></div></div></div>` };
            const l = d.loan, o = d.offer, bad = l && l.status === 'defaulted';
            const where = S.home.fullBank ? btn(`${icon('open', 's')}${l ? tr('repay_in_the_full_bank') : tr('borrow_in_the_full_bank')}`, 'fullBank', 'primary full')
                : note(l ? tr('you_can_repay_early_at_a') : tr('you_can_take_a_loan_at'), '', 'pin');
            return {
                title: tr('loans'),
                body: l ? `<div class="panel"><div class="body"><div class="row"><span class="eyebrow grow">${tr(`left_to_repay`)}</span>${bad ? `<span class="tag bad">${tr(`defaulted`)}</span>` : l.missed > 0 ? `<span class="tag warn">${tr(`payment_missed`)}</span>` : `<span class="tag ok">${tr(`on_track`)}</span>`}</div>
                    <div class="tnum" style="font-size:2rem;font-weight:700;margin:.5rem 0 .8rem;letter-spacing:-.02em">${money(l.remaining)}</div>
                    <div class="meter"><i style="width:${l.total ? Math.min(100, (l.paid || 0) / l.total * 100) : 0}%"></i></div><div class="axis"><span>${tr('repaid', money(l.paid))}</span><span>${tr('of_total', money(l.total))}</span></div></div></div>
                    ${sum([[tr('amount_borrowed'), money(l.principal)], [tr('interest'), `${group(l.interest, 2)}%`], [tr('term'), Locale.n('days', l.termDays)], [tr('installment'), tr('per_day', money(l.installment))], [tr('next_installment'), l.nextDue ? dateTime(l.nextDue) : null], [tr('missed_installments'), l.missed > 0 ? tr('x_of_y', l.missed, d.missedLimit) : null]])}
                    ${bad ? note(tr('too_many_installments_were_missed_pay'), 'bad', 'warn') : note(tr('installments_are_taken_from_your_personal'))}${where}`
                    : o ? `<div class="panel"><div class="body"><div class="eyebrow">${tr(`you_can_borrow_up_to`)}</div><div class="tnum" style="font-size:2rem;font-weight:700;margin-top:.4rem;letter-spacing:-.02em">${money(o.max)}</div></div></div>
                    ${sum([[tr('minimum_amount'), money(o.min)], [tr('interest'), tr('flat_interest', `${group(o.interest, 2)}%`)], [tr('repayment_term'), arr(o.terms).length ? tr('terms_days', arr(o.terms).join(', ')) : null], [tr('repayment'), tr('one_installment_a_day')]])}${where}`
                        : `<div class="panel">${empty('loan', tr('the_bank_is_not_lending_right'))}</div>`,
            };
        },

        contacts() {
            const list = arr(S.home.contacts);
            return {
                title: tr('contacts'), right: `<button class="iconbtn" data-act="newContact" aria-label="${tr(`add_contact`)}">${icon('plus')}</button>`,
                body: `<div class="panel">${list.length ? list.map((c, i) => row(initials(c.name), c.name, `<span class="tnum">${esc(c.number)}</span>`, { act: 'contact', attrs: `data-i="${i}"`, right: next() })).join('')
                    : empty('book', tr('no_contacts_yet'), tr('save_a_recipient_to_pick_them'), btn(tr('add_contact'), 'newContact', 'plain small'))}</div>`,
            };
        },

        prefs() {
            const p = S.home.prefs || {};
            const sw = (k, ico, t, d) => `<button class="item ${p[k] ? 'on' : ''}" role="switch" aria-checked="${!!p[k]}" data-act="pref" data-v="${k}"><div class="dot">${icon(ico)}</div><div class="grow"><div class="t">${t}</div><div class="d">${d}</div></div><span class="switch"></span></button>`;
            return { title: tr('notifications'), body: `<div class="panel">${sw('incoming', 'down', tr('money_in'), tr('transfers_wages_and_deposits'))}${sw('outgoing', 'up', tr('money_out'), tr('purchases_and_charges'))}${sw('bills', 'bill', tr('bills_and_requests'), tr('when_someone_wants_money_from_you'))}</div>` };
        },

        pin() {
            const f = S.home.features;
            return {
                title: 'PIN',
                body: `${note(f.pinFrom ? tr('pin_from', money(f.pinFrom)) : tr('your_pin_protects_your_account_at'), '', 'lock')}
                <div class="panel"><div class="body" style="line-height:1.5;font-size:.9rem">${tr(S.home.fullBank ? 'pin_set_full' : 'pin_set_branch')} ${tr('pin_private')}</div></div>
                ${S.home.fullBank ? btn(`${icon('open', 's')}${tr(`open_full_bank`)}`, 'fullBank', 'primary full') : ''}`,
            };
        },

        cash() {
            return {
                title: tr('cash'),
                body: `<div class="panel">${empty('cash', tr('cash_is_handled_in_person'), tr('deposit_and_withdraw_at_an_atm'))}</div>${btn(`${icon('list', 's')}${tr(`show_deposits_and_withdrawals`)}`, 'cashHistory', 'plain full')}`,
            };
        },
    };

    const txRowDated = (t, i, list) => txRow(t, i, list).replace(`${time(t.at)} ·`, `${dayName(t.at) === fullDay(t.at) ? dayMonth(t.at) : dayName(t.at)}, ${time(t.at)} ·`);
    const PERM = { deposit: tr('deposits'), withdraw: tr('withdrawals'), transfer: tr('transfers'), manage: tr('manage') };
    const permText = (p) => Object.keys(PERM).filter((k) => p?.[k]).map((k) => PERM[k]).join(', ') || tr('view_only');
    const cantSend = (a) => a.frozen ? tr('this_account_is_frozen') : a.type === 'savings' ? tr('you_cannot_send_transfers_from_a') : tr('you_cannot_send_money_from_this');

    function historyList() {
        const s = need('hist', histKey(), 'history', histArgs()), d = s.data, h = S.hist;
        if (s.err) return `<div class="panel">${failed(s.err)}</div>`;
        if (!d) return `<div class="panel">${skRows(7)}</div>`;
        const items = arr(d.items), filtered = h.group || h.search || h.from || h.to;
        if (!items.length) return `<div class="panel">${filtered ? empty('search', tr('no_matches'), tr('change_the_filter_or_search_term'), btn(tr('clear_filters'), 'histClear', 'plain small')) : empty('list', tr('no_transactions_yet'), tr('money_going_in_and_out_of'))}</div>`;
        let out = d.summary ? `<div class="two"><div class="panel stat"><div class="eyebrow">${tr(`money_in`)}</div><div class="n tnum cut">${money(d.summary.income)}</div></div><div class="panel stat"><div class="eyebrow">${tr(`money_out`)}</div><div class="n tnum cut">${money(d.summary.expense)}</div></div></div>` : '';
        let day, rows = [];
        const flush = () => { if (rows.length) out += `<div class="day eyebrow">${esc(day)}</div><div class="panel">${rows.join('')}</div>`; rows = []; };
        items.forEach((t, i) => {
            const name = dayName(t.at);
            if (name !== day) { flush(); day = name; }
            rows.push(txRow(t, i, 'hist'));
        });
        flush();
        if (d.page < d.pages) out += btn(s.more ? '<span class="spin"></span>' : tr('show_older'), 'histMore', 'plain full', s.more ? 'disabled' : '');
        return out;
    }
    function drawHistory() { const el = $('#hist', view); if (el) el.innerHTML = historyList(); }

    async function histMore() {
        const s = S.slots.hist;
        if (!s?.data || s.more) return;
        s.more = true; drawHistory();
        const r = await api('history', histArgs(s.data.page + 1));
        if (S.slots.hist !== s) return;
        s.more = false;
        if (r.ok) {
            const seen = new Set(arr(s.data.items).map((t) => t.id)); // new lines may have moved the pages
            s.data = { ...s.data, page: r.page, pages: r.pages, items: [...arr(s.data.items), ...arr(r.items).filter((t) => !seen.has(t.id))] };
        } else toast(r.message, 'bad');
        drawHistory();
    }

    const STATUS = { unpaid: [tr('unpaid'), 'warn'], paid: [tr('paid'), 'ok'], declined: [tr('declined'), 'bad'], cancelled: [tr('cancelled'), ''], expired: [tr('expired'), 'bad'], unknown: [tr('closed'), ''] };
    const statusTag = (b) => { const [l, c] = STATUS[b.status] || [b.status, '']; return `<span class="tag ${c}">${esc(l)}</span>`; };
    function billRow(b, i) {
        const t = S.bills.tab, late = b.dueAt && b.dueAt * 1000 < Date.now(), req = b.kind === 'request';
        const who = t === 'sent' ? b.to : b.issuer;
        const desc = t === 'open'
            ? `${esc(b.note || (req ? tr('money_request') : tr('bill')))}${b.dueAt ? ` · <span class="${late ? 'neg' : ''}">${tr('due_by', dayMonth(b.dueAt))}</span>` : ''}`
            : `${b.createdAt ? dayMonth(b.createdAt) : ''}${b.note ? ` · ${esc(b.note)}` : ''}`;
        return row(req ? 'ask' : 'bill', who || (req ? tr('request_received') : tr('bill')), desc, {
            act: 'bill', attrs: `data-i="${i}"`, right: `<div style="text-align:right"><div class="v tnum">${money(b.amount)}</div>${t === 'open' ? (b.accountName ? `<div class="d cut" style="max-width:7rem">${esc(b.accountName)}</div>` : '') : `<div style="margin-top:.25rem">${statusTag(b)}</div>`}</div>`,
        });
    }

    // ---------------------------------------------------------------- charts
    const plots = new Map();
    let plotId = 0;
    const chart = (kind, flow, range, height) => {
        const id = ++plotId;
        plots.set(id, { kind, flow, range });
        return `<div class="chart" data-plot="${id}" style="height:${height}rem" role="img" aria-label="${kind === 'line' ? tr('balance_chart') : tr('money_in_and_out_chart')}"></div><div class="axis ${kind === 'bars' && range === '7d' ? 'cells' : ''}">${axis(flow, range)}</div>`;
    };
    // a bucket ends at `at`; its label is where it starts
    const when = (f, range) => range === '24h' ? time(f.at - 3600) : dayMonth(f.at - 1);
    function axis(flow, range) {
        if (flow.length < 2) return '';
        const pick = range === '7d' ? flow : [flow[0], flow[Math.floor(flow.length / 3)], flow[Math.floor(flow.length * 2 / 3)], flow[flow.length - 1]];
        return pick.map((f, i) => `<span>${range === '7d' ? new Intl.DateTimeFormat(Locale.tag, { weekday: 'short' }).format(new Date((f.at - 1) * 1000)) : i === pick.length - 1 && range === '24h' ? tr('now') : when(f, range)}</span>`).join('');
    }
    function drawCharts(root) {
        for (const id of plots.keys()) if (!$(`[data-plot="${id}"]`, root)) plots.delete(id);
        for (const el of root.querySelectorAll('[data-plot]')) drawChart(el, plots.get(Number(el.dataset.plot)));
    }
    function drawChart(el, p) {
        const w = el.clientWidth, h = el.clientHeight, n = p.flow.length;
        if (!w || !n) return;
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), pad = rem * (p.kind === 'line' ? 1.25 : .9);
        const label = (v, y) => `<text x="0" y="${y}" style="font-size:${.68 * rem}px;fill:rgb(var(--content-muted))">${esc(v)}</text>`;
        let svg, centre, dotY;
        if (p.kind === 'line') {
            const vals = p.flow.map((f) => f.balance);
            let lo = Math.min(...vals), hi = Math.max(...vals);
            const flat = hi === lo;
            if (flat) { lo -= 1; hi += 1; }
            const y = (v) => pad + (h - pad - rem * .5) * (1 - (v - lo) / (hi - lo));
            const r = rem * .3; // room for the dot at both ends
            centre = (i) => n === 1 ? w / 2 : r + i * (w - 2 * r) / (n - 1);
            dotY = (i) => y(vals[i]);
            const pts = vals.map((v, i) => `${centre(i).toFixed(1)},${y(v).toFixed(1)}`);
            svg = `${flat ? '' : `<line class="grid" x1="0" x2="${w}" y1="${y(hi)}" y2="${y(hi)}"/>`}<line class="grid" x1="0" x2="${w}" y1="${h - .5}" y2="${h - .5}"/>
                <polygon class="area" points="${centre(0)},${h} ${pts.join(' ')} ${centre(n - 1)},${h}"/><polyline class="line" points="${pts.join(' ')}"/>
                ${flat ? '' : label(tr('from_to', short(lo), short(hi)), y(hi) - rem * .3)}`;
        } else {
            const top = Math.max(...p.flow.map((f) => f.income)), low = Math.max(...p.flow.map((f) => f.expense)), all = Math.max(1, top + low);
            const room = h - pad * 2 - 2, zero = pad + room * top / all, scale = room / all, slot = w / n, bw = Math.min(rem * 1.4, Math.max(2, slot - Math.max(2, slot * .3)));
            centre = (i) => slot * (i + .5);
            const bar = (i, v, up) => {
                if (!v) return '';
                const len = Math.max(2, v * scale), r = Math.min(4, bw / 2, len), x = centre(i) - bw / 2, b = up ? zero - 1 : zero + 1, e = up ? b - len : b + len, k = up ? 1 : -1;
                return `<path class="${up ? 'in' : 'out'}" d="M${x} ${b}V${e + r * k}Q${x} ${e} ${x + r} ${e}H${x + bw - r}Q${x + bw} ${e} ${x + bw} ${e + r * k}V${b}Z"/>`;
            };
            svg = `<line class="grid" x1="0" x2="${w}" y1="${zero}" y2="${zero}" style="stroke:rgb(var(--line-strong))"/>${p.flow.map((f, i) => bar(i, f.income, true) + bar(i, f.expense, false)).join('')}
                ${top ? label(short(top), rem * .65) : ''}${low ? label(short(-low), h - rem * .05) : ''}`;
        }
        el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${svg}<rect class="hit" width="${w}" height="${h}"/></svg>`;

        // one finger or the mouse over the plot: the nearest point and its numbers
        const show = (e) => {
            const box = el.getBoundingClientRect(), x = (e.clientX - box.left) * w / box.width;
            let i = 0;
            for (let k = 1; k < n; k++) if (Math.abs(centre(k) - x) < Math.abs(centre(i) - x)) i = k;
            hide();
            const f = p.flow[i], cx = centre(i);
            const tip = document.createElement('div');
            tip.className = 'tip tnum';
            tip.innerHTML = `${esc(when(f, p.range))}<br>${p.kind === 'line' ? `<b>${money(f.balance)}</b>` : `<b>${signed(f.income, true)}</b><br><b>${signed(f.expense, false)}</b>`}`;
            el.insertAdjacentHTML('beforeend', `<div class="cross" style="left:${cx}px">${dotY ? `<i style="top:${dotY(i)}px"></i>` : ''}</div>`);
            el.append(tip);
            const half = tip.offsetWidth / 2;
            tip.style.left = `${cx + half * 2 + 10 > w ? Math.max(0, cx - half * 2 - 10) : cx + 10}px`;
        };
        const hide = () => el.querySelectorAll('.tip,.cross').forEach((x) => x.remove());
        el.onpointermove = el.onpointerdown = show;
        el.onpointerleave = hide;
    }
    window.addEventListener('resize', () => drawCharts(view));

    // ---------------------------------------------------------------- sheets
    /** s = { title, body(), input?: true when it holds fields, so new data never redraws it } */
    function openSheet(s) {
        if (typing()) document.activeElement.blur();
        S.sheet = s;
        sheets.innerHTML = `<div class="sheet" data-act="sheetOut"><div class="card" role="dialog" aria-modal="true" aria-label="${esc(s.title)}"><div class="top"><h2 class="grow cut">${esc(s.title)}</h2><button class="iconbtn" data-act="sheetClose" aria-label="${tr(`close`)}">${icon('close')}</button></div><div class="in-sheet"></div></div></div>`;
        drawSheet();
    }
    function drawSheet() { const el = $('.in-sheet', sheets); if (el && S.sheet) el.innerHTML = S.sheet.body(); }
    function closeSheet(force) {
        if (!S.sheet || S.sheet.busy && !force) return;
        if (sheets.contains(document.activeElement)) document.activeElement.blur();
        S.sheet = null;
        sheets.innerHTML = '';
        if (dirty) render(true);
    }

    let toastTimer;
    function toast(text, kind = 'ok') {
        clearTimeout(toastTimer);
        toasts.innerHTML = `<div class="toast ${kind}" role="status">${icon(kind === 'bad' ? 'warn' : 'check')}<span class="grow">${esc(text)}</span></div>`;
        toastTimer = setTimeout(() => { toasts.innerHTML = ''; }, 3500);
    }

    // the same operation id goes out again only when the first answer never came, so nothing is ever done twice
    const UNSURE = ['offline', 'busy', 'rate', 'phone'];

    /** Asks, sends, shows the answer. o = { title, top(), label, danger, name, data(), check?(), done?(r), input? } */
    function ask(o) {
        let op = newOp();
        const s = {
            title: o.title, input: true, err: '',
            body: () => `${o.top ? o.top() : ''}<div class="foot"><div class="err" id="sheet-err" role="alert">${esc(s.err)}</div>${btn(s.busy ? `<span class="spin"></span>${o.waiting || tr('one_moment')}` : o.label, 'sheetGo', `${o.danger ? 'danger' : 'primary'} full`, s.busy ? 'disabled' : '')}</div>`,
            async go() {
                if (s.busy) return;
                s.err = o.check?.() || '';
                if (s.err) { $('#sheet-err', sheets).textContent = s.err; return; }
                const data = { ...o.data(), op };
                if (sheets.contains(document.activeElement)) document.activeElement.blur();
                s.busy = true; drawSheet();
                const r = await api(o.name, data);
                s.busy = false;
                if (!UNSURE.includes(r.code)) op = newOp();
                if (S.sheet !== s) return;
                if (r.ok) {
                    closeSheet(true);
                    if (r.message) toast(r.message);
                    o.done?.(r);
                    refresh(200);
                } else {
                    s.err = r.message || tr('the_operation_failed');
                    drawSheet();
                    if (['bill_settled', 'bill_changed', 'member_gone', 'ongoing_gone', 'no_access', 'frozen', 'error', 'insufficient_funds'].includes(r.code)) refresh(200);
                }
            },
        };
        openSheet(s);
    }

    /** List of accounts to choose from */
    function chooseAccount(title, list, on, then) {
        openSheet({
            title, body: () => `<div class="panel">${list().map((a) => row(TYPE_ICON[a.type] || 'card', a.name, `<span class="tnum">${money(a.balance)}</span>${a.off ? ` · ${esc(a.off)}` : ''}`, { act: 'sheetPick', attrs: `data-id="${esc(a.id)}" ${a.off ? 'disabled' : ''}`, right: a.id === on ? icon('check') : '', cls: a.id === on ? 'acc' : '' })).join('')}</div>`,
            pick(id) { closeSheet(); then(id); },
        });
    }

    /** Who gets the money, the bill or the access. o = { title, own: show own accounts, person: only people, then(to) } */
    function chooseTarget(o) {
        const st = { text: '', found: null, err: '', busy: false, near: null, recent: null };
        const contacts = arr(S.home.contacts);
        const phoneContacts = () => window.Phone.canPickContact();
        const own = o.own ? accounts().filter((a) => a.id !== o.own && a.type !== 'savings') : [];
        let token = 0, timer;
        const targets = [];
        const item = (target, ico, name, desc, cls = '') => row(ico, name, desc, { act: 'target', attrs: `data-i="${targets.push({ target, name }) - 1}" ${st.busy ? 'disabled' : ''}`, right: next(), cls });
        const block = (title, rows) => rows ? `<div><div class="eyebrow" style="margin:0 0 .5rem .1rem">${title}</div><div class="panel">${rows}</div></div>` : '';

        const list = () => {
            targets.length = 0;
            const q = st.text.trim().toLowerCase(), hit = (c) => !q || c.name.toLowerCase().includes(q) || plain(c.number).includes(plain(q) || '\0');
            const found = st.found;
            const recent = arr(st.recent).filter((r) => hit(r) && !contacts.some((c) => c.number === r.number) && !own.some((a) => a.number === r.number));
            const parts = [
                st.err ? `<div class="err">${esc(st.err)}</div>` : '',
                st.busy ? `<div class="row muted" style="font-size:.86rem"><span class="spin"></span>${tr(`checking`)}</div>` : '',
                found ? block(tr('found'), row(found.type === 'personal' ? initials(found.name) : TYPE_ICON[found.type] || 'card', found.name, esc(found.number || ''), { act: 'targetFound', right: next(), cls: 'acc' })) : '',
                block(tr('my_accounts'), own.filter(hit).map((a) => item({ kind: 'own', value: a.id }, TYPE_ICON[a.type] || 'card', a.name, money(a.balance))).join('')),
                block(tr('contacts'), contacts.filter(hit).map((c) => item({ kind: 'number', value: c.number }, initials(c.name), c.name, esc(c.number))).join('')),
                q ? '' : block(tr('nearby'), arr(st.near).map((p) => item({ kind: 'player', value: p.id }, initials(p.name), p.name, tr('next_to_you'))).join('')),
                block(tr('recent'), recent.map((p) => item({ kind: 'number', value: p.number }, initials(p.name), p.name, esc(p.number))).join('')),
            ].join('');
            return parts || (st.near && st.recent ? empty('user', q ? tr('nobody_matches') : tr('no_saved_recipients'), q ? tr('enter_the_full_account_number') : tr('enter_an_account_number_or_stand')) : `<div class="panel">${skRows(3)}</div>`);
        };
        const draw = () => { const el = $('#targets', sheets); if (el && S.sheet === s) el.innerHTML = list(); };
        const accept = (r, target) => {
            if (o.person && r.kind !== 'personal') { st.err = tr('you_can_only_choose_a_person'); st.found = null; draw(); return; }
            if (o.person && r.self) { st.err = tr('this_is_your_own_account'); st.found = null; draw(); return; }
            closeSheet();
            o.then({ ...r, target });
        };
        const find = async (target, choose) => {
            const mine = ++token;
            st.busy = true; st.err = ''; st.found = null; draw();
            const r = await api('lookup', { target });
            if (mine !== token || S.sheet !== s) return;
            st.busy = false;
            if (!r.ok) st.err = r.message;
            else if (choose) return accept(r, target);
            else { st.found = { ...r, target }; }
            draw();
        };
        const s = {
            title: o.title, input: true,
            body: () => `<label class="box">${icon('search')}<input data-in="target" maxlength="30" placeholder="${tr(`account_number_or_name`)}" autocomplete="off"></label>
                ${phoneContacts() ? btn(`${icon('phone', 's')}${tr(`choose_from_phone_contacts`)}`, 'phoneContact', 'plain full') : ''}
                <div id="targets" style="display:flex;flex-direction:column;gap:1.05rem">${list()}</div>`,
            type(text) {
                clearTimeout(timer); token++;
                st.text = text; st.found = null; st.err = ''; st.busy = false;
                draw();
                const n = plain(text);
                if (n.length >= 4 && /\d/.test(n)) timer = setTimeout(() => S.sheet === s && find({ kind: 'number', value: n }), 450);
            },
            choose(i) {
                const t = targets[i];
                if (!t) return;
                if (t.target.kind === 'own') {
                    const a = account(t.target.value);
                    closeSheet();
                    o.then({ name: a.name, number: a.number, type: a.type, kind: 'own', own: true, target: t.target });
                } else find(t.target, true);
            },
            found() { if (st.found) accept(st.found, st.found.target); },
            phone() {
                window.Phone.pickContact((number) => { if (S.sheet === s) find({ kind: 'phone', value: number }, true); });
            },
        };
        openSheet(s);
        api('nearby').then((r) => { st.near = r.ok ? r.people : []; draw(); });
        if (o.recent !== false) api('recent', { account: o.own || 'personal' }).then((r) => { st.recent = r.ok ? r.people : []; draw(); }); else st.recent = [];
    }

    // ---------------------------------------------------------------- the payment form
    /** What is wrong with the typed amount; `live` stays quiet while the field is empty */
    function amountError(live) {
        const p = S.pay, l = S.home.limits, n = toInt(p.amount);
        if (!n) return live ? '' : tr('enter_an_amount');
        if (p.mode === 'send') {
            if (l.min > 0 && n < l.min) return tr('transfer_min', money(l.min));
            if (n > (account(p.from)?.balance || 0)) return tr('not_enough_money_in_the_account');
        }
        return l.max > 0 && n > l.max ? tr('amount_max', money(l.max)) : '';
    }
    function setAmount(n) {
        S.pay.amount = n ? String(n) : '';
        const el = $('[data-in=amount]', view);
        if (el) el.value = n ? group(n) : '';
        const err = $('#amount-err', view);
        if (err) err.textContent = amountError(true);
    }
    const pinNote = (n) => S.home.features.pinFrom && n >= S.home.features.pinFrom ? note(tr('the_bank_may_ask_for_your'), '', 'lock') : '';
    const clearPay = () => Object.assign(S.pay, { to: null, amount: '', note: '' });

    function payNext() {
        const p = S.pay, acc = account(p.from), n = toInt(p.amount), firm = arr(S.home.billing).find((f) => f.id === p.firm) || arr(S.home.billing)[0];
        if (p.mode === 'send' && !acc?.canSend) return toast(cantSend(acc), 'bad');
        if (!p.to) return toast(tr('choose_a_recipient'), 'bad');
        const wrong = amountError();
        if (wrong) { $('#amount-err', view).textContent = wrong; return toast(wrong, 'bad'); }
        if (p.mode !== 'send' && p.to.kind === 'own') return toast(tr('choose_someone_else'), 'bad');
        const huge = `<div class="huge tnum">${money(n)}</div>`, typed = p.note.trim();
        if (p.mode === 'send') {
            ask({
                title: tr('review_transfer'), label: tr('send'), name: 'transfer', waiting: tr('sending'),
                top: () => `${huge}${sum([[tr('to'), p.to.name], [tr('account_number'), p.to.number], [tr('from_account'), acc.name], [tr('note'), typed], [tr('balance_after_transfer'), money(acc.balance - n)]])}${pinNote(n)}`,
                data: () => ({ from: p.from, target: p.to.target, amount: n, note: typed }), done: () => { clearPay(); tab('home'); },
            });
        } else {
            const request = p.mode === 'ask';
            ask({
                title: request ? tr('review_request') : tr('review_bill'), label: request ? tr('send_request') : tr('send_bill'), name: 'createBill', waiting: tr('sending'),
                top: () => `${huge}${sum([[request ? tr('request_from') : tr('billed_to'), p.to.name], [tr('account_number'), p.to.number], [tr('paid_into'), request ? tr('personal_account') : firm.name], [tr('note'), typed]])}${!request && firm.cut > 0 ? note(tr('no_cut', `${group(firm.cut, 2)}%`)) : ''}`,
                data: () => ({ from: request ? undefined : firm.id, target: p.to.target, amount: n, note: typed }),
                done: () => { clearPay(); S.bills.tab = 'sent'; delete S.slots.bills; tab('bills'); },
            });
        }
    }

    // ---------------------------------------------------------------- details
    function showTx(t) {
        openSheet({
            title: TX[t.type]?.[1] || tr('transaction'),
            body: () => `<div class="huge tnum ${t.incoming ? 'pos' : ''}">${signed(t.amount, t.incoming)}</div>${sum([[t.incoming ? tr('from') : tr('to'), t.who], [tr('account_number'), t.whoNumber], [tr('note'), t.note], [tr('date'), dateTime(t.at)], [tr('balance_after'), t.balanceAfter === undefined || t.balanceAfter === null ? null : money(t.balanceAfter)], [tr('made_by'), t.actor], [tr('reference'), t.reference || t.id]])}
                ${t.whoNumber && (t.type === 'transfer_in' || t.type === 'transfer_out') ? btn(`${icon('send', 's')}${tr(`send_transfer`)}`, 'sheetAct', 'primary full') : ''}`,
            act() {
                closeSheet();
                Object.assign(S.pay, { mode: 'send', from: account(S.acc)?.canSend ? S.acc : 'personal', to: null, note: '', amount: '' });
                tab('pay');
                useNumber(t.whoNumber);
            },
        });
    }
    async function useNumber(number) {
        const target = { kind: 'number', value: number }, r = await api('lookup', { target });
        if (!r.ok) return toast(r.message, 'bad');
        S.pay.to = { ...r, target };
        if (cur().name === 'pay') render();
    }

    function showBill(b) {
        const t = S.bills.tab, req = b.kind === 'request', sale = b.sale;
        const top = () => `<div class="huge tnum">${money(b.amount)}</div>
            ${sale ? `<div class="sum">${arr(sale.lines).map((l) => `<div><span>${esc(l.qty > 1 ? `${l.qty} × ${l.label}` : l.label)}</span><b class="tnum">${money((l.price || 0) * (l.qty || 1))}</b></div>`).join('')}${sale.tax ? `<div><span>${tr('tax')}${sale.taxRate ? ` ${group(sale.taxRate, 2)}%` : ''}</span><b class="tnum">${money(sale.tax)}</b></div>` : ''}</div>` : ''}
            ${sum([[t === 'sent' ? tr('to') : tr('from'), t === 'sent' ? b.to : b.issuer], [tr('note'), b.note], [tr('account'), b.accountName], [tr('issued'), b.createdAt ? dateTime(b.createdAt) : null], [tr('due'), b.dueAt && b.status === 'unpaid' ? dateTime(b.dueAt) : null], [tr('paid_on'), b.paidAt ? dateTime(b.paidAt) : null], [tr('repeats'), b.repeatDays ? Locale.n('every_days', b.repeatDays) : null], [tr('number'), b.reference || b.id], [tr('status'), t === 'open' ? null : (STATUS[b.status] || [b.status])[0]]])}`;

        if (t === 'sent' && b.status === 'unpaid') {
            return ask({ title: req ? tr('money_request') : tr('bill'), top, label: req ? tr('cancel_request') : tr('cancel_bill'), danger: true, name: 'cancelBill', data: () => ({ id: b.id }) });
        }
        if (t !== 'open') return openSheet({ title: req ? tr('money_request') : tr('bill'), body: top });

        // a bill sent to an account is paid from that account, the player's own from any of their accounts
        const able = b.account === 'personal' ? accounts().filter((a) => a.canSend) : accounts().filter((a) => a.id === b.account);
        let from = (able.find((a) => a.balance >= b.amount) || able[0])?.id;
        const extra = S.home.features.allowDecline ? note(S.home.fullBank ? tr('you_can_decline_this_in_the') : tr('you_can_decline_this_at_a')) : '';
        ask({
            title: req ? tr('money_request') : tr('bill'), label: tr('pay_amount', money(b.amount)), name: 'payBill', waiting: tr('paying'),
            top: () => `${top()}${able.length > 1 ? `<div class="field"><div class="lab">${tr(`pay_from`)}</div><div class="panel">${able.map((a) => row(TYPE_ICON[a.type] || 'card', a.name, `<span class="tnum">${money(a.balance)}</span>`, { act: 'payWith', attrs: `data-id="${esc(a.id)}"`, cls: a.id === from ? 'acc' : '', right: a.id === from ? icon('check') : '' })).join('')}</div></div>` : ''}${pinNote(b.amount)}${extra}`,
            check: () => !from ? tr('you_have_no_account_to_pay') : (account(from)?.balance || 0) < b.amount ? tr('not_enough_money_in_the_account') : '',
            data: () => ({ id: b.id, amount: b.amount, account: from }),
        });
        S.sheet.payWith = (id) => { from = id; S.sheet.err = ''; drawSheet(); };
    }

    function showOngoing(o) {
        const paid = Number(o.progress?.paid) || 0, total = Number(o.progress?.total) || 0;
        const top = () => `<div class="huge tnum">${o.amount ? money(o.amount) : ''}</div>${sum([[tr('for'), o.label], [tr('details'), o.note], [tr('due'), o.dueAt ? dateTime(o.dueAt) : null], [tr('remaining'), o.remaining ? money(o.remaining) : null], [tr('installments'), total ? tr('x_of_y', paid, total) : null]])}${o.warning ? note(tr('the_last_payment_failed_pay_now'), 'bad', 'warn') : ''}`;
        if (!o.payable) return openSheet({ title: tr('ongoing_payment'), body: () => top() + note(tr('this_one_is_paid_directly_to')) });
        ask({ title: tr('ongoing_payment'), top: () => top() + pinNote(o.amount || 0), label: o.amount ? tr('pay_amount', money(o.amount)) : tr('pay'), name: 'payOngoing', waiting: tr('paying'), data: () => ({ id: o.id }) });
    }

    const permSwitches = (p) => `<div class="panel">${Object.entries(PERM).map(([k, l]) => `<button class="item ${p[k] ? 'on' : ''}" role="switch" aria-checked="${!!p[k]}" data-act="perm" data-v="${k}"><span class="grow t">${l}${k === 'manage' ? `<span class="d" style="display:block">${tr(`account_name_and_members`)}</span>` : ''}</span><span class="switch"></span></button>`).join('')}</div>`;

    const nameField = (label, value, max) => `<div class="field"><div class="lab">${label}</div><label class="box"><input data-in="name" maxlength="${max}" value="${esc(value)}" autocomplete="off"></label></div>`;
    /** A sheet with one name in it */
    function askName(o) {
        let value = o.value || '';
        ask({
            title: o.title, label: o.label, name: o.name, done: o.done, data: () => ({ ...o.data, name: value.trim() }),
            top: () => `${o.top || ''}${nameField(o.field || tr('name'), value, o.max || 40)}`,
            check: () => value.trim().length < 2 ? tr('name_length', o.max || 40) : '',
        });
        S.sheet.name = (v) => { value = v; };
    }
    const setContacts = (r) => { S.home.contacts = arr(r.contacts); render(true); };
    const saveContact = (to) => askName({ title: tr('save_contact'), label: tr('save'), name: 'saveContact', value: to.name, max: 30, data: { target: { kind: 'number', value: to.number } }, done: setContacts, top: sum([[tr('account_number'), to.number]]) });

    // ---------------------------------------------------------------- everything that can be pressed
    const ACT = {
        tab: (d) => tab(d.v), back, retry: () => { for (const [slot] of REFRESH[cur().name]?.() || []) delete S.slots[slot]; render(); },
        retryHome: () => { S.homeErr = null; render(); loadHome(); },
        refresh: () => { S.slots = {}; render(); loadHome(); },
        go: (d) => go(d.v, d.id ? { id: d.id } : {}),
        copy: (d) => { window.Phone.post('copy', { text: d.text }).catch(() => {}); toast(tr('account_number_copied')); },
        copyMine: () => ACT.copy({ text: picked().number }),
        fullBank: async () => {
            const r = await window.Phone.post('fullBank', { account: cur().id || S.acc }).catch(() => null);
            if (!r?.ok) toast(r?.message || tr('could_not_open_the_bank'), 'bad');
        },

        // home
        pickAcc: (d) => { if (S.acc !== d.id) { S.acc = d.id; drawn = null; render(); } },
        quickSend: () => { const a = picked(); Object.assign(S.pay, { mode: 'send', from: a.canSend ? a.id : 'personal' }); tab('pay'); },
        quickAsk: () => { S.pay.mode = 'ask'; if (S.pay.to?.kind !== 'personal') S.pay.to = null; tab('pay'); },
        stats: () => go('stats'), openAcc: () => go('account', { id: picked().id }),
        tx: (d) => { const t = arr(S.slots[d.list]?.data?.items)[d.i]; if (t) showTx(t); },

        // history
        histAcc: () => chooseAccount(tr('account_history'), accounts, S.acc, (id) => { S.acc = id; render(); }),
        histGroup: (d) => { S.hist.group = d.v; render(); },
        histDates: () => { const h = S.hist; h.dates = !h.dates; if (!h.dates) h.from = h.to = ''; render(); },
        histClear: () => { S.hist = { group: '', search: '', from: '', to: '', dates: false }; render(); },
        histMore, cashHistory: () => { S.hist = { group: 'cash', search: '', from: '', to: '', dates: false }; tab('history'); },

        // payment form
        payMode: (d) => { const p = S.pay; p.mode = d.v; if (d.v !== 'send' && p.to?.own || d.v === 'ask' && p.to && p.to.kind !== 'personal') p.to = null; render(); },
        payFrom: () => chooseAccount(tr('from_account'), () => accounts().map((a) => a.canSend ? a : { ...a, off: a.frozen ? tr('frozen') : tr('no_transfers') }), S.pay.from, (id) => { S.pay.from = id; if (S.pay.to?.own && S.pay.to.target.value === id) S.pay.to = null; render(); }),
        payFirm: () => openSheet({ title: tr('billed_by'), body: () => `<div class="panel">${arr(S.home.billing).map((f) => row('building', f.name, '', { act: 'sheetPick', attrs: `data-id="${esc(f.id)}"` })).join('')}</div>`, pick(id) { S.pay.firm = id; closeSheet(); render(); } }),
        payTo: () => chooseTarget({ title: S.pay.mode === 'ask' ? tr('who_to_ask') : tr('recipient'), own: S.pay.mode === 'send' ? S.pay.from : null, person: S.pay.mode === 'ask', then: (to) => { S.pay.to = to; render(); } }),
        saveTo: () => saveContact(S.pay.to),
        amount: (d) => setAmount(Number(d.v)),
        amountMax: () => { const b = Math.floor(account(S.pay.from)?.balance || 0), max = S.home.limits.max; setAmount(Math.max(0, max > 0 ? Math.min(b, max) : b)); },
        preset: (d) => { const firms = arr(S.home.billing), x = arr((firms.find((f) => f.id === S.pay.firm) || firms[0])?.presets)[d.i]; if (x) { if (x.amount) S.pay.amount = String(Math.floor(x.amount)); S.pay.note = x.label; render(); } },
        payNext,

        // bills
        billTab: (d) => { S.bills.tab = d.v; render(); },
        bill: (d) => { const b = arr(S.slots.bills?.data?.items)[d.i]; if (b) showBill(b); },
        ongoing: (d) => { const o = arr(S.slots.bills?.data?.ongoing)[d.i]; if (o) showOngoing(o); },
        newBill: () => { S.pay.mode = arr(S.home.billing).length ? 'bill' : 'ask'; if (S.pay.to?.own || S.pay.to?.kind === 'account') S.pay.to = null; tab('pay'); },
        payWith: (d) => S.sheet?.busy || S.sheet?.payWith?.(d.id),

        // statistics
        statAcc: () => chooseAccount(tr('account_insights'), accounts, S.acc, (id) => { S.acc = id; render(); }),
        statRange: (d) => { S.stat.range = d.v; render(); },

        // accounts
        sendFrom: () => { Object.assign(S.pay, { mode: 'send', from: cur().id }); tab('pay'); },
        histOf: () => { S.acc = cur().id; S.hist = { group: '', search: '', from: '', to: '', dates: false }; tab('history'); },
        newSavings: () => ask({
            title: tr('savings_account'), label: tr('open_account'), name: 'createSavings', data: () => ({}),
            top: () => note(`${S.home.limits.rate ? tr('savings_rate', `${group(S.home.limits.rate, 2)}%`) + ' ' : ''}${tr('savings_open_rules')}`),
        }),
        newShared: () => askName({ title: tr('new_shared_account'), label: tr('open_account'), name: 'createShared', field: tr('account_name'), data: {} }),
        rename: () => askName({ title: tr('rename'), label: tr('save'), name: 'rename', value: account(cur().id).name, data: { account: cur().id } }),
        leave: () => { const a = account(cur().id); ask({ title: tr('leave_account'), label: tr('leave_account_2'), danger: true, name: 'leave', data: () => ({ account: a.id }), top: () => note(tr('leave_warning', esc(a.name)), 'warn', 'warn'), done: back }); },
        close: () => { const a = account(cur().id); ask({ title: tr('close_account_2'), label: tr('close_account'), danger: true, name: 'close', data: () => ({ account: a.id }), top: () => `${note(tr('close_warning', esc(a.name)), 'warn', 'warn')}${sum([[tr('returned_to_your_personal_account'), money(a.balance)]])}`, done: back }); },
        addMember: () => {
            const id = cur().id;
            chooseTarget({
                title: tr('who_gets_access'), person: true, then: (to) => {
                    const p = { deposit: true, withdraw: false, transfer: false, manage: false };
                    ask({ title: to.name, label: tr('add'), name: 'addMember', top: () => permSwitches(p), data: () => ({ account: id, target: to.target, permissions: p }) });
                    S.sheet.perm = p;
                },
            });
        },
        member: (d) => {
            const id = cur().id, m = arr(S.slots.members?.data?.members)[d.i];
            if (!m) return;
            const p = clone(m.permissions);
            ask({ title: m.name || tr('member'), label: tr('save_permissions'), name: 'updateMember', top: () => `${permSwitches(p)}${btn(`${icon('trash', 's')}${tr(`remove_access`)}`, 'sheetAct', 'danger full')}`, data: () => ({ account: id, member: m.key, permissions: p }) });
            S.sheet.perm = p;
            S.sheet.act = () => ask({ title: tr('remove_access_2'), label: tr('remove_access'), danger: true, name: 'removeMember', top: () => note(tr('member_warning', esc(m.name || tr('this_person'))), 'warn', 'warn'), data: () => ({ account: id, member: m.key }) });
        },
        perm: (d, el) => {
            const p = S.sheet?.perm;
            if (!p || S.sheet.busy) return;
            p[d.v] = !p[d.v];
            el.classList.toggle('on', p[d.v]);
            el.setAttribute('aria-checked', p[d.v]);
        },

        // contacts and switches
        newContact: () => chooseTarget({ title: tr('new_contact'), then: (to) => to.number ? saveContact(to) : toast(tr('this_account_has_no_number'), 'bad') }),
        contact: (d) => {
            const c = arr(S.home.contacts)[d.i];
            if (!c) return;
            ask({
                title: c.name, label: tr('delete_contact'), danger: true, name: 'removeContact', data: () => ({ number: c.number }), done: setContacts,
                top: () => `${sum([[tr('account_number'), c.number]])}<div class="btns">${btn(`${icon('send', 's')}${tr(`transfer`)}`, 'sheetAct', 'primary')}${btn(`${icon('copy', 's')}${tr(`copy`)}`, 'copy', 'plain', `data-text="${esc(c.number)}"`)}</div>`,
            });
            S.sheet.act = () => { closeSheet(); S.pay.mode = 'send'; tab('pay'); useNumber(c.number); };
        },
        pref: async (d) => {
            if (S.prefBusy) return;
            S.prefBusy = true;
            const was = S.home.prefs, now = { ...was, [d.v]: !was[d.v] };
            S.home.prefs = now; render(true);
            const r = await api('prefs', { ...now, op: newOp() });
            S.prefBusy = false;
            if (!r.ok) { S.home.prefs = was; render(true); toast(r.message, 'bad'); }
        },

        // sheets
        sheetClose: () => closeSheet(), sheetGo: () => S.sheet?.go?.(), sheetPick: (d) => S.sheet?.pick?.(d.id), sheetAct: () => S.sheet?.busy || S.sheet?.act?.(),
        target: (d) => S.sheet?.choose?.(Number(d.i)), targetFound: () => S.sheet?.found?.(), phoneContact: () => S.sheet?.phone?.(),
    };

    app.addEventListener('click', (e) => {
        const el = e.target.closest('[data-act]');
        if (!el || el.disabled) return;
        if (el.dataset.act === 'sheetOut') { if (e.target === el) closeSheet(); return; }
        ACT[el.dataset.act]?.(el.dataset, el);
    });

    let searchTimer;
    const INPUT = {
        search(el) {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => { S.hist.search = el.value.trim(); if (cur().name === 'history') drawHistory(); }, 400);
        },
        from(el) { S.hist.from = el.value; drawHistory(); },
        to(el) { S.hist.to = el.value; drawHistory(); },
        amount(el) {
            const n = toInt(el.value);
            S.pay.amount = n ? String(n) : '';
            el.value = n ? group(n) : '';
            $('#amount-err', view).textContent = amountError(true);
        },
        note(el) { S.pay.note = el.value; },
        target(el) { S.sheet?.type?.(el.value); },
        name(el) { S.sheet?.name?.(el.value); },
    };
    app.addEventListener('input', (e) => INPUT[e.target.dataset?.in]?.(e.target));
    app.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
        if (sheets.contains(e.target)) S.sheet?.go?.(); else e.target.blur();
    });
    // data that came while the player was typing; the delay lets a press on a button finish first
    app.addEventListener('focusout', () => setTimeout(() => { if (dirty && !typing() && !S.sheet) render(true); }, 250));

    // ---------------------------------------------------------------- start
    let started = false;
    async function start() {
        if (started || !window.Phone.ready()) return;
        started = true;
        window.Phone.post('theme', {}).then((t) => window.Theme.set(t)).catch(() => {});
        render();
        loadHome();
    }
    window.addEventListener('message', (e) => { if (window.Phone.isReadyMessage(e.data)) start(); });
    window.Phone.onBack((dry) => {
        const can = S.sheet ? 'sheet' : S.stack.length > 1 ? 'back' : cur().name !== 'home' ? 'home' : null;
        if (!dry && can) can === 'sheet' ? closeSheet() : can === 'back' ? back() : tab('home');
        return !!can;
    });

    window.Phone.onMessage(['theme', 'changed'], (action, data) => {
        if (!started) return;
        if (action === 'theme') window.Theme.set(data);
        if (action === 'changed') S.home ? refresh() : loadHome();
    });
    const poll = setInterval(() => { start(); if (started) clearInterval(poll); }, 250);
    render();
});
