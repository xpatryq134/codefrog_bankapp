local res = 'lb-phone'

RegisterPhone(res, {
    -- save = keep it in the notification center (needs a phone number)
    notify = function(src, app, title, text, save)
        local number = save and exports[res]:GetEquippedPhoneNumber(src) or nil
        exports[res]:SendNotification(number or src, { app = app, title = title, content = text })
    end,

    numberOf = function(src)
        local ok, number = pcall(function() return exports[res]:GetEquippedPhoneNumber(src) end)
        if ok and number then return tostring(number) end
    end,

    sourceOf = function(number)
        local ok, src = pcall(function() return exports[res]:GetSourceFromNumber(number) end)
        return ok and tonumber(src) or nil
    end,
})
