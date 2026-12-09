# Self/Status

A small web app for telling the people close to you how you are: mentally, physically, heads-down at work, or offline for a while. You can also say when you need something.

- **Circles.** Make a group (flatmates, family, a team) or a one-on-one, and share the invite link.
- **A status** has a kind (*Mind, Body, Focus, Detox, Need*), a colour, a few words, an optional picture, an optional capacity level, and optional extra context.
- **Every status expires.** Posting always asks for a duration (30 min … the weekend, or a custom time). After that it clears itself, so nothing goes stale. A *Detox* status shows when you'll be back.
- **Need** lets you tick what would help: company, quiet, a call, food, and so on.
- **Share with.** Pick which circles see a status. Your current status also carries into any circle you create or join.

Inside every circle, group or one-on-one:

- **Thinking of you.** One tap sends a little ♥ to everyone, or to one person from their card in a group. It's pushed like a status (30-second cooldown).
- **Daily streak.** Days in a row that *everyone* in the circle checked in. Posting a status, sending a thought or answering the daily question counts.
- **Today's question.** One shared question a day per circle. Other people's answers stay hidden until you've answered yourself, and the rules enforce this, not just the UI.
- **Countdowns.** Trips, birthdays, the end of a detox. Mark them *every year* for anniversaries.
- **Days together.** One-on-ones count the days since a date you choose (defaults to when the circle was made).
- **Reactions and "I've got it".** React to someone's status with ♥ 👀 💪 🫂 😂. On a *Need*, **I've got it** tells everyone someone is handling it, and pushes the person who asked.

Just for you:

