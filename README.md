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

The developer admin panel counts registered players with a shallow read of
the Realtime Database, so viewing the count does not require a Cloud Function.
Player records are already publicly readable by the game leaderboards.

The Rewards tab shares Telegram Mini App links with signed referral codes.
Cloud Functions verify the Telegram launch data and record each new player
once; the referring player's balance is credited with 200 coins per accepted
referral the next time they refresh Rewards. Referral links require the bot's
main Mini App to be configured in Telegram.
