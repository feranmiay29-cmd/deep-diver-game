const BOT_TOKEN = process.env.BOT_TOKEN;
const DB_URL = "https://" + "https://firebaseio.com" + "/players.json";
const MINI_APP_URL = "https://" + "t.me" + "/DeepDiverRunBot";
const TG_API = "https://" + "api.telegram.org" + "/bot" + BOT_TOKEN + "/sendMessage";

const DEFAULT_MESSAGES = [
  "🎁 Your Daily Login Streak reward & Oxygen Tank are ready! Don't break your streak—claim today's bonus now! 🤿",
  "🚨 Players are climbing the Deep Diver Leaderboard! Dive now to protect your rank and earn more cash! 🏆",
  "🌊 Deep treasure awaits! Upgrade your Propeller & Oxygen Tank and see how deep you can go today! 💰"
];

async function sendNotifications() {
  if (!BOT_TOKEN) throw new Error("Missing BOT_TOKEN secret");

  const customMsg = (process.env.CUSTOM_MESSAGE || "").trim();
  const text = customMsg || DEFAULT_MESSAGES[new Date().getDate() % DEFAULT_MESSAGES.length];

  const res = await fetch(DB_URL);
  if (!res.ok) throw new Error("Firebase fetch failed: " + res.status);
  const players = await res.json();
  if (!players) return console.log("No players found yet.");

  const userIds = Object.keys(players).filter((id) => /^\d+$/.test(id));
  console.log(`Sending notification to ${userIds.length} players...`);

  let sent = 0;
  for (const chatId of userIds) {
    try {
      const tgRes = await fetch(TG_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          reply_markup: {
            inline_keyboard: [[{ text: "🤿 Dive & Claim Rewards", url: MINI_APP_URL }]]
          }
        })
      });
      const data = await tgRes.json();
      if (data.ok) sent++;
      else console.log(`Failed for ${chatId}:`, data.description);
    } catch (e) {
      console.log(`Error for ${chatId}:`, e.message);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  console.log(`Done! Successfully delivered to ${sent}/${userIds.length} players.`);
}

sendNotifications();
