local res = 'lb-phone'

RegisterPhone(res, {
    -- app = { identifier, name, description, developer, defaultApp, size, ui, icon, onOpen, onClose }
    register = function(app)
        local ok, added, message = pcall(function()
            return exports[res]:AddCustomApp({
                identifier = app.identifier,
                name = app.name,
                description = app.description,
                developer = app.developer,
                defaultApp = app.defaultApp,
                size = app.size,
                ui = app.ui,
                icon = app.icon,
                fixBlur = true, -- ui uses rem
                onOpen = app.onOpen,
                onClose = app.onClose,
            })
        end)
        if ok and added then return true end
        return false, ok and message or added
    end,

    unregister = function(identifier)
        pcall(function() exports[res]:RemoveCustomApp(identifier) end)
    end,

    send = function(identifier, action, data)
        pcall(function() exports[res]:SendCustomAppMessage(identifier, { action = action, data = data }) end)
    end,

    close = function()
        pcall(function() exports[res]:ToggleOpen(false) end)
    end,
})
