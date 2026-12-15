-- What the app itself remembers (contacts, sent bills, notification switches) and the limits of every player.
-- Kept in the key-value store of this resource, so no table is added to the database.

Store = {}

local function read(key)
    local raw = GetResourceKvpString(key)
    if not raw then return {} end
    local ok, value = pcall(json.decode, raw)
    return ok and type(value) == 'table' and value or {}
end

local function write(key, value) SetResourceKvp(key, json.encode(value)) end

-- ------------------------------------------------------------------ contacts: { name, number }
function Store.Contacts(identifier) return read('contacts:' .. identifier) end
function Store.SaveContacts(identifier, list) write('contacts:' .. identifier, list) end

-- ------------------------------------------------------------------ bills and requests sent from the app, newest first
function Store.Sent(identifier) return read('sent:' .. identifier) end
function Store.AddSent(identifier, entry)
    local list = Store.Sent(identifier)
    table.insert(list, 1, entry)
    while #list > Config.SentHistory do list[#list] = nil end
    write('sent:' .. identifier, list)
end

-- ------------------------------------------------------------------ notification switches of a player
local prefs = {}
function Store.Prefs(identifier)
    if not prefs[identifier] then
        local saved = read('prefs:' .. identifier)
        prefs[identifier] = { incoming = saved.incoming ~= false, outgoing = saved.outgoing ~= false, bills = saved.bills ~= false }
    end
    return prefs[identifier]
end
function Store.SavePrefs(identifier, value)
    prefs[identifier] = value
    write('prefs:' .. identifier, value)
end

-- ------------------------------------------------------------------ how often a player may ask
local buckets = {}
function Allow(src, kind)
    local rule = Config.Limits[kind]
    local now = GetGameTimer()
    buckets[src] = buckets[src] or {}
    local b = buckets[src][kind]
    if not b or now - b.at > rule.seconds * 1000 then
        buckets[src][kind] = { at = now, n = 1 }
        return true
    end
    b.n = b.n + 1
    return b.n <= rule.count
end

-- ------------------------------------------------------------------ one change at a time, and never the same one twice
local busy = {} -- [identifier] = true while something is being changed
local done = {} -- [identifier] = { [operation id] = { at, result } }

--- Runs fn once per operation id. A repeated id (a double click, a retry after a lost answer) gets the first result.
function Once(identifier, op, fn)
    if type(op) ~= 'string' or #op < 8 or #op > 64 then return { ok = false, code = 'invalid' } end
    local mine = done[identifier] or {}
    done[identifier] = mine
    local now = os.time()
    for id, entry in pairs(mine) do if now - entry.at > 900 then mine[id] = nil end end
    if mine[op] then return mine[op].result or { ok = false, code = 'busy' } end
    if busy[identifier] then return { ok = false, code = 'busy' } end

    busy[identifier], mine[op] = true, { at = now }
    local ok, result = pcall(fn)
    busy[identifier] = nil
    if not ok then
        print(('^1[codefrog_bankapp] operation of player %s: %s^0'):format(identifier, result))
        result = { ok = false, code = 'error' }
    end
    mine[op] = { at = now, result = result }
    return result
end

--- true while this player's own operation runs: the app already shows its result, so no notification is needed
function IsBusy(identifier) return busy[identifier] == true end

AddEventHandler('playerDropped', function() buckets[source] = nil end)
AddEventHandler('esx:playerDropped', function(src)
    local x = ESX.GetPlayerFromId(src)
    if x then prefs[x.identifier] = nil end
end)
