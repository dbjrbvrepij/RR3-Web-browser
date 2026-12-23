# Royal Roll research and asset sources

This release is an original Royal Roll implementation. These pages were consulted for game feature expectations, standard board layout, and examples of openly licensed implementation work. Their proprietary visual assets and source code were not copied into this release.

## Product and feature reference
- [Ludo King — official features](https://ludoking.com/features) — feature-level reference for team play, multiplayer and voice chat. Royal Roll is not affiliated with or endorsed by Ludo King.
- [Ludo King on Google Play](https://play.google.com/store/apps/details?id=com.ludo.king) — reference for public feature descriptions and game-mode breadth.

## Artwork and image references
- [Wikimedia Commons — Ludowithtokens 01.svg](https://commons.wikimedia.org/wiki/File:Ludowithtokens_01.svg) — CC0 1.0 Universal Public Domain Dedication, verified on the file page. Consulted as a classic Ludo board-layout reference; not bundled as Royal Roll's active board art.
- [Pixabay — Ludo board vector](https://pixabay.com/vectors/ludo-board-game-play-token-red-33852/) — Pixabay Content License. Consulted as a general visual reference; not bundled in this release.

## Open-source implementation references
- [punityadav2/ludo-web-game](https://github.com/punityadav2/ludo-web-game) — repository exposes an MIT license. Its source was not copied into Royal Roll.
- [RoJac88/ludo-js](https://github.com/RoJac88/ludo-js) — repository exposes an MIT license. Its source was not copied into Royal Roll.
- [bocaletto-luca/Ludo](https://github.com/bocaletto-luca/Ludo) — GPL-3.0 project; not incorporated into this release.

## Asset policy
The Royal Roll logo SVG, CSS board preview, board layout styling, tokens, dice presentation and interface in this release are authored for Royal Roll. The game does not use the Ludo King name as a product identity, its logo, screenshots, proprietary artwork, or extracted app assets. Any later third-party asset addition must be checked and credited under its specific license before shipping.

## Backend and deployment documentation consulted
- [Firebase Web setup](https://firebase.google.com/docs/web/setup) — client app registration and configuration.
- [Firebase Authentication for web](https://firebase.google.com/docs/auth/web/start) — email/password and Google sign-in integration.
- [Cloud Functions for Firebase](https://firebase.google.com/docs/functions) — trusted callable functions and event-driven video processing.
- [Firebase Functions secret parameters](https://firebase.google.com/docs/functions/config-env#secret_parameters) — administrator invitation stored as a managed secret, not committed to source.
- [Cloud Firestore Security Rules](https://firebase.google.com/docs/firestore/security/get-started) — server-only game-state writes and member-only room reads.
- [Cloud Storage Security Rules](https://firebase.google.com/docs/storage/security) — authenticated, size-limited media uploads.
- [ffmpeg-static](https://www.npmjs.com/package/ffmpeg-static) — FFmpeg binary dependency used by the server video transcoder.

No third-party Ludo game implementation source or third-party board image is bundled or copied into this release. The two MIT repositories above were inspected only as implementation references; their license notices are not used to imply that their code is included.
