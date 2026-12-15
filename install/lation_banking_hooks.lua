-- ------------------------------------------------------------------ codefrog_bankapp (phone bank app)
-- The bank's own exports skip these hooks, so the app asks through the exports below.
-- They only pass on what the functions above answer; nothing in the bank changes.

--- The rule of Hooks.canTransact for a transfer or bill paid from the phone
exports('CanTransact', function(data)
    return Hooks.canTransact(data)
end)

--- Hooks.ongoingPayments without the pay functions
exports('GetOngoingPayments', function(source, identifier)
    local list = {}
    for i, entry in ipairs(Hooks.ongoingPayments(source, identifier) or {}) do
        local copy = {}
        for key, value in pairs(entry) do if type(value) ~= 'function' then copy[key] = value end end
        copy.payable = entry.payable == true and type(entry.pay) == 'function'
        list[i] = copy
    end
    return list
end)

--- Pays one of them; the list is read again, so only this player's own payments can be reached
exports('PayOngoingPayment', function(source, identifier, id)
    for _, entry in ipairs(Hooks.ongoingPayments(source, identifier) or {}) do
        if entry.id == id and entry.payable and type(entry.pay) == 'function' then
            local ok, message = entry.pay(source)
            return ok == true, message
        end
    end
    return false
end)
