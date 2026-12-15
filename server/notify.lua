-- Phone notifications about money, and a signal for an open app to refresh itself.

--- one notification on the phone of an online player
function NotifyPhone(src, text)
    local phone = Phone()
    if not Config.Notify.enabled or not phone then return end
    local ok, err = pcall(phone.notify, src, Config.App.identifier, Config.Notify.title, text, Config.Notify.save)
    if not ok then print(('^3[codefrog_bankapp] phone notification: %s^0'):format(err)) end
end

local INCOME = { deposit = true, transfer_in = true, income = true }

local queue = {} -- [src] = { { text, delta } }, sent together after a moment

local function flush(src)
    local lines = queue[src]
    queue[src] = nil
    if not lines or not GetPlayerName(src) then return end
    TriggerClientEvent('codefrog_bankapp:changed', src)
    local shown, sum = {}, 0
    for _, line in ipairs(lines) do
        if line.text then shown[#shown + 1], sum = line.text, sum + line.delta end
    end
    if #shown >= Config.Notify.group then
        return NotifyPhone(src, L('notify_group', #shown, (sum < 0 and '-' or '+') .. Bank.Money(sum)))
    end
    for _, text in ipairs(shown) do NotifyPhone(src, text) end
end

local function push(src, text, delta)
    if not queue[src] then
        queue[src] = {}
        SetTimeout(1200, function() flush(src) end)
    end
    table.insert(queue[src], { text = text, delta = delta })
end

--- online players who should hear about an account: { [src] = identifier }, type, name
local function audience(accountId)
    local x = ESX.GetPlayerFromIdentifier(accountId)
    if x then return { [x.source] = accountId }, 'personal' end
    local account = Bank.call('GetAccount', accountId)
    if type(account) ~= 'table' or account.type == 'personal' then return {}, 'personal' end -- nobody online
    local out = {}
    local function add(identifier)
        local p = identifier and ESX.GetPlayerFromIdentifier(identifier)
        if p then out[p.source] = identifier end
    end
    add(account.owner)
    for _, m in ipairs(type(account.members) == 'table' and account.members or {}) do add(m.identifier) end
    if account.type == 'society' then
        for _, p in pairs(ESX.GetExtendedPlayers('job', accountId) or {}) do
            local job = p.getJob and p.getJob() or p.job
            if job and job.grade_name == 'boss' then out[p.source] = p.identifier end
        end
    end
    return out, account.type, account.name
end

-- fired by the bank for every line of every history
AddEventHandler('lation_banking:transaction', function(tx)
    if type(tx) ~= 'table' or type(tx.accountId) ~= 'string' then return end
    ForgetStats(tx.accountId)
    local amount = tonumber(tx.amount) or 0
    local incoming = INCOME[tx.type] == true
    local players, kind, name = audience(tx.accountId)
    local enabled = Config.Notify.enabled and Config.Notify[kind] == true and amount >= Config.Notify.minAmount
    for src, identifier in pairs(players) do
        local text
        -- no notification about what the player is doing in the app right now: the app shows the result itself
        if enabled and not IsBusy(identifier) and Store.Prefs(identifier)[incoming and 'incoming' or 'outgoing'] then
            text = ('%s %s%s'):format(HasText('tx_' .. tostring(tx.type)) and L('tx_' .. tx.type) or L('tx_other'), incoming and '+' or '-', Bank.Money(amount))
            local detail = tx.counterparty or tx.note
            if detail and detail ~= '' then text = text .. ' · ' .. detail end
            if name then text = text .. (' (%s)'):format(name) end
        end
        push(src, text, incoming and amount or -amount)
    end
end)
