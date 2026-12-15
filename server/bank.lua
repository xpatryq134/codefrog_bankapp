-- lation_banking through its public exports only (https://lationscripts.com/docs/banking/developers).
-- Every call goes through pcall; nothing here reads or writes the bank's tables.

ESX = exports.es_extended:getSharedObject()

Bank = {}
local RES = 'lation_banking'

--- result, message, code; nil, nil, 'bank_off' | 'error' when the call could not be made
local function call(name, ...)
    if GetResourceState(RES) ~= 'started' then return nil, nil, 'bank_off' end
    local args = table.pack(...)
    local ok, result, message, code = pcall(function()
        return exports[RES][name](exports[RES], table.unpack(args, 1, args.n))
    end)
    if not ok then
        print(('^1[codefrog_bankapp] lation_banking:%s: %s^0'):format(name, result))
        return nil, nil, 'error'
    end
    return result, message, code
end
Bank.call = call

function Bank.Online() return GetResourceState(RES) == 'started' end

-- ------------------------------------------------------------------ settings from /bankadmin
local settings

local function section(name)
    local value = call('GetConfig', name)
    return type(value) == 'table' and value or {}
end

local function number(value, default)
    value = tonumber(value)
    return value and value == value and value or default
end

local function amounts(list)
    local out = {}
    for _, n in ipairs(type(list) == 'table' and list or {}) do
        n = number(n)
        if n and n > 0 and #out < 6 then out[#out + 1] = math.floor(n) end
    end
    return out
end

--- 'commands.bank' may be a plain switch or { enabled = true }
local function switch(value)
    if type(value) == 'table' then return value.enabled == true end
    return value == true
end

function Bank.Settings()
    if settings then return settings end
    if not Bank.Online() then return nil end
    local general, currency, quick = section('general'), section('currency'), section('amounts')
    if not next(general) and not next(currency) then return nil end -- the bank has not loaded its config yet
    local accounts, transfers, bills = section('accounts'), section('transfers'), section('bills')
    local requests, savings, loans, atm = section('requests'), section('savings'), section('loans'), section('atm')
    local shared = type(accounts.shared) == 'table' and accounts.shared or {}
    local terms = {}
    for _, t in ipairs(type(loans.terms) == 'table' and loans.terms or {}) do terms[#terms + 1] = number(t) end
    settings = {
        currency = { symbol = tostring(currency.symbol or '$'), suffix = currency.suffix == true, locale = tostring(currency.locale or 'pl-PL') },
        amounts = { transfer = amounts(quick.transfer), bill = amounts(quick.bill) },
        transfers = {
            min = number(transfers.min, 0), max = number(transfers.max, 0),
            offline = transfers.offline == true, maxContacts = number(transfers.maxContacts, 20),
        },
        requests = { enabled = requests.enabled == true },
        bills = {
            enabled = bills.enabled == true, employees = bills.employees == true, allowDecline = bills.allowDecline == true,
            societies = type(bills.societies) == 'table' and bills.societies or {},
        },
        shared = { enabled = shared.enabled == true, max = number(shared.maxPerPlayer, 0), allowDelete = shared.allowDelete == true },
        savings = { enabled = savings.enabled == true, rate = number(savings.rate, 0), maxBalance = number(savings.maxBalance, 0) },
        loans = {
            enabled = loans.enabled == true, min = number(loans.min, 0), max = number(loans.max, 0),
            interest = number(loans.interest, 0), terms = terms, missedLimit = number(loans.missedLimit, 3),
        },
        pin = atm.pin == true,
        anywhere = type(general.commands) == 'table' and switch(general.commands.bank),
        nearby = math.min(number(general.nearby, 5), 15),
    }
    return settings
end

AddEventHandler('lation_banking:configUpdated', function() settings = nil end)
AddEventHandler('onResourceStart', function(name) if name == RES then settings = nil end end)

--- may the app open the full bank window
function Bank.FullAllowed()
    if Config.FullBank == 'auto' then
        local s = Bank.Settings()
        return s ~= nil and s.anywhere == true
    end
    return Config.FullBank == true
end

-- 12500 -> "$12 500" or "$12,500", as the currency of the bank is set
function Bank.Money(n)
    local s = Bank.Settings()
    local c = s and s.currency or { symbol = '$', suffix = false }
    local sep = c.locale and c.locale:sub(1, 2) == 'en' and ',' or ' ' -- the same grouping as in the app
    local text = tostring(math.floor(math.abs(n))):reverse():gsub('(%d%d%d)', '%1' .. sep):reverse():gsub('^[%s,]+', '')
    return c.suffix and (text .. ' ' .. c.symbol) or (c.symbol .. text)
end

-- ------------------------------------------------------------------ people
function NameOf(x)
    local first, last = x.get and x.get('firstName') or nil, x.get and x.get('lastName') or nil
    local name = ('%s %s'):format(first or '', last or ''):match('^%s*(.-)%s*$')
    if name ~= '' then return name end
    return x.getName and x.getName() or L('unknown_person')
end

--- name of a character, online or not
function NameByIdentifier(identifier)
    local x = ESX.GetPlayerFromIdentifier(identifier)
    if x then return NameOf(x), x.source end
    local ok, row = pcall(function()
        return MySQL.single.await('SELECT firstname, lastname FROM users WHERE identifier = ? LIMIT 1', { identifier })
    end)
    if not ok or not row then return nil end
    local name = ('%s %s'):format(row.firstname or '', row.lastname or ''):match('^%s*(.-)%s*$')
    return name ~= '' and name or nil
end

-- ------------------------------------------------------------------ accounts
local ALL = { deposit = true, withdraw = true, transfer = true, manage = false }

--- every account the player can use; the personal one is first
function Bank.Accounts(identifier)
    local own, _, code = call('GetAccount', identifier)
    if code == 'bank_off' or code == 'error' then return nil, code end
    own = type(own) == 'table' and own or { balance = number(call('GetAccountBalance', identifier), 0) }
    own.id, own.type, own.role, own.permissions, own.frozen = identifier, 'personal', 'owner', ALL, own.frozen == true
    own.number = own.number or call('GetPlayerAccountNumber', identifier)
    local list = { own }
    local others = call('GetPlayerAccounts', identifier)
    if type(others) ~= 'table' then return nil, 'error' end
    for _, account in ipairs(others) do
        account.permissions = type(account.permissions) == 'table' and account.permissions or {}
        if account.id ~= identifier then list[#list + 1] = account end
    end
    return list
end

--- one account, only when the player can use it right now. The app calls the personal account 'personal'.
function Bank.Access(identifier, id)
    if type(id) ~= 'string' or #id > 80 then return nil, 'no_access' end
    if id == 'personal' then id = identifier end
    local list, code = Bank.Accounts(identifier)
    if not list then return nil, code end
    for _, account in ipairs(list) do
        if account.id == id then return account, nil, list end
    end
    return nil, 'no_access'
end

function Bank.CanManage(account)
    return account.type == 'shared' and (account.role == 'owner' or account.permissions.manage == true)
end

-- ------------------------------------------------------------------ recipients
local function plain(value) return (tostring(value or ''):gsub('[^%w]', ''):upper()) end

-- The exports find a society by its job name only, so the numbers of all societies are collected here.
local societies, societiesAt = {}, 0
local function societyByNumber(number_)
    if os.time() - societiesAt > 300 then
        societies, societiesAt = {}, os.time()
        for name in pairs(ESX.GetJobs() or {}) do
            local account = call('GetAccount', name)
            if type(account) == 'table' and account.number then societies[plain(account.number)] = name end
        end
    end
    return societies[number_] and call('GetAccount', societies[number_]) or nil
end

local function person(identifier)
    local name, source = NameByIdentifier(identifier)
    if not name then return nil, 'recipient_unknown' end
    return { id = identifier, kind = 'personal', type = 'personal', name = name, number = call('GetPlayerAccountNumber', identifier), source = source }
end

local function account(data)
    return { id = data.id, kind = 'account', type = data.type, name = data.name, number = data.number }
end

--- target = { kind = 'number' | 'phone' | 'player' | 'own', value = ... } from the app
--- -> { id, kind = 'personal' | 'account', type, name, number, source } or nil, code
function Bank.Resolve(src, identifier, target)
    if type(target) ~= 'table' then return nil, 'recipient_unknown' end
    local value = target.value
    if target.kind == 'own' then
        local own, code = Bank.Access(identifier, value)
        if not own then return nil, code end
        if own.type == 'personal' then return person(identifier) end
        return account(own)
    elseif target.kind == 'number' then
        value = plain(value)
        if #value < 4 or #value > 24 then return nil, 'recipient_unknown' end
        local owner = call('GetIdentifierByAccountNumber', value)
        if type(owner) == 'string' and owner ~= '' then return person(owner) end
        local found = call('GetAccount', value)
        if type(found) ~= 'table' or plain(found.number or found.id) ~= value then found = societyByNumber(value) end
        if type(found) ~= 'table' or not found.id then return nil, 'recipient_unknown' end
        return account(found)
    elseif target.kind == 'phone' then
        value = tostring(value or ''):gsub('%D', '')
        if #value < 3 or #value > 20 then return nil, 'recipient_unknown' end
        local phone = Phone()
        local other = phone and phone.sourceOf(value)
        local x = other and ESX.GetPlayerFromId(other)
        if not x then return nil, 'phone_offline' end
        return person(x.identifier)
    elseif target.kind == 'player' then
        local other = tonumber(value)
        local x = other and ESX.GetPlayerFromId(other)
        if not x or not Bank.Near(src, other, 5.0) then return nil, 'too_far' end
        return person(x.identifier)
    end
    return nil, 'recipient_unknown'
end

function Bank.Near(a, b, extra)
    if a == b then return false end
    local pa, pb = GetPlayerPed(a), GetPlayerPed(b)
    if not pa or pa == 0 or not pb or pb == 0 then return false end
    if GetPlayerRoutingBucket(a) ~= GetPlayerRoutingBucket(b) then return false end
    local s = Bank.Settings()
    return #(GetEntityCoords(pa) - GetEntityCoords(pb)) <= (s and s.nearby or 5.0) + (extra or 0.0)
end

-- ------------------------------------------------------------------ the open hooks file of the bank (see install/README.md)
--- An export added to lation_banking/server/utils/hooks.lua; false, nil when it is not there
local function hook(name, ...)
    if not Bank.Online() then return false end
    local args = table.pack(...)
    return pcall(function() return exports[RES][name](exports[RES], table.unpack(args, 1, args.n)) end)
end

--- Hooks.canTransact of the bank: exports skip it, so the app asks on its own
function Bank.CanTransact(data)
    local ok, allowed, message = hook('CanTransact', data)
    if ok and allowed == false then return false, message end
    return true
end

--- list of other debts (vehicle finance...), or nil when the hook export is not installed
function Bank.Ongoing(src, identifier)
    local ok, list = hook('GetOngoingPayments', src, identifier)
    return ok and type(list) == 'table' and list or nil
end

function Bank.PayOngoing(src, identifier, id)
    local ok, done, message = hook('PayOngoingPayment', src, identifier, id)
    return ok and done == true, message
end
