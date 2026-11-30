# APAG BULALUHAN

A responsive, offline-capable restaurant register and kitchen manager built with React, TypeScript, and Vite.

## Included

- POS menu with category filters, search, cart quantities, cash/card/GCash selection, cash change, and payment recording.
- Product management with editable names, categories, availability, uploaded menu images, selling prices, food costs, and automatically calculated gross profit and margin.
- Month-filtered analytics with daily sales, estimated profit, and transaction details.
- Ingredient inventory with low-stock warnings and stock-in/stock-used adjustments.
- Recent transaction history.
- Device-local Admin and Staff sign-in with username and four-digit PINs; sales record the signed-in cashier.
- First-run Admin setup and Admin-managed local Staff accounts; Staff can use the POS and other areas but product management is view-only.
- IndexedDB local storage, so products and sales remain available offline without a server.
- PWA service-worker caching so the app shell can reopen offline after its first online load.
- Android ESC/POS receipt printing over USB OTG, Bluetooth SPP, or network, with optional cash-drawer kick on cash sales.

The starter menu, inventory, and transactions are demo data. They are imported into IndexedDB on first run. Local product edits and transactions survive page reloads. Device-local accounts and PIN hashes stay on that device. Products and transactions sync between devices only after deploying/configuring the cloud API and signing in with a server account. Local role checks are not a substitute for server-enforced security, and anyone with control of the device or its app storage may be able to bypass them.

## Deploy the cloud API to Render

Render hosts the web app and API, while MongoDB Atlas stores server accounts, products, and transactions. The web app and API use the same Render origin.

1. Push this project to GitHub, then in Render choose **New → Blueprint** and select this repository. Render reads `render.yaml` and creates a Node service that builds and serves both the licensed web app and its API.
2. During setup, enter `MONGODB_URI`, `LANDING_USERNAME`, and `LANDING_PASSWORD` as secret environment variables in Render. The Blueprint generates `LICENSE_ENCRYPTION_KEY` and sets `MONGODB_DATABASE=bulaluhan_pos`, `CORS_ORIGINS`, and API-only mode. For an existing manual service, add `LICENSE_ENCRYPTION_KEY` as a generated secret in Render. Keep secrets in Render's server-side environment; do not put them in `VITE_*` variables or commit them. Choose a long, new password rather than reusing one shared in chat.
3. If configuring an existing manual Render service instead of a Blueprint, set **Build Command** to `npm ci && npm run build && npm run build:api`, **Start Command** to `npm start`, and `API_ONLY=false`.
4. In MongoDB Atlas, allow connections from the outbound IP addresses for the Render service's region. Avoid allowing all IP addresses unless you understand and accept the increased exposure.
5. Deploy the service and open `https://YOUR-SERVICE.onrender.com/api/health`. The response should show `"configured":true`.
6. Production builds default to `https://posapag.onrender.com`. To use a different API, set its URL before building. Then sync the Android project:

   ```powershell
   $env:VITE_API_BASE_URL = "https://YOUR-SERVICE.onrender.com"
   npm run android:sync
   ```

   Open `android` in Android Studio and build the APK. The APK uses this public HTTPS API URL; `localhost` would point back to the phone, not Render. The app keeps local data available offline and queues product/sale changes for synchronization when it reconnects.

Open `https://YOUR-SERVICE.onrender.com` to use the web app. Each installation must activate a POS license before use; after activation, sign in with a server account to sync products and transactions across the web app and APK. The login selector fetches active usernames from the API, so usernames are visible to anyone who can reach the endpoint; PINs are not. Database reads and changes still require a valid POS server sign-in. Accounts created only in device-local setup are not cloud accounts. If the device loses connectivity after a cloud sign-in, queued changes sync when it reconnects; a device that was signed in locally while offline must sign in to a server account to start cloud sync. Render's free service may sleep when idle, so the first request after inactivity can take longer.

### POS licenses

Open `https://YOUR-SERVICE.onrender.com/admin` and sign in with the Render `LANDING_USERNAME` and `LANDING_PASSWORD`. Create a POS license with a name, activation limit, and expiry. The code is encrypted in MongoDB and has a Copy license button in the dashboard. Existing licenses created before `LICENSE_ENCRYPTION_KEY` was configured have only a hash stored, so their original code cannot be recovered. Each fresh installation activation consumes one use, while all activations on that license share its expiry. Extend the expiry, pause the license, or delete it after it expires from the dashboard. Deletion permanently removes the license and its activation history. The APK requires online activation before first use, checks license status periodically and during sync, and stays paused offline after an expiry has been confirmed. Reinstalling does not renew or reset the server-side expiry; if activation slots remain, a reinstall can consume another slot. A device that has never received the server's expiry update cannot know a later server-side change while offline; offline expiry also uses the device clock.

## Run locally

```sh
npm install
npm run dev
```

The development command starts Vite and the optional API. Development mode skips the production license gate. No MongoDB configuration or server is needed to use the local POS. If the cloud API is deployed, activate a POS license and sign in with a server account to sync; otherwise, create a device-local Admin and PIN and that installation keeps its own accounts and data.

## Windows desktop app

Install dependencies, then run `npm run desktop:dev` to open the app in a desktop window while developing. To create a Windows installer, run:

```powershell
npm run desktop:build
```

The installer `.exe` is written to the `release` folder. Install it on Windows like other desktop software. Local POS data is stored separately for each Windows user and remains on that computer. Internet access is needed for cloud sign-in, license activation, and synchronization; local POS use remains available offline.

## Android receipt printer

The Android build includes a generic ESC/POS printer adapter for USB OTG, paired Bluetooth SPP, and network printers. It supports common 58 mm and 80 mm layouts; printer-specific commands and non-ESC/POS models may need a vendor driver. USB printers need Android USB-host support and a data-capable USB-C/OTG cable or adapter. Connect a cash drawer to the printer's drawer port; the optional drawer pulse is sent only for cash sales when enabled. Drawer pulse wiring and pin behavior can vary by printer, so verify with the printer model before using it for live sales.

Run `npm run android:sync`, then open the `android` project in Android Studio to build and install the app. Android builds omit the web PWA service worker; an update also removes a previously cached worker without clearing local POS data. Android Studio, a compatible JDK, and the Android SDK are required to create an APK.

## Local accounts and offline data

- If the API reports a configured database and the device has no local accounts, the first launch asks for a server username and PIN. Without a configured cloud API, the first launch displays Admin setup. Choose an Admin name, username, and four-digit PIN; then sign in with that local account.
- Admins can add or remove Staff accounts in the Staff section. PINs are hashed before being saved; the app does not store PINs as plain text.
- Device-local accounts are specific to the current browser or Android installation. When cloud sync is configured, server accounts and POS data are shared through MongoDB; local-only accounts do not sync.
- Sign-in and sales entry work without internet. Device storage can be lost if app/browser data is cleared, the app is uninstalled, or the device fails. Keep separate backups of important sales data.
- This prototype records payment method metadata only; it does not process payments.
- This prototype does not process payments. Cash/card/GCash selections are recorded as POS transaction metadata only.

## Checks

```sh
npm run lint
npm run build
npm run test:local-auth
npm run test:auth
```

`test:auth` covers server authentication. The app supports device-local sign-in for offline use and server sign-in for cloud sync.
