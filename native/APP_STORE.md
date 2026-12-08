# Clayworks on the App Store (TestFlight, invite-only)

The iPhone app is a Capacitor shell around the same page as the website. `web/build.py --native` builds the page into
`native/www/` with the fonts bundled, no service worker, and `web/native.js` (links open in an in-app Safari sheet,
Print uses the iOS print panel). It talks to the same Worker, so logins, caps and studios are shared with the website.

App ID `com.nolafilmplug.clayworks` · name "Clayworks" · iPhone only, portrait · iOS 16+.

## Once

1. **Worker CORS.** The app's origin is `capacitor://localhost`; it's in `worker/wrangler.toml` already. Redeploy:
   `cd worker && npx wrangler deploy`. Until then the app can't log in.
2. **Node 24+** (Capacitor 9's CLI needs it): `brew install node@24` or `nvm install 24`.
3. **Apple Developer account** ($99/yr) signed in to Xcode → Settings → Accounts.
4. **App Store Connect** → Apps → + New App: iOS, name "Clayworks Studio" (must be unique on the store; try
   "Clayworks: Glaze & Studio" if it's taken), bundle ID `com.nolafilmplug.clayworks`, SKU `clayworks`.
5. **App Privacy** (App Store Connect → App Privacy):
   - Privacy policy URL: https://rachelleethomas.github.io/clayworks-studio/privacy.html
   - Data collected, all *linked to the user*, *not* used for tracking, purpose **App Functionality**:
     User Content → Photos or Videos, Other User Content · Identifiers → User ID · Usage Data → Product Interaction (weekly spend).
6. **A review login.** TestFlight's external testing gets a light Apple review that needs a working account:
   `node scripts/mkusers.mjs review 0.5` prints a `review` entry ($0.50/week cap) and its password. Add the entry
   to the USERS JSON in `private/`, then `npx wrangler secret put USERS` with the merged JSON. Other passwords don't change.

## Every release

```sh
cd native
npm install                 # first time, or after a Capacitor update
npm run sync                # build.py --native → www/, then copy into the iOS project
npm run open                # opens Xcode
```

In Xcode:
1. Target **App** → Signing & Capabilities → Team: your account (Automatically manage signing).
2. General → bump **Version** (1.0, 1.1 …) or **Build** (1, 2, 3 …). Every upload needs a new build number.
3. Pick **Any iOS Device (arm64)** → Product → **Archive** → Distribute App → **App Store Connect** → Upload.
   Export compliance is pre-answered (`ITSAppUsesNonExemptEncryption = NO`: the app only uses HTTPS).
4. Try it on your phone first: plug it in, pick it as the run target, ▶.

## Inviting people (TestFlight)

App Store Connect → your app → TestFlight, about 15 minutes after uploading:
- **Internal testing** (you + up to 100 people on your App Store Connect team): no review. Add yourself here.
- **External testing** (Grace and anyone else, up to 10,000 by email or a public link): the first build of each
  version gets a short Beta App Review (usually under a day). Review notes:
  > Clayworks is an invite-only studio tool for potters: glaze and stain recipes, studio inventory and piece tracking.
  > Accounts are created by the developer; there's no sign-up. Login: review / (password). Try Discover → Match colors
  > → Get recipes, and Studio → Shelves → Add.

Testers install the free **TestFlight** app and tap the invite. Builds expire after 90 days, so upload a fresh one
before then (or move to a full App Store listing later).

## Later: a real App Store listing

Moving from TestFlight to an unlisted or public listing adds: screenshots (6.9" iPhone), a description, and for a
public app with open sign-up, in-app account deletion and a stronger case for Guideline 4.2 (it's a lot more than a
website: offline studio, camera, print, but reviewers look closely at web-view apps). Unlisted distribution needs a
request to Apple (developer.apple.com/support/unlisted-app-distribution). Keep the app free: Glazy recipes are
CC BY-NC-SA (non-commercial).

## Icons and splash

`python3 scripts/make_icons.py` redraws the home-screen icons and, when `native/ios` exists, the 1024px App Store
icon and the launch splash in `native/ios/App/App/Assets.xcassets/`.
