-- Phone bridges. Every phone has its own folder in bridge/ and registers itself with RegisterPhone.

Phones, PhoneOrder = {}, {}

-- checked first with Config.Phone = 'auto' (sd-phone also provides lb-phone exports)
local PRIORITY = { 'sd-phone', '17mov_Phone', 'yseries', 'lb-phone' }

---@param resource string resource name of the phone
---@param bridge table functions for this side (client or server)
function RegisterPhone(resource, bridge)
    bridge.resource = resource
    if not Phones[resource] then PhoneOrder[#PhoneOrder + 1] = resource end
    Phones[resource] = bridge
end

--- the bridge of the phone in use, or nil while it is not started
function Phone()
    if Config.Phone and Config.Phone ~= 'auto' then
        local bridge = Phones[Config.Phone]
        return bridge and GetResourceState(Config.Phone) == 'started' and bridge or nil
    end
    for _, resource in ipairs(PRIORITY) do
        if Phones[resource] and GetResourceState(resource) == 'started' then return Phones[resource] end
    end
    for _, resource in ipairs(PhoneOrder) do
        if GetResourceState(resource) == 'started' then return Phones[resource] end
    end
end

--- is this resource one of the supported phones
function IsPhoneResource(name)
    if Config.Phone and Config.Phone ~= 'auto' then return name == Config.Phone end
    return Phones[name] ~= nil
end
