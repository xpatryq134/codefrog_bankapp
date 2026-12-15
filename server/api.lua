-- Everything the app can ask for. The phone only sends what the player typed: who they are, which accounts they
-- may use, the limits and the amounts are all read again here before anything happens.

local function fail(code, message) return { ok = false, code = code, message = message or (HasText('err_' .. tostring(code)) and L('err_' .. code)) or L('err_failed') } end

-- ------------------------------------------------------------------ cleaning what the phone sent
local MAX = 2000000000

local function cleanAmount(value)
    value = tonumber(value)
    if not value or value ~= value or value < 1 or value > MAX or value ~= math.floor(value) then return nil end
    return math.floor(value)
end

local function cleanText(value, max)
    if type(value) ~= 'string' or #value > 1000 or not utf8.len(value) then return nil end
    value = value:gsub('[%c<>]', ' '):gsub('%s+', ' '):match('^%s*(.-)%s*$')
    if value == '' then return nil end
    if utf8.len(value) > max then value = value:sub(1, utf8.offset(value, max + 1) - 1) end
    return value
end

local function cleanDate(value)
    return type(value) == 'string' and value:match('^%d%d%d%d%-%d%d%-%d%d$') or nil
end

-- ------------------------------------------------------------------ what goes to the phone
local INCOME = { deposit = true, transfer_in = true, income = true }

--- the app never sees character identifiers: the personal account is called 'personal', members get a key
local function appId(account, identifier) return account.id == identifier and 'personal' or account.id end
local function memberKey(identifier) return ('m%d'):format(joaat(identifier)) end

local function accountOut(account, identifier)
    local personal = account.type == 'personal'
    return {
        id = appId(account, identifier), type = account.type, number = account.number,
        name = personal and L('personal_name') or account.name,
        balance = account.balance or 0, frozen = account.frozen == true, role = account.role,
        canSend = account.permissions.transfer == true and account.frozen ~= true,
        canManage = Bank.CanManage(account),
        members = not personal and type(account.members) == 'table' and #account.members or 0,
    }
end

local function transactionOut(t)
    local actor = t.actor
    if actor == GetCurrentResourceName() then actor = L('app_name') end
    return {
        id = t.id, type = t.type, incoming = INCOME[t.type] == true, amount = t.amount, balanceAfter = t.balanceAfter,
        note = t.note, who = t.counterparty, whoNumber = t.counterpartyAccount, actor = actor, reference = t.reference, at = t.createdAt,
    }
end

local function billOut(bill, account, identifier)
    local sale
    if type(bill.sale) == 'table' and type(bill.sale.lines) == 'table' then
        sale = { lines = {}, subtotal = bill.sale.subtotal, tax = bill.sale.tax, taxRate = bill.sale.taxRate }
        for i, line in ipairs(bill.sale.lines) do
            if i > 30 then break end
            sale.lines[i] = { label = line.label, qty = line.qty, price = line.price }
        end
    end
    local own = account.id == identifier
    return {
        id = bill.id, kind = bill.kind, amount = bill.amount, note = bill.note, status = bill.status, issuer = bill.issuer,
        reference = bill.reference, createdAt = bill.createdAt, dueAt = bill.dueAt, paidAt = bill.paidAt, repeatDays = bill.repeatDays,
        sale = sale, account = appId(account, identifier), accountName = not own and account.name or nil,
    }
end

-- ------------------------------------------------------------------ shared checks
--- the account money is taken from; the rule is the one of the bank's own pages: it must allow transfers and not be frozen
local function payer(ctx, id, amount)
    local account, code = Bank.Access(ctx.identifier, id)
    if not account then return nil, code end
    if account.permissions.transfer ~= true then return nil, 'no_permission' end
    if account.frozen then return nil, 'frozen' end
    if (account.balance or 0) < amount then return nil, 'insufficient_funds' end
    return account
end

--- waits for the player's PIN when the amount asks for it
local function pinOk(ctx, amount)
    if not Config.Pin.enabled or amount < Config.Pin.from or not ctx.settings.pin then return true end
    return Bank.call('RequestPin', ctx.src) == true
end