- **Home safe.** One tap tells all your circles you got home. No location is shared.
- **Your month.** A private calendar of your own statuses, one coloured square per day.
- **Routines.** Statuses that post themselves, like *Focus* weekdays 9–12 or *Detox* Sunday mornings. They never cover a status you posted by hand. *(Firebase mode only.)*
- **Quiet hours and an evening reminder.** No pushes overnight (optionally still letting *Needs* through), and one push at 8pm if you haven't checked in to a circle that day. *(Firebase mode only.)*
- **App badge.** The Home Screen icon shows how many people need something that nobody has said they've got.
- **iPhone widget.** A Home Screen and Lock Screen widget through the free [Scriptable](https://scriptable.app) app. See [iPhone widget](#iphone-widget).

Two looks: **Cozy** (the default, warm and rounded) and **Paper** (ink and hairlines). Switch under your name → *Look*; it's remembered per device.

No build step: plain HTML, CSS and ES modules.

## Run it

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Any static server works, but opening `index.html` as a file won't, because ES modules need http.

### Local mode (default)

While `js/firebase-config.js` exports `null`, the app keeps everything in this browser's `localStorage`. **Each browser tab is a separate person**, so to try it out, create a circle in one tab, then open the copied invite link in another tab. The tabs stay in sync.

### Firebase mode (real, shared circles)

`js/firebase-config.js` is set to the **selfstatus-bddf1** project, and `.firebaserc` points the CLI at the same project. Sharing a status with other people on other devices needs a backend, and the app uses **Cloud Firestore** and **Firebase Auth**, both on the free Spark plan. Pictures are shrunk in the browser (≤ 640 px JPEG) and stored on the status document, so **Cloud Storage is not needed**. Storage would require the paid Blaze plan.

People sign in with **Google**, so they stay the same person on every device, or as a **guest** (anonymous, tied to one browser). A guest can later use **Link Google account** in their profile, which keeps the same account, circles and statuses.

To switch back to local mode, set `firebaseConfig` to `null`.

## One-time Firebase console setup

The config alone isn't enough. In the [Firebase console](https://console.firebase.google.com/project/selfstatus-bddf1) you also need to:

1. **Authentication → Sign-in method**:
   - Enable **Google**. Pick a support email and save.
   - Enable **Anonymous**, for "Continue as guest".
2. **Authentication → Settings → Authorized domains**: add `rio1000.github.io` (GitHub Pages). `localhost` and the project's own Firebase domains are there by default.
3. **Firestore Database → Create database** if you haven't yet. Choose production mode and any region.
4. **Deploy the security rules.** Until you do, production mode blocks every read and write.
   - Console: open **Firestore → Rules**, paste [`firestore.rules`](firestore.rules), then click **Publish**.
   - CLI: see below.

### With the Firebase CLI

```bash
npm install -g firebase-tools
```

```bash
firebase login
```

This opens a browser for Google sign-in. On a machine without a browser, use `firebase login --no-localhost`.

```bash
firebase deploy --only firestore:rules
```

`.firebaserc` already selects `selfstatus-bddf1`, so no `firebase use` is needed.

## Hosting on GitHub Pages

The app is served from **https://rio1000.github.io/SelfStatus/**: *Settings → Pages → Deploy from a branch*, with the folder set to `/ (root)`. Pages redeploys on every push to that branch. `.nojekyll` makes Pages serve the files as they are, and every path in the app is relative, so the `/SelfStatus/` sub-path just works.

Two things outside GitHub need to know about that address:

- **Firebase Auth.** In *Authentication → Settings → Authorized domains*, add `rio1000.github.io`. Without it, Google sign-in fails with "unauthorized domain".
- **Notification clicks.** `functions/.env` sets `APP_URL=https://rio1000.github.io/SelfStatus/`. Redeploy the function if you change it.

On GitHub Pages, Google sign-in uses a pop-up. A full-page redirect isn't reliable on Pages, because Safari and newer Chrome partition storage when the sign-in page (`selfstatus-bddf1.firebaseapp.com`) is on a different domain from the app. If a browser blocks the pop-up, the app asks the person to allow pop-ups.

*(Firebase Hosting works too: `firebase deploy --only hosting` serves the app at `selfstatus-bddf1.web.app`, where the redirect fallback is also available.)*

### Local development with emulators

```bash
firebase emulators:start --only auth,firestore
```

Add `functions` to that list to run the notification function too. Then serve the folder and open `http://localhost:8000/?emulator`. The app connects to the Auth (9099) and Firestore (8080) emulators instead of the live project. The flag is remembered for that tab, and only works on localhost.

## Notifications

Open your name (top right) → **Notifications**. Choose **Every status**, **Only needs** or **Nothing**; the choice applies to all your devices. Then press **Turn on for this device**. There are two delivery paths:

| | Needs | When it arrives |
| --- | --- | --- |
| **Push** (Firebase Cloud Messaging and the Cloud Functions) | **Blaze plan**, plus deploying the functions | Any time, even with the app closed |
| **In-browser** (no server) | Nothing extra; also works in local mode | While Self/Status is open in a background tab |

Both use the same tag per person, so one status never shows twice on the same device. *Thinking of you* taps follow the same setting: people on *Only needs* or *Nothing* don't get them pushed. Clicking a notification opens that circle.

### Turning on real push

> **Status (Dec 2026):** `selfstatus-bddf1` is on Blaze and all five functions are deployed (us-central1), with a 1-day image cleanup policy. Each is capped at 2 instances (`setGlobalOptions` in `functions/index.js`) to keep the bill bounded.
>
> | Function | Does |
> | --- | --- |
> | `notifyOnStatus` | Pushes a new status to the rest of the circle |
> | `notifyOnNudge` | Pushes *Thinking of you* and *Home safe* |
> | `notifyOnReaction` | Pushes a reaction or *I've got it* to the status owner |
> | `tick` | Every 15 minutes: posts due routines, sends the 8pm check-in reminder |
> | `widget` | The read-only JSON the iPhone widget loads |
>
> Every push respects the person's *Every status / Only needs / Nothing* choice and their quiet hours, in their own time zone.

1. **Upgrade to Blaze.** In the console, open *Usage and billing → Modify plan*. Cloud Functions require it. At this scale it stays within the free allowance, but a card is required. Setting a budget alert is a good idea.
2. **Deploy the function:**

   ```bash
   cd functions && npm install && cd ..
   ```

   ```bash
   firebase deploy --only functions
   ```

3. *(Optional)* **Use your own Web Push key.** Go to *Project settings → Cloud Messaging → Web Push certificates → Generate key pair*, then put the public key in `vapidKey` in `js/firebase-config.js`. If you leave it `null`, Firebase's default key is used.
4. Clicks open `APP_URL` from `functions/.env`, which is already set to the GitHub Pages address.

**iPhone and iPad:** web push only works once the app is installed. Open the site in Safari, tap **Share → Add to Home Screen**, open Self/Status from the Home Screen, then turn notifications on. iOS 16.4 or later is required.

Function code is in `functions/index.js`. The wording, quiet hours, routine timing and widget payload live in `functions/notify.js`, which has unit tests (`cd functions && npm test`).

## iPhone widget

iOS only allows real widgets from App Store apps, so Self/Status uses the free **Scriptable** app to draw one.

1. Install **Scriptable** from the App Store.
2. In Self/Status, open your name → **iPhone widget** → **Copy widget script**.
3. In Scriptable, tap **+**, paste, and name the script *Self/Status*.
4. On the Home Screen, long-press → **+** → **Scriptable** → add a widget. Long-press it → **Edit Widget** → *Script*: Self/Status.

Small, medium and large Home Screen sizes work, as do the Lock Screen circle (number of open needs) and line widgets. iOS refreshes widgets every 10–15 minutes or so; tapping one opens the app. Offline, it shows the last copy marked *offline*.

The script holds a private link. Anyone with it can read your circles' statuses, so don't share it. **New private link** in the app turns the old one off, and **Turn off** removes it. The script lives in `widget/self-status.js`; the app fills in your link when you copy it.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Markup and dialogs |
| `css/style.css` | Base styling and the Paper look |
| `css/cozy.css` | The Cozy look (default), layered on top |
| `js/cozy.js` | Streaks, countdowns, the daily question list (pure helpers) |
| `js/app.js` | UI, composer, rendering, invites |
| `js/store-local.js` | localStorage backend (local mode) |
| `js/store-firebase.js` | Firestore and Auth (Google and guest) backend |
| `js/firebase-config.js` | Firebase web config (`null` for local mode) |
| `.firebaserc` | Selects the `selfstatus-bddf1` project for the CLI |
| `firebase-messaging-sw.js` | Service worker that receives push messages |
| `manifest.webmanifest`, `icons/` | Installable app (needed for iPhone push) |
| `functions/` | Cloud Functions: push, the 15-minute tick, the widget endpoint |
| `widget/self-status.js` | The Scriptable widget script (template) |
| `firestore.rules` | Security rules |

## Data model and security

```
users/{uid}                      name, notify ('all'|'needs'|'off'), tz, quiet{on,from,to,needs}, reminders, widgetKey
users/{uid}/tokens/{fcmToken}    createdAt, ua
users/{uid}/routines/{id}        kind, color, headline, days[0-6], start, end, groups[], tz, lastRun
users/{uid}/history/{YYYY-MM}    {YYYY-MM-DD: [{c, k, h, t}]} for "Your month"
widgetKeys/{key}                 uid, createdAt (the widget's private link)
groups/{groupId}                 name, kind ('group'|'direct'), members[], memberNames{uid:name}, createdBy, createdAt
groups/{groupId}/statuses/{uid}  kind, color, headline, needs[], capacity, image, note, until, setAt, uid, name
groups/{groupId}/nudges/{id}     from, fromName, to ('all'|uid), type? ('safe'), at
groups/{groupId}/reactions/{author_reactor}  author, reactor, name, emoji, got, for (status setAt), at
groups/{groupId}/countdowns/{id} title, date, yearly, createdBy, createdAt
groups/{groupId}/days/{YYYY-MM-DD}             {uid: true} for each person who checked in
groups/{groupId}/questions/{day}/answers/{uid} uid, name, text, at
```

- The random group id is the invite code. A signed-in user can read a group by id, but listing only returns your own groups.
- You can only add or remove **yourself** from a group. One-on-ones cap at two people.
- Statuses are readable only by members of that circle, and writable only by their owner.
- `users/{uid}` and everything under it (settings, devices, routines, history) is readable and writable only by you.
- A widget key can be created only for yourself, and nobody can list keys. Only the `widget` function reads them.
- A reaction can only be made by you, on someone else's status, under the id `author_you`.
- Nudges, countdowns and check-ins are readable and writable only by members, and nobody can write on someone else's behalf. You can only mark *yourself* as checked in.
- An answer to the daily question is readable by other members only after they've saved their own answer for that day.

## Known limits

- Guest accounts are tied to the browser. Clearing site data loses them, unless Google has been linked.
- Linking a Google account that already has its own Self/Status profile is refused. Sign out and sign in with Google instead; the guest's circles stay with the guest.
- Expired statuses are hidden by the app but not deleted from Firestore until you post or clear again.
- Push needs the Blaze plan. Without it, notifications only appear while the app is open in a background tab.
- The daily question and the streak use each person's local date, so people in very different time zones can briefly see different days around midnight.
- Routines start within 15 minutes of their start time (the tick runs every 15 minutes).
- Routines, quiet hours, the reminder and the widget need Firebase mode and the deployed functions.
