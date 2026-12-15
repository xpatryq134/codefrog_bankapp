local res = 'yseries'

RegisterPhone(res, {
    -- no open/close callbacks in AddCustomApp
    unknownOpenState = true,

    register = function(app)
        local ok, err = pcall(function()
            exports[res]:AddCustomApp({
                key = app.identifier,
                name = app.name,
                defaultApp = app.defaultApp,
                ui = 'https://cfx-nui-' .. app.ui,
                icon = { yos = app.icon, humanoid = app.icon },
            })
        end)
        return ok, not ok and err or nil
    end,

    unregister = function(identifier)
        pcall(function() exports[res]:RemoveCustomApp(identifier) end)
    end,

    send = function(identifier, action, data)
        pcall(function() exports[res]:SendAppMessage(identifier, { action = action, data = data }) end)
    end,

    close = function()
        pcall(function() exports[res]:ToggleOpen(false) end)
    end,

    -- false while typing in an input, so keys don't move the player
    keepInput = function(on)
        pcall(function() exports[res]:SetNuiFocusKeepInput(on) end)
    end,
})
