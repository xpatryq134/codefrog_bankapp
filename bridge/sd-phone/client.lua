local res = 'sd-phone'

RegisterPhone(res, {
    register = function(app)
        local ok, added, err = pcall(function()
            return exports[res]:addCustomApp({
                identifier = app.identifier,
                name = app.name,
                description = app.description,
                developer = app.developer,
                defaultApp = app.defaultApp,
                size = app.size,
                ui = app.ui,
                icon = app.icon,
                fixBlur = true,
                onOpen = app.onOpen,
                onClose = app.onClose,
            })
        end)
        if ok and added then return true end
        return false, ok and err or added
    end,

    unregister = function(identifier)
        pcall(function() exports[res]:removeCustomApp(identifier) end)
    end,

    send = function(identifier, action, data)
        pcall(function() exports[res]:sendCustomAppMessage(identifier, { action = action, data = data }) end)
    end,

    close = function()
        pcall(function() exports[res]:close() end)
    end,
})

-- fired on every sd-phone (re)start, 1.0.8+
AddEventHandler('sd-phone:ready', function()
    if RegisterPhoneApp then RegisterPhoneApp() end
end)
