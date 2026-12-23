# Royal Roll — browser game + online platform foundation

Royal Roll is an original browser/PWA Ludo game with a premium dark-and-gold interface. The codebase contains a local practice mode and a Firebase-backed online multiplayer foundation.

## Included in this release

### Browser game
- Responsive Chrome-first browser UI and installable PWA shell.
- 2-, 3- and 4-player local practice games.
- Classic, Quick and Custom rule presets.
- Configurable six-to-start, extra turns, three-six penalty, turn timer, captures, capture bonus, home-entry bonus, exact finish, safe squares and blockades.
- Dice/token feedback, turn indicators, sound effects, match history and winner dialog.
- Local match persistence and resume after tab suspension, app switching, refresh or browser restart.

### Firebase online foundation
- Email/password registration and sign-in, email verification, password reset and Google sign-in.
- Public player profile with unique username/player ID and match statistics.
- Private 6-digit room codes for 2, 3 or 4 players; full rooms only, no spectators or public matchmaking.
- Ready lobby and host-only start.
- Server-authoritative dice rolls and token movement with rule validation, turn timers, captures, win result and audit log.
- Reconnect to the saved room using the room code stored on the device; server-owned match state means switching apps does not forfeit a turn by itself.
- Host reassignment after a stale host heartbeat; old waiting rooms expire.
- Protected first-admin invitation redemption and persistent Firebase Auth admin claim.
- Admin room view, one-use next-roll override for a selected seated player and protected audit log.
- Avatar upload, cropped/compressed dice-skin upload, and five-second compressed six-celebration video processing.
- Firestore and Storage security rules.

## What is not live until configured

The online code is present, but it will remain disabled while `firebase-config.js` contains placeholder values. It becomes operational only after a Firebase project is configured, rules and Cloud Functions are deployed, Authentication providers are enabled, and the Firebase config is added to this repository. A Firebase project has not been provisioned by this repository build.

Cloud Functions deployment requires the Firebase Blaze (pay-as-you-go) plan. Set a billing budget alert before deployment. Usage may remain within no-cost quotas, but budgets are alerts and not hard spending caps.

## Quick setup

Follow **[SETUP.md](./SETUP.md)** carefully. Do not put Firebase Admin SDK credentials, service-account keys, or the admin invitation code into any public source file. The Firebase Web App config is client-side configuration; it is not an Admin SDK secret.

## Test game engine

From the repository root:

```bash
node --test tests/game-engine.test.js
```

The tests cover player counts, six-to-start, exact finish, server dice state, three consecutive sixes, capture, safe squares, blockades, extra turns and Quick mode timer rules.

## Main structure

```text
.
├── index.html                 Browser UI
├── styles.css                 Royal Roll design system
├── app.js                     Local game + online client controller
├── cloud.js                   Firebase web client integration
├── firebase-config.js         Firebase Web App config placeholders
├── manifest.webmanifest       PWA manifest
├── sw.js                      Versioned service worker
├── icons/                     Original Royal Roll SVG icons
├── functions/
│   ├── index.js               Callable Cloud Functions + video processor
│   ├── game-engine.js         Server-side Ludo rules and state transitions
│   └── package.json           Node 22 dependencies
├── firestore.rules            Database security rules
├── storage.rules              Upload/download security rules
├── firebase.json              Firebase deployment configuration
└── tests/                     Game-engine tests
```

## Original work and references

Royal Roll's branding, UI, board rendering and icons are original. Ludo King is used only as a high-level feature reference; this project is not affiliated with or endorsed by Ludo King. See [SOURCES.md](./SOURCES.md) for research and license notes.
