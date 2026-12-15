local res = 'yseries'

RegisterPhone(res, {
    notify = function(src, app, title, text)
        exports[res]:SendNotification({ app = app, title = title, text = text }, 'source', src)
    end,

    numberOf = function(src)
        local ok, number = pcall(function() return exports[res]:GetPhoneNumberBySourceId(src) end)
        if ok and number and number ~= '' then return tostring(number) end
    end,

    sourceOf = function(number)
        local ok, src = pcall(function() return exports[res]:GetPlayerSourceIdByPhoneNumber(tostring(number)) end)
        return ok and tonumber(src) or nil
    end,
})
