-- Texts from locales/<language>.json. English fills in whatever another language lacks.

local function load(name)
    local raw = LoadResourceFile(GetCurrentResourceName(), ('locales/%s.json'):format(name))
    local ok, data = pcall(json.decode, raw or '')
    if ok and type(data) == 'table' then return data end
    print(('^1[codefrog_bankapp] locales/%s.json is missing or broken^0'):format(name))
    return {}
end

local base = load('en')
local lang = Config.Locale ~= 'en' and load(Config.Locale) or base

local function merged(section)
    local out = {}
    for key, text in pairs(base[section] or {}) do out[key] = text end
    for key, text in pairs(lang[section] or {}) do out[key] = text end
    return out
end
local texts = merged('lua')

function HasText(key) return texts[key] ~= nil end

--- L('sent', amount, name): every %s is replaced in order
function L(key, ...)
    local args, i = { ... }, 0
    return ((texts[key] or key):gsub('%%s', function()
        i = i + 1
        return tostring(args[i] == nil and '' or args[i])
    end))
end

function LocaleForUi()
    return { lang = Config.Locale, tag = lang.tag or base.tag or 'en-GB', texts = merged('ui') }
end
