-- Framework bridge (server). The rest of the app only uses Fw.* and the player table it returns:
-- { source, identifier, name, job = { name, label, isboss } }
-- identifier is what lation_banking uses as the personal account id: ESX identifier, QB/Qbox citizenid.

Fw = {}

local function trim(s) return (tostring(s or ''):match('^%s*(.-)%s*$')) end

local function pick()
    local want = Config.Framework or 'auto'
    if want ~= 'auto' then return want end
    -- qbx_core also provides qb-core, so it goes first
    if GetResourceState('qbx_core') == 'started' then return 'qbox' end
    if GetResourceState('qb-core') == 'started' then return 'qb' end
    if GetResourceState('es_extended') == 'started' then return 'esx' end
end

local impl = {}

-- ------------------------------------------------------------------ ESX
impl.esx = function()
    local ESX = exports.es_extended:getSharedObject()

    local function norm(x)
        if not x then return nil end
        local first, last = x.get and x.get('firstName') or nil, x.get and x.get('lastName') or nil
        local name = trim(('%s %s'):format(first or '', last or ''))
        if name == '' then name = x.getName and x.getName() or nil end
        local job = x.getJob and x.getJob() or x.job or {}
        return {
            source = x.source,
            identifier = x.identifier,
            name = name,
            job = { name = job.name, label = job.label, isboss = job.grade_name == 'boss' },
        }
    end

    return {
        player = function(src) return norm(ESX.GetPlayerFromId(src)) end,
        byIdentifier = function(identifier) return norm(ESX.GetPlayerFromIdentifier(identifier)) end,
        offlineName = function(identifier)
            local row = MySQL.single.await('SELECT firstname, lastname FROM users WHERE identifier = ? LIMIT 1', { identifier })
            return row and trim(('%s %s'):format(row.firstname or '', row.lastname or '')) or nil
        end,
        groupNames = function()
            local out = {}
            for name in pairs(ESX.GetJobs() or {}) do out[#out + 1] = name end
            return out
        end,
        jobPlayers = function(job)
            local out = {}
            for _, x in pairs(ESX.GetExtendedPlayers('job', job) or {}) do out[#out + 1] = norm(x) end
            return out
        end,
        onUnload = function(fn)
            AddEventHandler('esx:playerDropped', function(src)
                local p = norm(ESX.GetPlayerFromId(src))
                if p then fn(p.identifier) end
            end)
        end,
    }
end

-- ------------------------------------------------------------------ QBCore / Qbox (same PlayerData)
local function qbNorm(player, jobGrades)
    local d = player and player.PlayerData
    if not d then return nil end
    local c = d.charinfo or {}
    local job = d.job or {}
    local isboss = job.isboss == true or job.bankAuth == true
    if not isboss and jobGrades then
        local level = type(job.grade) == 'table' and job.grade.level or 0
        local grades = jobGrades(job.name)
        local grade = grades and (grades[tostring(level)] or grades[level])
        isboss = grade ~= nil and (grade.isboss == true or grade.bankAuth == true)
    end
    return {
        source = d.source,
        identifier = d.citizenid,
        name = trim(('%s %s'):format(c.firstname or '', c.lastname or '')),
        job = { name = job.name, label = job.label, isboss = isboss },
    }
end

local function qbOfflineName(citizenid)
    local row = MySQL.single.await('SELECT charinfo FROM players WHERE citizenid = ? LIMIT 1', { citizenid })
    local ok, c = pcall(json.decode, row and row.charinfo or '')
    if not ok or type(c) ~= 'table' then return nil end
    return trim(('%s %s'):format(c.firstname or '', c.lastname or ''))
end

local function keys(...)
    local out, seen = {}, {}
    for _, t in ipairs({ ... }) do
        for name in pairs(type(t) == 'table' and t or {}) do
            if not seen[name] then seen[name], out[#out + 1] = true, name end
        end
    end
    return out
end

impl.qb = function()
    local QBCore = exports['qb-core']:GetCoreObject()
    -- the core object is a copy, refresh it when qb-core changes jobs/gangs
    AddEventHandler('QBCore:Server:UpdateObject', function() QBCore = exports['qb-core']:GetCoreObject() end)
    local grades = function(job) local j = QBCore.Shared.Jobs[job] return j and j.grades end
    local norm = function(p) return qbNorm(p, grades) end

    return {
        player = function(src) return norm(QBCore.Functions.GetPlayer(src)) end,
        byIdentifier = function(cid) return norm(QBCore.Functions.GetPlayerByCitizenId(cid)) end,
        offlineName = qbOfflineName,
        groupNames = function() return keys(QBCore.Shared.Jobs, QBCore.Shared.Gangs) end,
        jobPlayers = function(job)
            local out = {}
            for _, p in pairs(QBCore.Functions.GetQBPlayers() or {}) do
                local n = norm(p)
                if n and n.job.name == job then out[#out + 1] = n end
            end
            return out
        end,
        onUnload = function(fn)
            AddEventHandler('QBCore:Server:OnPlayerUnload', function(src)
                local p = norm(QBCore.Functions.GetPlayer(src))
                if p then fn(p.identifier) end
            end)
        end,
    }
end

impl.qbox = function()
    local qbx = exports.qbx_core
    local grades = function(job) local j = qbx:GetJob(job) return j and j.grades end
    local norm = function(p) return qbNorm(p, grades) end

    return {
        player = function(src) return norm(qbx:GetPlayer(src)) end,
        byIdentifier = function(cid) return norm(qbx:GetPlayerByCitizenId(cid)) end,
        offlineName = qbOfflineName,
        groupNames = function() return keys(qbx:GetJobs(), qbx:GetGangs()) end,
        jobPlayers = function(job)
            local out = {}
            for _, p in pairs(qbx:GetQBPlayers() or {}) do
                local n = norm(p)
                if n and n.job.name == job then out[#out + 1] = n end
            end
            return out
        end,
        onUnload = function(fn)
            AddEventHandler('QBCore:Server:OnPlayerUnload', function(src)
                local p = norm(qbx:GetPlayer(src))
                if p then fn(p.identifier) end
            end)
        end,
    }
end

-- ------------------------------------------------------------------ public
local name = pick()
local active = name and impl[name] and impl[name]()
if not active then
    print(('^1[%s] no supported framework found (Config.Framework = %s)^0'):format(GetCurrentResourceName(), tostring(Config.Framework)))
    active = setmetatable({}, { __index = function() return function() end end })
end
Fw.name = name

local function safe(fn, ...)
    local ok, a = pcall(fn, ...)
    if ok then return a end
    print(('^1[%s] framework: %s^0'):format(GetCurrentResourceName(), a))
end

function Fw.Player(src) return safe(active.player, src) end
function Fw.ByIdentifier(identifier) return identifier and safe(active.byIdentifier, identifier) or nil end
function Fw.OfflineName(identifier) return identifier and safe(active.offlineName, identifier) or nil end
function Fw.GroupNames() return safe(active.groupNames) or {} end
function Fw.JobPlayers(job) return safe(active.jobPlayers, job) or {} end
function Fw.OnUnload(fn) safe(active.onUnload, fn) end
