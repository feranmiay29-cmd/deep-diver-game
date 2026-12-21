# deep-diver-game

## Firebase Cloud Functions

The Node.js 20 functions are in `functions/`. Before deploying, enable Cloud
Firestore for the `deep-diver-game` Firebase project and add these GitHub
repository secrets:

- `FIREBASE_SERVICE_ACCOUNT`: service-account JSON with Firebase Functions
  deployment and Secret Manager permissions.
- `BOT_TOKEN`: Telegram bot token.
- `ADMIN_CHAT_ID`: Telegram chat ID for winner alerts.

The `Deploy Firebase Functions` workflow deploys functions and Firestore rules
on changes to their configuration on `main` or can be run manually. The
challenge podium is publicly readable, while claim records containing Telegram
user IDs are private. The callable verifies Telegram's signed Web App data
before accepting the supplied user ID. The first successful claim creates
`challenges/cycle_1`.

The workflow transfers `BOT_TOKEN` and `ADMIN_CHAT_ID` to Firebase Secret
Manager from temporary files in the runner workspace; the functions access
them through secret bindings. Do not put these values in source code or commit
local secret files.

The private game-stat callable verifies Telegram's signed Web App data and
allows only the configured admin Telegram username to read the unique player
count from the Realtime Database. The count is displayed only in the
developer admin panel.