--- the same character must still be there after a wait
local function stillHere(ctx)
    local x = ESX.GetPlayerFromId(ctx.src)
    return x ~= nil and x.identifier == ctx.identifier
end

-- ------------------------------------------------------------------ handlers: Read only looks, Write changes something
local Read, Write = {}, {}

--- societies the player may send bills from
local function billing(ctx, accounts)
    local out, seen, rules = {}, {}, ctx.settings.bills
    if not rules.enabled then return out end
    local function add(id, name)
        local society = rules.societies[id]
        if type(society) ~= 'table' or seen[id] then return end
        seen[id] = true
        local presets = {}
        for _, p in ipairs(type(society.presets) == 'table' and society.presets or {}) do
            if type(p.label) == 'string' then presets[#presets + 1] = { label = p.label, amount = tonumber(p.amount) or 0 } end
        end
        out[#out + 1] = { id = id, name = name, cut = tonumber(society.cut) or 0, presets = presets }
    end
    for _, account in ipairs(accounts) do
        if account.type == 'society' and account.role == 'boss' then add(account.id, account.name) end
    end
    if rules.employees then
        local job = ctx.x.getJob and ctx.x.getJob() or ctx.x.job
        if job and job.name then add(job.name, job.label or job.name) end
    end
    return out
end

--- unpaid bills of every account the player may pay from
local function openBills(ctx, accounts)
    local out, s = {}, ctx.settings
    for _, account in ipairs(accounts) do
        if account.permissions.transfer == true and account.type ~= 'savings' then
            local list, _, code = Bank.call('GetBills', account.id, 'unpaid')
            if code then return nil, code end
            for _, bill in ipairs(type(list) == 'table' and list or {}) do
                if (bill.kind == 'request' and s.requests.enabled) or (bill.kind ~= 'request' and s.bills.enabled) then
                    out[#out + 1] = { bill = bill, account = account }
                end
            end
        end
    end
    return out
end

function Read.home(ctx)
    local accounts, code = Bank.Accounts(ctx.identifier)
    if not accounts then return fail(code) end
    local s, list = ctx.settings, {}
    local ownShared, hasSavings = 0, false
    for i, account in ipairs(accounts) do
        list[i] = accountOut(account, ctx.identifier)
        if account.type == 'shared' and account.role == 'owner' then ownShared = ownShared + 1 end
        if account.type == 'savings' and account.role == 'owner' then hasSavings = true end
    end
    return {
        ok = true, name = NameOf(ctx.x), accounts = list, billing = billing(ctx, accounts), openBills = #(openBills(ctx, accounts) or {}),
        contacts = Store.Contacts(ctx.identifier), prefs = Store.Prefs(ctx.identifier), fullBank = Bank.FullAllowed(),
        currency = s.currency, amounts = s.amounts, noteLength = Config.NoteLength, notify = Config.Notify.enabled,
        limits = {
            min = s.transfers.min, max = s.transfers.max, contacts = s.transfers.maxContacts,
            shared = s.shared.max, ownShared = ownShared, rate = s.savings.rate, savingsMax = s.savings.maxBalance,
        },
        features = {
            bills = s.bills.enabled, requests = s.requests.enabled, loans = s.loans.enabled, allowDecline = s.bills.allowDecline,
            shared = s.shared.enabled, savings = s.savings.enabled, hasSavings = hasSavings, closeShared = s.shared.allowDelete,
            pin = s.pin, pinFrom = Config.Pin.enabled and s.pin and Config.Pin.from or nil,
        },
    }
end

local GROUPS = {
    income = { 'deposit', 'transfer_in', 'income' },
    expense = { 'withdraw', 'transfer_out', 'expense' },
    transfer = { 'transfer_in', 'transfer_out' },
    cash = { 'deposit', 'withdraw' },
}

function Read.history(ctx, data)
    local account, code = Bank.Access(ctx.identifier, data.account)
    if not account then return fail(code) end
    local page = math.max(1, math.min(500, math.floor(tonumber(data.page) or 1)))
    local search = cleanText(data.search, 40)
    if search then search = search:gsub('[%%\\]', '') end
    local result, _, why = Bank.call('GetTransactions', account.id, {
        page = page, perPage = 25,
        filters = { types = GROUPS[data.group], search = search, dateFrom = cleanDate(data.from), dateTo = cleanDate(data.to) },
    })
    if type(result) ~= 'table' then return fail(why or 'bank_off') end
    local out = {}
    for i, t in ipairs(result.transactions or {}) do out[i] = transactionOut(t) end
    local p = result.pagination or {}
    return { ok = true, items = out, page = page, pages = p.totalPages or 1, total = p.total or #out, summary = result.summary }
end

-- ------------------------------------------------------------------ statistics
local RANGES = {
    ['24h'] = { span = 86400, bucket = 3600 },
    ['7d'] = { span = 7 * 86400, bucket = 86400 },
    ['30d'] = { span = 30 * 86400, bucket = 86400 },
}
local statsCache = {} -- [account id .. range] = { at, result }

--- called after every new line in the history of an account
function ForgetStats(accountId)
    for range in pairs(RANGES) do statsCache[accountId .. '|' .. range] = nil end
end

--- who the money came from or went to; without a counterparty the first part of the note
local function groupOf(t)
    local label = t.counterparty
    if not label and type(t.note) == 'string' then label = t.note:gsub(' · .*$', ''):gsub(' %- .*$', '') end
    label = label and label:match('^%s*(.-)%s*$')
    return label and label ~= '' and label or L('other')
end

--- the five largest groups and the sum of the rest
local function top(groups)
    local list = {}
    for _, g in pairs(groups) do list[#list + 1] = g end
    table.sort(list, function(a, b)
        if a.amount == b.amount then return a.label < b.label end
        return a.amount > b.amount
    end)
    local out, other = {}, 0
    for i, g in ipairs(list) do
        if i <= 5 then out[i] = g else other = other + g.amount end
    end
    return out, other
end

function Read.stats(ctx, data)
    local range = RANGES[data.range]
    if not range then return fail('invalid') end
    local account, code = Bank.Access(ctx.identifier, data.account)
    if not account then return fail(code) end
    local key, now = account.id .. '|' .. data.range, os.time()
    for k, c in pairs(statsCache) do if now - c.at >= 30 then statsCache[k] = nil end end
    if statsCache[key] then return statsCache[key].result end

    local since, count = now - range.span, range.span // range.bucket
    local flow = {}
    for i = 1, count do flow[i] = { at = since + i * range.bucket, income = 0, expense = 0 } end
    local income, expense, sources, spend, rows, partial = 0, 0, {}, {}, 0, false

    local page = 1
    while true do
        local result, _, why = Bank.call('GetTransactions', account.id, { page = page, perPage = 500, filters = { dateFrom = os.date('%Y-%m-%d', since) } })
        if type(result) ~= 'table' then return fail(why or 'bank_off') end
        for _, t in ipairs(result.transactions or {}) do
            local at, amount = tonumber(t.createdAt) or 0, tonumber(t.amount) or 0
            if at >= since then
                rows = rows + 1
                local bucket = flow[math.max(1, math.min(count, math.floor((at - since) / range.bucket) + 1))]
                local incoming = INCOME[t.type] == true
                local groups = incoming and sources or spend
                if incoming then
                    income, bucket.income = income + amount, bucket.income + amount
                else
                    expense, bucket.expense = expense + amount, bucket.expense + amount
                end
                local label = groupOf(t)
                local g = groups[label:lower()] or { label = label, amount = 0, count = 0 }
                groups[label:lower()] = g
                g.amount, g.count = g.amount + amount, g.count + 1
            end
        end
        local pages = result.pagination and result.pagination.totalPages or 1
        if page >= pages then break end
        if page * 500 >= Config.StatsRows then partial = true break end
        page = page + 1
    end

    -- the balance is known now, so the chart is walked back from it
    local balance = account.balance or 0
    for i = count, 1, -1 do
        flow[i].balance = balance
        balance = balance - flow[i].income + flow[i].expense
    end

    local before
    if data.range ~= '24h' then
        before = Bank.call('GetTransactions', account.id, { page = 1, perPage = 1, filters = {
            dateFrom = os.date('%Y-%m-%d', since - range.span), dateTo = os.date('%Y-%m-%d', since - 86400) } })
    end
    local topIn, otherIn = top(sources)
    local topOut, otherOut = top(spend)
    local result = {
        ok = true, range = data.range, flow = flow, start = balance, income = income, expense = expense, rows = rows, partial = partial,
        previous = type(before) == 'table' and before.summary or nil,
        sources = topIn, otherIn = otherIn, spend = topOut, otherOut = otherOut,
    }
    statsCache[key] = { at = now, result = result }
    return result
end

-- ------------------------------------------------------------------ recipients
function Read.lookup(ctx, data)
    local to, code = Bank.Resolve(ctx.src, ctx.identifier, data.target)
    if not to then return fail(code) end
    local offline = to.kind == 'personal' and not to.source and not ctx.settings.transfers.offline
    return { ok = true, name = to.name, number = to.number, kind = to.kind, type = to.type, offline = offline, self = to.id == ctx.identifier }
end

function Read.nearby(ctx)
    local out = {}
    for _, id in ipairs(GetPlayers()) do
        id = tonumber(id)
        if Bank.Near(ctx.src, id) then
            local x = ESX.GetPlayerFromId(id)
            if x then out[#out + 1] = { id = id, name = NameOf(x) } end
        end
    end
    return { ok = true, people = out }
end

--- people and accounts the player sent money to lately
function Read.recent(ctx, data)
    local account, code = Bank.Access(ctx.identifier, data.account)
    if not account then return fail(code) end
    local result = Bank.call('GetTransactions', account.id, { page = 1, perPage = 60, filters = { types = { 'transfer_out' } } })
    local out, seen = {}, {}
    for _, t in ipairs(type(result) == 'table' and result.transactions or {}) do
        local number = t.counterpartyAccount
        if number and not seen[number] and #out < 8 then
            seen[number] = true
            out[#out + 1] = { name = t.counterparty or number, number = number }
        end
    end
    return { ok = true, people = out }
end

-- ------------------------------------------------------------------ transfers
function Write.transfer(ctx, data)
    local amount = cleanAmount(data.amount)
    if not amount then return fail('invalid_amount') end
    local limits = ctx.settings.transfers
    if limits.min > 0 and amount < limits.min then return fail('transfer_min', L('transfer_min', Bank.Money(limits.min))) end
    if limits.max > 0 and amount > limits.max then return fail('transfer_max', L('transfer_max', Bank.Money(limits.max))) end
    local from, code = payer(ctx, data.from, amount)
    if not from then return fail(code) end
    local to, why = Bank.Resolve(ctx.src, ctx.identifier, data.target)
    if not to then return fail(why) end
    if to.id == from.id then return fail('same_account') end
    if to.type == 'savings' then return fail('savings_branch') end -- the bank's own rule, its exports do not check it
    if to.kind == 'personal' and not to.source and not limits.offline then return fail('recipient_offline') end
    local allowed, message = Bank.CanTransact({ source = ctx.src, action = 'transfer', accountId = from.id, amount = amount, target = to.id })
    if not allowed then return fail('denied', message) end

    if not pinOk(ctx, amount) then return fail('pin') end
    if not stillHere(ctx) then return fail('no_access') end
    from, code = payer(ctx, data.from, amount) -- the PIN took a while, the account is checked again
    if not from then return fail(code) end

    local ok, _, refused = Bank.call('TransferMoney', from.id, to.id, amount, cleanText(data.note, Config.NoteLength))
    if ok ~= true then return fail(refused or 'failed') end
    return { ok = true, message = L('sent', Bank.Money(amount), to.name) }
end

-- ------------------------------------------------------------------ bills and requests
function Read.bills(ctx, data)
    local accounts, code = Bank.Accounts(ctx.identifier)
    if not accounts then return fail(code) end
    local out = {}

    if data.tab == 'sent' then
        local lists = {}
        for _, entry in ipairs(Store.Sent(ctx.identifier)) do
            lists[entry.target] = lists[entry.target] or Bank.call('GetBills', entry.target) or {}
            local status
            for _, bill in ipairs(lists[entry.target]) do if bill.id == entry.id then status = bill.status end end
            out[#out + 1] = { id = entry.id, kind = entry.kind, amount = entry.amount, note = entry.note, to = entry.name,
                accountName = entry.from, createdAt = entry.at, status = status or 'unknown' }
        end
        return { ok = true, items = out }
    end

    if data.tab == 'history' then
        for _, account in ipairs(accounts) do
            if account.permissions.transfer == true and account.type ~= 'savings' then
                for _, bill in ipairs(Bank.call('GetBills', account.id) or {}) do
                    if bill.status ~= 'unpaid' then out[#out + 1] = billOut(bill, account, ctx.identifier) end
                end
            end
        end
        table.sort(out, function(a, b) return (a.id or 0) > (b.id or 0) end)
        while #out > 60 do out[#out] = nil end
        return { ok = true, items = out }
    end

    local open, why = openBills(ctx, accounts)
    if not open then return fail(why) end
    for i, entry in ipairs(open) do out[i] = billOut(entry.bill, entry.account, ctx.identifier) end
    table.sort(out, function(a, b) return (a.dueAt or math.huge) < (b.dueAt or math.huge) end)

    local ongoing = {}
    for _, o in ipairs(Bank.Ongoing(ctx.src, ctx.identifier) or {}) do
        if #ongoing < 20 and type(o) == 'table' and o.id and o.label then
            ongoing[#ongoing + 1] = { id = tostring(o.id), label = o.label, note = o.note, amount = o.amount, remaining = o.remaining,
                dueAt = o.dueAt, progress = o.progress, warning = o.warning == true, payable = o.payable == true }
        end
    end
    return { ok = true, items = out, ongoing = ongoing }
end

function Write.payBill(ctx, data)
    local id = tonumber(data.id)
    if not id then return fail('invalid') end
    local accounts, code = Bank.Accounts(ctx.identifier)
    if not accounts then return fail(code) end
    local open, why = openBills(ctx, accounts)
    if not open then return fail(why) end
    local entry
    for _, e in ipairs(open) do if e.bill.id == id then entry = e end end
    if not entry then return fail('bill_settled') end
    local amount = entry.bill.amount
    if amount ~= tonumber(data.amount) then return fail('bill_changed') end

    -- a bill sent to an account is paid from that account, a bill sent to the player from any account they may use
    local payFrom = entry.account.id == ctx.identifier and (data.account or 'personal') or entry.account.id
    local from
    from, why = payer(ctx, payFrom, amount)
    if not from then return fail(why) end
    local allowed, message = Bank.CanTransact({ source = ctx.src, action = 'bill', accountId = from.id, amount = amount, target = entry.bill.accountId })
    if not allowed then return fail('denied', message) end

    if not pinOk(ctx, amount) then return fail('pin') end
    if not stillHere(ctx) then return fail('no_access') end
    from, why = payer(ctx, payFrom, amount)
    if not from then return fail(why) end

    local ok, _, refused = Bank.call('PayBill', id, from.id ~= ctx.identifier and from.id or nil)
    if ok ~= true then return fail(refused or 'failed') end
    return { ok = true, message = L('paid', Bank.Money(amount)) }
end

--- data.from = society id for a bill, nil for a request that pays the player's own account
function Write.createBill(ctx, data)
    local s = ctx.settings
    local amount = cleanAmount(data.amount)
    if not amount then return fail('invalid_amount') end
    if s.transfers.max > 0 and amount > s.transfers.max then return fail('transfer_max', L('amount_max', Bank.Money(s.transfers.max))) end
    local request = data.from == nil
    local society
    if request then
        if not s.requests.enabled then return fail('requests_disabled') end
    else
        if not s.bills.enabled then return fail('bills_disabled') end
        local accounts, code = Bank.Accounts(ctx.identifier)
        if not accounts then return fail(code) end
        for _, b in ipairs(billing(ctx, accounts)) do if b.id == data.from then society = b end end
        if not society then return fail('bill_nothing') end
    end
    local to, code = Bank.Resolve(ctx.src, ctx.identifier, data.target)
    if not to then return fail(code) end
    if request and to.kind ~= 'personal' then return fail('request_person') end
    if to.type == 'savings' then return fail('not_billable') end
    if to.id == (request and ctx.identifier or society.id) then return fail('same_account') end

    local open = 0
    for _, bill in ipairs(Bank.call('GetBills', to.id, 'unpaid') or {}) do if bill.issuerId == ctx.identifier then open = open + 1 end end
    if open >= Config.OpenBillLimit then return fail('bill_open_limit') end

    local note = cleanText(data.note, Config.NoteLength)
    local issuer = request and NameOf(ctx.x) or society.name
    local id, why = Bank.call('CreateBill', {
        target = to.id, amount = amount, note = note, account = request and ctx.identifier or society.id, issuer = issuer, issuerId = ctx.identifier,
    })
    if not id then return fail(why or 'failed', not why and L('bill_refused') or nil) end
    Store.AddSent(ctx.identifier, { id = id, target = to.id, name = to.name, kind = request and 'request' or 'bill', amount = amount,
        note = note, from = society and society.name or nil, at = os.time() })
    if to.source and Store.Prefs(to.id).bills then
        NotifyPhone(to.source, L(request and 'notify_request' or 'notify_bill', issuer, Bank.Money(amount)))
    end
    return { ok = true, message = L(request and 'request_sent' or 'bill_sent', to.name) }
end

function Write.cancelBill(ctx, data)
    local id, target = tonumber(data.id), nil
    for _, entry in ipairs(Store.Sent(ctx.identifier)) do if entry.id == id then target = entry.target end end
    if not target then return fail('bill_settled') end
    for _, bill in ipairs(Bank.call('GetBills', target, 'unpaid') or {}) do
        if bill.id == id and bill.issuerId == ctx.identifier then
            if Bank.call('CancelBill', id) ~= true then return fail('bill_settled') end
            return { ok = true, message = L('cancelled') }
        end
    end
    return fail('bill_settled')
end

function Write.payOngoing(ctx, data)
    for _, o in ipairs(Bank.Ongoing(ctx.src, ctx.identifier) or {}) do
        if tostring(o.id) == data.id and o.payable then
            local amount = tonumber(o.amount) or 0
            local allowed, message = Bank.CanTransact({ source = ctx.src, action = 'bill', accountId = ctx.identifier, amount = amount })
            if not allowed then return fail('denied', message) end
            if not pinOk(ctx, amount) then return fail('pin') end
            if not stillHere(ctx) then return fail('no_access') end
            local ok, text = Bank.PayOngoing(ctx.src, ctx.identifier, o.id)
            if not ok then return fail('failed', type(text) == 'string' and text or L('payment_failed')) end
            return { ok = true, message = L('ongoing_paid', o.label) }
        end
    end
    return fail('ongoing_gone')
end

-- ------------------------------------------------------------------ accounts
local function opened(account, code)
    if type(account) ~= 'table' then return fail(code or 'failed', not code and L('open_failed') or nil) end
    return { ok = true, message = L('opened'), account = account.id }
end

function Write.createShared(ctx, data)
    local rules = ctx.settings.shared
    if not rules.enabled then return fail('shared_disabled') end
    local name = cleanText(data.name, 40)
    if not name or utf8.len(name) < 2 then return fail('invalid_name') end
    local accounts, code = Bank.Accounts(ctx.identifier)
    if not accounts then return fail(code) end
    local own = 0
    for _, a in ipairs(accounts) do
        if a.type == 'shared' and a.role == 'owner' then
            own = own + 1
            if tostring(a.name):lower() == name:lower() then return fail('exists') end
        end
    end
    if rules.max > 0 and own >= rules.max then return fail('max_accounts') end
    return opened(Bank.call('CreateAccount', { type = 'shared', name = name, owner = ctx.identifier }))
end

function Write.createSavings(ctx)
    if not ctx.settings.savings.enabled then return fail('savings_disabled') end
    local accounts, code = Bank.Accounts(ctx.identifier)
    if not accounts then return fail(code) end
    for _, a in ipairs(accounts) do if a.type == 'savings' and a.role == 'owner' then return fail('savings_exists') end end
    return opened(Bank.call('CreateAccount', { type = 'savings', name = L('savings_name'), owner = ctx.identifier }))
end

local function managed(ctx, id)
    local account, code = Bank.Access(ctx.identifier, id)
    if not account then return nil, code end
    if not Bank.CanManage(account) then return nil, 'no_permission' end
    return account
end

local PERMISSIONS = { 'deposit', 'withdraw', 'transfer', 'manage' }
local function cleanPermissions(value)
    local out = {}
    for _, p in ipairs(PERMISSIONS) do out[p] = type(value) == 'table' and value[p] == true end
    return out
end

local function findMember(account, key)
    for _, m in ipairs(Bank.call('GetAccountMembers', account.id) or {}) do
        if memberKey(m.identifier) == key then return m end
    end
end

function Read.members(ctx, data)
    local account, code = managed(ctx, data.account)
    if not account then return fail(code) end
    local out = {}
    for i, m in ipairs(Bank.call('GetAccountMembers', account.id) or {}) do
        out[i] = { key = memberKey(m.identifier), name = m.name, permissions = cleanPermissions(m.permissions), me = m.identifier == ctx.identifier }
    end
    return { ok = true, members = out, owner = account.owner and (NameByIdentifier(account.owner)) or nil }
end

function Write.rename(ctx, data)
    local account, code = managed(ctx, data.account)
    if not account then return fail(code) end
    local name = cleanText(data.name, 40)
    if not name or utf8.len(name) < 2 then return fail('invalid_name') end
    if Bank.call('RenameAccount', account.id, name) ~= true then return fail('failed', L('rename_failed')) end
    return { ok = true, message = L('renamed') }
end

function Write.addMember(ctx, data)
    local account, code = managed(ctx, data.account)
    if not account then return fail(code) end
    local to, why = Bank.Resolve(ctx.src, ctx.identifier, data.target)
    if not to then return fail(why) end
    if to.kind ~= 'personal' then return fail('member_person') end
    if to.id == account.owner then return fail('already_member') end
    if Bank.call('AddAccountMember', account.id, to.id, cleanPermissions(data.permissions)) ~= true then return fail('already_member') end
    if to.source then NotifyPhone(to.source, L('notify_access', account.name)) end
    return { ok = true, message = L('member_added', to.name) }
end

function Write.updateMember(ctx, data)
    local account, code = managed(ctx, data.account)
    if not account then return fail(code) end
    local m = findMember(account, data.member)
    if not m or Bank.call('UpdateAccountMember', account.id, m.identifier, cleanPermissions(data.permissions)) ~= true then return fail('member_gone') end
    return { ok = true, message = L('permissions_saved') }
end

function Write.removeMember(ctx, data)
    local account, code = managed(ctx, data.account)
    if not account then return fail(code) end
    local m = findMember(account, data.member)
    if not m or Bank.call('RemoveAccountMember', account.id, m.identifier) ~= true then return fail('member_gone') end
    return { ok = true, message = L('member_removed') }
end

function Write.leave(ctx, data)
    local account, code = Bank.Access(ctx.identifier, data.account)
    if not account then return fail(code) end
    if account.type ~= 'shared' or account.role ~= 'member' then return fail('no_permission') end
    if Bank.call('RemoveAccountMember', account.id, ctx.identifier) ~= true then return fail('member_gone') end
    return { ok = true, message = L('left') }
end

--- DeleteAccount does not pay the balance out, so it is moved to the owner first
function Write.close(ctx, data)
    local account, code = Bank.Access(ctx.identifier, data.account)
    if not account then return fail(code) end
    if account.type ~= 'shared' and account.type ~= 'savings' then return fail('no_permission') end
    if account.role ~= 'owner' then return fail('owner_only') end
    if account.type == 'shared' and not ctx.settings.shared.allowDelete then return fail('delete_disabled') end
    if account.frozen then return fail('frozen') end
    for _ = 1, 3 do -- somebody may pay in while it is being closed
        local balance = tonumber((Bank.call('GetAccountBalance', account.id)))
        if not balance then return fail('bank_off') end
        if balance <= 0 then
            if Bank.call('DeleteAccount', account.id) ~= true then return fail('failed', L('close_failed')) end
            return { ok = true, message = L('closed') }
        end
        local ok, _, refused = Bank.call('TransferMoney', account.id, ctx.identifier, math.floor(balance), L('close_note', account.name))
        if ok ~= true then return fail(refused or 'failed') end
    end
    return fail('busy', L('close_busy'))
end

-- ------------------------------------------------------------------ loans, contacts, switches
function Read.loans(ctx)
    local s = ctx.settings.loans
    local loan, _, code = Bank.call('GetLoan', ctx.identifier)
    if code then return fail(code) end
    if type(loan) == 'table' then
        loan = { principal = loan.principal, interest = loan.interest, total = loan.total, remaining = loan.remaining, paid = loan.paid,
            installment = loan.installment, termDays = loan.termDays, nextDue = loan.nextDue, missed = loan.missed, status = loan.status }
    else
        loan = nil
    end
    return { ok = true, loan = loan, missedLimit = s.missedLimit,
        offer = s.enabled and { min = s.min, max = s.max, interest = s.interest, terms = s.terms } or nil }
end

function Write.saveContact(ctx, data)
    local name = cleanText(data.name, 30)
    if not name or utf8.len(name) < 2 then return fail('invalid_name', L('contact_name')) end
    local to, code = Bank.Resolve(ctx.src, ctx.identifier, data.target)
    if not to then return fail(code) end
    if not to.number then return fail('recipient_unknown') end
    local list = Store.Contacts(ctx.identifier)
    for _, c in ipairs(list) do if c.number == to.number then return fail('contact_exists') end end
    local max = ctx.settings.transfers.maxContacts
    if #list >= (max > 0 and max or 50) then return fail('max_contacts') end
    list[#list + 1] = { name = name, number = to.number }
    table.sort(list, function(a, b) return a.name:lower() < b.name:lower() end)
    Store.SaveContacts(ctx.identifier, list)
    return { ok = true, message = L('contact_saved'), contacts = list }
end

function Write.removeContact(ctx, data)
    local list = Store.Contacts(ctx.identifier)
    for i = #list, 1, -1 do if list[i].number == data.number then table.remove(list, i) end end
    Store.SaveContacts(ctx.identifier, list)
    return { ok = true, message = L('contact_removed'), contacts = list }
end

function Write.prefs(ctx, data)
    local value = { incoming = data.incoming == true, outgoing = data.outgoing == true, bills = data.bills == true }
    Store.SavePrefs(ctx.identifier, value)
    return { ok = true, prefs = value }
end

--- permission to open the bank's own window; the client opens it and the bank checks everything again
function Read.fullBank(ctx, data)
    if not Bank.FullAllowed() then return fail('branch') end
    if not data.account or data.account == 'personal' then return { ok = true } end
    local account, code = Bank.Access(ctx.identifier, data.account)
    if not account then return fail(code) end
    return { ok = true, account = account.id }
end

-- ------------------------------------------------------------------ the one way in
local function hasPhone(src)
    local phone = Phone()
    return phone ~= nil and phone.numberOf(src) ~= nil
end

lib.callback.register('codefrog_bankapp:api', function(src, name, data)
    local write = type(name) == 'string' and Write[name] or nil
    local read = type(name) == 'string' and Read[name] or nil
    if not write and not read then return fail('invalid') end
    if not Allow(src, write and 'writes' or 'reads') then return fail('rate') end
    data = type(data) == 'table' and data or {}
    local x = ESX.GetPlayerFromId(src)
    if not x then return fail('no_access') end
    if not hasPhone(src) then return fail('phone') end
    local settings = Bank.Settings()
    if not settings then return fail('bank_off') end
    local ctx = { src = src, x = x, identifier = x.identifier, settings = settings }

    if write then
        local result = Once(x.identifier, data.op, function() return write(ctx, data) end)
        if not result.ok and not result.message then result = fail(result.code) end
        return result
    end
    local ok, result = pcall(read, ctx, data)
    if ok then return result end
    print(('^1[codefrog_bankapp] %s: %s^0'):format(name, result))
    return fail('error', L('read_failed'))
end)
