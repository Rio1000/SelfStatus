# Self/Status

A small web app for telling the people close to you how you are: mentally, physically, heads-down at work, or offline for a while. You can also say when you need something.

- **Circles.** Make a group (flatmates, family, a team) or a one-on-one, and share the invite link.
- **A status** has a kind (*Mind, Body, Focus, Detox, Need*), a colour, a few words, an optional picture, an optional capacity level, and optional extra context.
- **Every status expires.** Posting always asks for a duration (30 min … the weekend, or a custom time). After that it clears itself, so nothing goes stale. A *Detox* status shows when you'll be back.
- **Need** lets you tick what would help: company, quiet, a call, food, and so on.
- **Share with.** Pick which circles see a status. Your current status also carries into any circle you create or join.

No build step: plain HTML, CSS and ES modules.

## Run it

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Any static server works, but opening `index.html` as a file won't, because ES modules need http.

### Local mode (default)

While `js/firebase-config.js` exports `null`, the app keeps everything in this browser's `localStorage`. **Each browser tab is a separate person**, so to try it out, create a circle in one tab, then open the copied invite link in another tab. The tabs stay in sync.

### Firebase mode (real, shared circles)

Sharing a status with other people on other devices needs a backend. The app uses **Cloud Firestore** and **Anonymous Auth**, both on the free Spark plan. Pictures are shrunk in the browser (≤ 640 px JPEG) and stored on the status document, so **Cloud Storage is not needed**. Storage would require the paid Blaze plan.

## Firebase setup: signing in and picking a project

You can do this entirely in the web console, or with the CLI. Both end with the same three things: a web config, Anonymous Auth enabled, and the rules deployed.

### Option A: Firebase console (no install)

1. Go to <https://console.firebase.google.com> and sign in with your Google account.
2. **Create a project** (or open an existing one). Google Analytics is optional; you can turn it off.
3. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.**
4. **Build → Firestore Database → Create database.** Pick a region and start in **production mode**.
5. In Firestore, open the **Rules** tab, paste in the contents of [`firestore.rules`](firestore.rules), and click **Publish**.
6. **Project settings (gear) → General → Your apps → Web (`</>`)**: register an app, then copy the `firebaseConfig` object into `js/firebase-config.js`.

### Option B: Firebase CLI

```bash
npm install -g firebase-tools
```

```bash
firebase login
```

This opens a browser for Google sign-in. On a machine without a browser, use `firebase login --no-localhost`.

```bash
firebase projects:list
```

```bash
firebase use --add
```

Pick your project from the list and give it an alias such as `default`. This writes `.firebaserc`.

```bash
firebase deploy --only firestore:rules
```

You still need to enable **Anonymous** sign-in once in the console (step 3 above), and copy the web config (step 6). The CLI can print the config:

```bash
firebase apps:sdkconfig web
```

### Hosting (optional)

`firebase.json` already serves this folder:

```bash
firebase deploy --only hosting
```

If you host somewhere else, add that domain under **Authentication → Settings → Authorized domains**.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Markup and dialogs |
| `css/style.css` | All styling: paper, ink, hairlines, paint-chip cards |
| `js/app.js` | UI, composer, rendering, invites |
| `js/store-local.js` | localStorage backend (local mode) |
| `js/store-firebase.js` | Firestore and Anonymous Auth backend |
| `js/firebase-config.js` | Your Firebase web config, or `null` for local mode |
| `firestore.rules` | Security rules |

## Data model and security

```
groups/{groupId}                 name, kind ('group'|'direct'), members[], memberNames{uid:name}, createdBy, createdAt
groups/{groupId}/statuses/{uid}  kind, color, headline, needs[], capacity, image, note, until, setAt, uid, name
```

- The random group id is the invite code. A signed-in user can read a group by id, but listing only returns your own groups.
- You can only add or remove **yourself** from a group. One-on-ones cap at two people.
- Statuses are readable only by members of that circle, and writable only by their owner.

## Known limits

- Anonymous sign-in is tied to the browser. Clearing site data, or switching devices, makes you a new person. Adding Google sign-in would fix that.
- Expired statuses are hidden by the app but not deleted from Firestore until you post or clear again.
- No push notifications. People see changes when the app is open, and those changes update live.
