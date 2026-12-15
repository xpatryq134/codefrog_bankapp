Config = {}

Config.Locale = 'en' -- 'en' / 'pl' (locales/*.json)

Config.Framework = 'esx' -- 'auto', 'esx', 'qb', 'qbox'

Config.Phone = 'lb-phone' -- 'auto' or phone resource name, supported: 'lb-phone', 'sd-phone', '17mov_Phone', 'yseries'

--[[ App ]]--
Config.App = {
    identifier = 'codefrog_bank', -- don't change after release, phones save apps by this id
    name = 'Bank',
    developer = 'xpatryq134',
    defaultApp = true, -- false = players need to download it from the app store
    size = 48200,      -- KB, only shown in the app store
}

--[[ Theme ]]--
-- Colors, radius, font etc. are taken from lation_ui (/uitheme)
Config.FollowPhoneMode = true -- use phone light/dark mode for background & text

-- Used when lation_ui is not started
Config.FallbackTheme = {
    accent = '#3B82F6',
    surface = '#1E1F24',
    surfaceBand = '#18191E',
    surfaceHover = '#252630',
    surfaceElevated = '#2A2B31',
    surfaceDeep = '#16171B',
    content = '#E4E4E7',
}

--[[ Full bank ]]--
-- Loans, PIN setup, declining bills and recurring payments aren't exported by lation_banking,
-- so the app opens the full bank UI for these. Note: that UI also allows cash deposit/withdraw.
-- 'auto' = only if /bank command is enabled in /bankadmin
-- true / false = always / never
Config.FullBank = 'auto'

--[[ Security ]]--
Config.Pin = {
    enabled = true, -- only works if PINs are enabled in /bankadmin and the player has one
    from = 10000,   -- min amount
}

-- Rate limits per player
Config.Limits = {
    reads = { count = 40, seconds = 10 },
    writes = { count = 8, seconds = 15 },
}

--[[ Bills ]]--
Config.OpenBillLimit = 10 -- max unpaid bills/requests from one player per account
Config.SentHistory = 40   -- max sent bills/requests saved
Config.NoteLength = 100

--[[ Notifications ]]--
Config.Notify = {
    enabled = true,
    title = 'Powiadomienie',
    save = true,     -- save in notification center
    minAmount = 1,
    personal = true,
    savings = true,
    shared = true,
    society = false, -- can spam with busy jobs
    business = true,
    group = 4,       -- 4+ transactions at once = one summary notification
}

Config.StatsRows = 2000 -- max transactions loaded for charts
