fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'codefrog_bankapp'
author 'xpatryq134'
version '1.0.0'
description 'Phone bank app for lation_banking (lb-phone, sd-phone, 17mov_Phone, yseries), themed by lation_ui'

-- don't add the phone/lation_banking/lation_ui here, restarting them would stop this resource
dependencies { 'ox_lib', 'oxmysql', 'es_extended' }

shared_scripts {
    '@ox_lib/init.lua',
    'config.lua',
    'shared/locale.lua',
    'shared/phone.lua',
}

client_scripts {
    'bridge/*/client.lua',
    'client/main.lua',
}

server_scripts {
    '@oxmysql/lib/MySQL.lua',
    'bridge/*/server.lua',
    'server/bank.lua',
    'server/store.lua',
    'server/api.lua',
    'server/notify.lua',
}

-- app runs inside the phone iframe (ui/index.html), this is just a blank page
ui_page 'ui/blank.html'

files {
    'locales/*.json',
    'ui/blank.html',
    'ui/index.html',
    'ui/style.css',
    'ui/theme.js',
    'ui/phone.js',
    'ui/locale.js',
    'ui/icons.js',
    'ui/app.js',
    'ui/icon.svg',
}
