-- Registers the app on the phone (bridge/), hands its requests to the server and keeps it in the theme of lation_ui.

local APP = Config.App.identifier
local RES = GetCurrentResourceName()
local isOpen = false -- the app is on the phone's screen

-- ------------------------------------------------------------------ theme
-- The last theme lation_ui announced. getTheme() does not know a theme another script put on with setTheme,
-- so the announced one wins for as long as lation_ui runs.
local live, announced = nil, false

--- the theme the player sees, or nil for the built-in look; second value: is lation_ui running
local function currentTheme()
    if GetResourceState('lation_ui') ~= 'started' then return nil, false end
    if announced then return live, true end
    local ok, theme = pcall(function() return exports.lation_ui:getTheme() end)
    return ok and type(theme) == 'table' and theme or nil, ok
end

local function themePayload(theme, running)
    return { theme = theme, fallback = not running and Config.FallbackTheme or nil, followPhone = Config.FollowPhoneMode == true }
end

local function send(action, data)
    local phone = Phone()
    if phone then phone.send(APP, action, data) end
end

-- Fired by lation_ui when a server theme arrives, a personal theme is saved or reset, or setTheme is called.
-- nil means the built-in defaults. An app that is loaded in the phone restyles itself at once.
AddEventHandler('lation_ui:themeChanged', function(theme)
    live, announced = type(theme) == 'table' and theme or nil, true
    send('theme', themePayload(live, true))
end)

local function resendTheme() send('theme', themePayload(currentTheme())) end

-- ------------------------------------------------------------------ registration
local function appData()
    local base = ('https://cfx-nui-%s/ui/'):format(RES)
    return {
        identifier = APP,
        name = Config.App.name,
        description = L('app_description'),
        developer = Config.App.developer,
        defaultApp = Config.App.defaultApp,
        size = Config.App.size,
        ui = ('%s/ui/index.html'):format(RES),
        icon = base .. 'icon.svg',
        onOpen = function()
            isOpen = true
            resendTheme()
            send('changed')
        end,
        onClose = function() isOpen = false end,
    }
end

local registering = false
local function register()
    if registering then return end
    registering = true
    CreateThread(function()
        while not Phone() do Wait(1000) end
        Wait(500) -- the exports appear a moment after the resource starts
        local why, phone
        for attempt = 1, 20 do
            phone = Phone()
            if not phone then break end
            local added, message = phone.register(appData())
            if added then
                why = nil
                break
            end
            why = message
            -- left over from before this resource was restarted
            if attempt == 1 then phone.unregister(APP) end
            Wait(1000)
        end
        registering = false
        if why then print(('^1[%s] %s did not add the app: %s^0'):format(RES, phone and phone.resource or 'phone', why)) end
    end)
end

RegisterPhoneApp = register -- for bridges with their own ready event
register()

AddEventHandler('onClientResourceStart', function(name)
    if IsPhoneResource(name) then register() end
    if name == 'lation_ui' then SetTimeout(1500, resendTheme) end
end)

AddEventHandler('onClientResourceStop', function(name)
    if IsPhoneResource(name) then isOpen = false end
    if name == 'lation_ui' then
        live, announced = nil, false
        SetTimeout(500, resendTheme) -- the fallback theme
    end
    if name == RES then
        local phone = Phone()
        if phone then phone.unregister(APP) end
    end
end)

-- ------------------------------------------------------------------ requests of the app
RegisterNUICallback('theme', function(_, cb) cb(themePayload(currentTheme())) end)

--- language and texts of the interface, asked for once when the app loads
RegisterNUICallback('locale', function(_, cb) cb(LocaleForUi()) end)

RegisterNUICallback('api', function(body, cb)
    local name = type(body) == 'table' and body.name or nil
    local ok, result = pcall(function() return lib.callback.await('codefrog_bankapp:api', false, name, body.data) end)
    cb(ok and result or { ok = false, code = 'offline', message = L('offline') })
end)

-- yseries: typing in an input must not move the player
RegisterNUICallback('keepInput', function(body, cb)
    local phone = Phone()
    if phone and phone.keepInput then phone.keepInput(type(body) == 'table' and body.on == true) end
    cb({ ok = true })
end)

RegisterNUICallback('copy', function(body, cb)
    local text = type(body) == 'table' and tostring(body.text or '') or ''
    if text ~= '' and #text <= 40 then lib.setClipboard(text) end
    cb({ ok = true })
end)

--- Escape: the phone only hears keys in its own window, not in the frame of an app, so the app passes it on
RegisterNUICallback('close', function(_, cb)
    cb({ ok = true })
    local phone = Phone()
    if phone then phone.close() end
    local untilAt = GetGameTimer() + 400
    while GetGameTimer() < untilAt do -- the same press must not open the pause menu
        DisableControlAction(0, 199, true)
        DisableControlAction(0, 200, true)
        Wait(0)
    end
end)

--- the bank's own window: the server says whether it may be opened from the phone
RegisterNUICallback('fullBank', function(body, cb)
    local result = lib.callback.await('codefrog_bankapp:api', false, 'fullBank', { account = type(body) == 'table' and body.account or nil })
    cb(result or { ok = false })
    if not result or not result.ok then return end
    local phone = Phone()
    if phone then phone.close() end
    Wait(600) -- lets the phone give the cursor back first
    exports.lation_banking:openBank(result.account)
end)

RegisterNetEvent('codefrog_bankapp:changed', function()
    local phone = Phone()
    if isOpen or (phone and phone.unknownOpenState) then send('changed') end
end)
