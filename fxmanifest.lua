fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'codefrog_bankapp'
author 'xpatryq134'
version '1.2.1'
description 'Phone bank app for lation_banking (lb-phone, sd-phone, 17mov_Phone, yseries), themed by lation_ui'

-- don't add the framework/phone/lation_banking/lation_ui here, restarting them would stop this resource
dependencies { 'ox_lib', 'oxmysql' }

shared_scripts {
    '@ox_lib/init.lua',
    'config.lua',
    'shared/locale.lua',
    'shared/phone.lua',
}

client_scripts {
    'bridge/lb-phone/client.lua',
    'bridge/sd-phone/client.lua',
    'bridge/17mov_Phone/client.lua',
    'bridge/yseries/client.lua',
    'client/main.lua',
}

server_scripts {
    '@oxmysql/lib/MySQL.lua',
    'bridge/framework/server.lua',
    'bridge/lb-phone/server.lua',
    'bridge/sd-phone/server.lua',
    'bridge/17mov_Phone/server.lua',
    'bridge/yseries/server.lua',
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
