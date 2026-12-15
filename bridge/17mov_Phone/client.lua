local res = '17mov_Phone'
local app -- last registered app, for the open/close callbacks

RegisterPhone(res, {
    -- no open/close callbacks in AddApplication, see AppStateChanged below
    unknownOpenState = true,

    register = function(data)
        app = data
        local ok, err = pcall(function()
            exports[res]:AddApplication({
                name = data.identifier,
                label = data.name,
                ui = 'https://cfx-nui-' .. data.ui,
                icon = data.icon,
                iconBackground = Config.FallbackTheme.accent,
                default = false,
                preInstalled = data.defaultApp,
                resourceName = GetCurrentResourceName(),
            })
        end)
        return ok, not ok and err or nil
    end,

    unregister = function(identifier)
        pcall(function() exports[res]:RemoveApplication({ name = identifier, resourceName = GetCurrentResourceName() }) end)
    end,

    send = function(identifier, action, data)
        pcall(function() exports[res]:SendAppMessage(identifier, { action = action, payload = data }) end)
    end,

    close = function()
        pcall(function() exports[res]:ClosePhone() end)
    end,
})

RegisterNetEvent('17mov_Phone:Client:Ready', function()
    if RegisterPhoneApp then RegisterPhoneApp() end
end)

-- state format isn't documented, accept bool or string
RegisterNetEvent('17mov_Phone:Client:AppStateChanged', function(appName, state)
    if not app or appName ~= app.identifier then return end
    local open = state == true or state == 'open' or state == 'opened' or state == 1
    local closed = state == false or state == 'close' or state == 'closed' or state == 0
    if open and app.onOpen then app.onOpen() elseif closed and app.onClose then app.onClose() end
end)
