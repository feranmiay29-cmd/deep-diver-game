const BOT_TOKEN = process.env.BOT_TOKEN;
const DB_URL = "https://deep-diver-game-default-rtdb.firebaseio.com/players.json";
const MINI_APP_URL = "https://t.me/DeepDiverRunBot/httpsferanmiay29cmdgithubi";
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
const DEFAULT_MESSAGES = [
  "🎁 Your 7-day login streak reward is ready to claim! Dive in today and climb the leaderboard. 🤿",
  "🏆 Keep your streak alive: claim your 7-day login reward and make your way up the leaderboard!",
  "🌊 Your next 7-day login streak reward is waiting. Dive back in, claim it, and climb the leaderboard!"
];

async function sendNotifications() {
  if (!BOT_TOKEN) throw new Error("Missing BOT_TOKEN secret");

  const customMsg = (process.env.CUSTOM_MESSAGE || "").trim();
  const dayIndex = Math.floor(Date.now() / 86400000) % DEFAULT_MESSAGES.length;
  const text = customMsg || DEFAULT_MESSAGES[dayIndex];

  const res = await fetch(DB_URL);
  if (!res.ok) throw new Error("Firebase fetch failed: " + res.status);
  const players = await res.json();
  if (!players || typeof players !== "object") {
    return console.log("No players found yet.");
  }

  const userIds = Object.keys(players).filter((id) =>
    /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0
  );
  console.log(`Sending notification to ${userIds.length} players...`);

  let sent = 0;
  for (const [index, id] of userIds.entries()) {
    const chatId = Number(id);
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
      if (tgRes.ok && data.ok) sent++;
      else console.log(`Failed for ${chatId}:`, data.description || tgRes.status);
    } catch (e) {
      console.log(`Error for ${chatId}:`, e.message);
    }

    if (index < userIds.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  console.log(`Done! Successfully delivered to ${sent}/${userIds.length} players.`);
}

sendNotifications();
