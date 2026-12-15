local res = '17mov_Phone'

RegisterPhone(res, {
    notify = function(src, app, title, text)
        exports[res]:SendNotificationToSrc(src, { app = app, title = title, message = text })
    end,

    numberOf = function(src)
        local ok, number = pcall(function() return exports[res]:GetNumberFromPlayer(src) end)
        if ok and number and number ~= '' then return tostring(number) end
    end,

    sourceOf = function(number)
        local ok, src = pcall(function() return exports[res]:GetPlayerSrcFromActiveNumber(number) end)
        return ok and tonumber(src) or nil
    end,
})
