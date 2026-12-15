local res = 'sd-phone'

RegisterPhone(res, {
    notify = function(src, app, title, text)
        exports[res]:notify(src, { app = app, appId = app, title = title, body = text, time = 'now' })
    end,

    numberOf = function(src)
        local ok, number = pcall(function() return exports[res]:getPhoneNumber(src) end)
        if ok and number then return tostring(number) end
    end,

    sourceOf = function(number)
        local ok, src = pcall(function() return exports[res]:getSourceByNumber(number) end)
        return ok and tonumber(src) or nil
    end,
})
