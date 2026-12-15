# codefrog_bankapp

Phone bank app for **[lation_banking](https://lationscripts.com)**, works with **lb-phone**, **sd-phone**, **17mov_Phone** and **Y Series** on **ESX**, **QBCore** and **Qbox**.
The look follows your **lation_ui** theme live and the phone's light / dark mode.

![Overview and insights](docs/overview.jpg)
![Transfer and bill](docs/transfer-and-bill.jpg)

## Supported phones

| Phone | Resource | Version | Contact picker | Light / dark mode | Notifications |
|---|---|---|:---:|:---:|:---:|
| [lb-phone](https://lbscripts.com) | `lb-phone` | 2.9+ | ✅ | ✅ | ✅ |
| [sd-phone](https://docs.samueldev.shop/resources/phone/custom-apps) | `sd-phone` | 1.0.8+ | ✅ | ✅ | ✅ |
| [17mov Phone](https://docs.17movement.net/phone/building-custom-apps) | `17mov_Phone` | - | ✅ | ❌ (theme colors only) | ✅ |
| [Y Series](https://www.teamsgg.dev/docs/paid-scripts/phone/custom-apps) | `yseries` | - | ❌ (type the number) | ✅ | ✅ |

The phone is detected automatically (`Config.Phone = 'auto'`). You can also set it by resource name.

**Tablets:** on sd-phone the app also shows up on **sd-tablet** (it uses the apps from sd-phone). On wide screens the app keeps its phone layout, centred.

## Supported frameworks

| Framework | Resource | Account id |
|---|---|---|
| ESX | `es_extended` | identifier |
| QBCore | `qb-core` | citizenid |
| Qbox | `qbx_core` | citizenid |

Detected automatically (`Config.Framework = 'auto'`), same as lation_banking. Framework code is only in `bridge/framework/server.lua`.

> Made on **lb-phone**. The other phones are done from their official custom app docs and templates. If something doesn't work on your phone, open an issue.

## Features

- **Accounts** - personal, shared, company, savings and business accounts, copy account number
- **History** - search, filters (in / out / transfers / cash), date range, transaction details
- **Insights** - balance chart and cash flow for 24h / 7 days / 30 days, where money comes from and goes
- **Transfers** - own accounts, account number, nearby player, saved contacts, phone contacts, PIN for big amounts
- **Bills** - pay bills and requests, send company bills, request money, cancel sent ones
- **Ongoing payments** - vehicle finance etc. from `Hooks.ongoingPayments` (needs the hooks below)
- **Shared accounts** - create, rename, members and permissions, leave or close
- **Savings** - open / close, interest info
- **Loans** - current loan and offer (taking / repaying opens the full bank)
- **Notifications** - money in, money out, new bills, players can turn them off
- **Theme** - colors, radius, font, borders, shadow from `/uitheme`, changes live
- **Languages** - English and Polish, add your own in `locales/`

Everything goes through lation_banking exports, the app never writes to the bank tables. Every action is checked on the server (access, permissions, amounts, limits, rate limit) and has an operation id, so double clicks never send money twice.

Things lation_banking doesn't export (taking a loan, setting a PIN, declining bills, recurring payments) open the full bank UI, only if `/bank` is enabled in `/bankadmin`.

## Requirements

- One of the supported phones
- [lation_banking](https://lationscripts.com) 1.2+
- [lation_ui](https://lationscripts.com) - optional, without it `Config.FallbackTheme` is used
- ESX, QBCore or Qbox
- [ox_lib](https://github.com/overextended/ox_lib), [oxmysql](https://github.com/overextended/oxmysql)

## Installation

1. Download `codefrog_bankapp.zip` from [Releases](../../releases) and put the `codefrog_bankapp` folder in your resources. Don't rename the folder.
2. Start it after your phone and the bank:
   ```cfg
   # after your framework (es_extended / qb-core / qbx_core) and ox_lib, oxmysql
   ensure lb-phone        # or sd-phone / 17mov_Phone / yseries
   ensure lation_banking
   ensure codefrog_bankapp
   ```
3. **Recommended:** paste [`install/lation_banking_hooks.lua`](install/lation_banking_hooks.lua) at the end of `lation_banking/server/utils/hooks.lua`. It adds 3 exports so the app can show ongoing payments and respect your `Hooks.canTransact` rules. Without it the app still works, these two things are just skipped. Paste it again after updating lation_banking.
4. Restart the server.

## Configuration

Everything is in [`config.lua`](config.lua):

| Option | Default | |
|---|---|---|
| `Config.Locale` | `'en'` | `'en'` / `'pl'` |
| `Config.Framework` | `'auto'` | `'auto'`, `'esx'`, `'qb'`, `'qbox'` |
| `Config.Phone` | `'auto'` | `'auto'`, `'lb-phone'`, `'sd-phone'`, `'17mov_Phone'`, `'yseries'` |
| `Config.App` | | app id, name, developer, preinstalled or from the app store |
| `Config.FollowPhoneMode` | `true` | use the phone's light / dark mode |
| `Config.FallbackTheme` | | colors when lation_ui is not running |
| `Config.FullBank` | `'auto'` | button that opens the full bank UI |
| `Config.Pin` | from `10000` | ask for the bank PIN on bigger payments |
| `Config.Limits` | | rate limits per player |
| `Config.Notify` | | which notifications are sent and their title |

Transfer limits, bills, shared accounts and savings are set in `/bankadmin` like for the bank itself.

## Adding another phone

Phone code is only in `bridge/<phone>/client.lua`, `bridge/<phone>/server.lua` and `ui/phone.js`. Copy one of the bridge folders, change the exports, done. PRs are welcome.

## Notes

- Bills sent from the phone use the `CreateBill` export, it doesn't pay employee commission, the full amount goes to the company.
- The *Sent* tab only shows bills and requests sent from the phone.
- Contacts, sent bills and notification settings are saved in resource KVP, no SQL needed.

## License

[GPL-3.0](LICENSE)
