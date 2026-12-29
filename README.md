# deep-diver-game

## Firebase Cloud Functions

The Node.js 20 functions are in `functions/`. Before deploying, enable Cloud
Firestore for the `deep-diver-game` Firebase project and add these GitHub
repository secrets:

- `FIREBASE_SERVICE_ACCOUNT`: service-account JSON with Firebase Functions
  deployment and Secret Manager permissions.
- `BOT_TOKEN`: Telegram bot token.
- `ADMIN_CHAT_ID`: numeric Telegram private-chat ID for winner alerts. The admin
  must start the bot before it can send them direct messages; a username such
  as `@feranmiEdward` is not a usable private-chat ID.
- Winners must also start the bot to receive their direct Telegram notification.

The `Deploy Firebase Functions` workflow deploys functions and Firestore rules
on changes to their configuration on `main` or can be run manually. The
challenge podium is publicly readable, while claim records containing Telegram
user IDs are private. The callable verifies Telegram's signed Web App data
before accepting the supplied user ID. Returning level-40 players can claim on
app startup, and an existing private claim is restored to the public podium if
its winner entry is missing. Admin Telegram alerts retry after transient
delivery failures. The first successful claim creates `challenges/cycle_1`.
Returning winners have their podium username refreshed from signed Telegram
data when needed; that repair also sends the winner and admin notifications
again.

The workflow transfers `BOT_TOKEN` and `ADMIN_CHAT_ID` to Firebase Secret
Manager from temporary files in the runner workspace; the functions access
them through secret bindings. Do not put these values in source code or commit
local secret files.

The developer admin panel counts registered players with a shallow read of
the Realtime Database, so viewing the count does not require a Cloud Function.
Player records are already publicly readable by the game leaderboards.

The Rewards tab shares Telegram Mini App links and records one referral claim
per new player directly in Realtime Database, awarding 200 coins to the
referrer. This client-only prototype does not securely verify Telegram
identity; users can forge referral records or alter balances. Do not treat
these rewards as fraud-proof or redeemable for real value. Realtime Database
rules must allow the client reads and writes used by the referral flow.

## Cloudflare spin worker

`worker.js` is the Cloudflare Worker backing the Rewards spin wheel. Deploy it
to the `deep-diver-spin` Worker and configure `BOT_TOKEN`,
`FIREBASE_SERVICE_ACCOUNT`, and (optionally) `ADMIN_CHAT_ID` as Worker secrets.
The Firebase service-account JSON must belong to the `deep-diver-game` project
and have Realtime Database access.

For notification testing, temporarily set the Worker variable
`ADMIN_TEST_MODE` to `true`. The account with the signed Telegram username
`@feranmiEdward` will then win a Stars or gift prize on every spin; all other
players keep the normal odds. Username matching is case-insensitive. Turn the
variable off or remove it after the test. The spin result reports whether
Telegram accepted the admin alert. Test wins are still recorded as pending
prizes and trigger the normal alert.

Players can use one free spin per UTC day. After using it, they can buy up to
five spin tickets per UTC day for 1,000 coins each. Ticket purchase and spin
requests are verified and applied server-side using Firebase ETag conditional
writes. Update both this Worker and the front-end constants together if the
ticket price or daily limit changes.

The Worker records every spin result in the live recent-rewards feed. Star/gift
wins are also recorded as pending and notify the admin; prizes are not
transferred automatically. The game still syncs its coin balance from the
client, so ticket checks do not make the overall coin economy cheat-proof. Do
not promise redeemable prizes until prize fulfillment, economy integrity, and
applicable Telegram/local rules are addressed.
