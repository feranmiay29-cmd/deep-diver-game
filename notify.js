const BOT_TOKEN = process.env.BOT_TOKEN;
const DB_URL = "https://deep-diver-game-default-rtdb.firebaseio.com/players.json";
const MINI_APP_URL = "https://t.me/DeepDiverRunBot/httpsferanmiay29cmdgithubi";
const BOT_USERNAME = "DeepDiverRunBot";
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
const DEFAULT_MESSAGES = [
  "🎡 Your free spin is ready—and a rare prize is 50 Telegram Stars. Dive in and see where the wheel lands!",
  "🏆 Race to Level 40: the first 3 divers each win 100 Telegram Stars. Check the live podium and make your move!",
  "💎 Star gifts are waiting on the spin wheel, alongside a chance to win 50 Telegram Stars. Your next spin could be the one!",
  "⚡ The Level 40 podium pays 100 Telegram Stars to each of the first 3 finishers. How close are you?",
  "🎁 Your free daily spin is waiting, with Telegram Stars and Star gifts among the possible prizes. Take your shot!",
  "🤝 Bring a friend into the deep: earn 200 coins when a new player opens the game from your personal invite link."
];

async function sendNotifications() {
  if (!BOT_TOKEN) throw new Error("Missing BOT_TOKEN secret");

  const customMsg = (process.env.CUSTOM_MESSAGE || "").trim();
  const dayIndex = Math.floor(Date.now() / 86400000) % DEFAULT_MESSAGES.length;
  const message = customMsg || DEFAULT_MESSAGES[dayIndex];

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
    const referralUrl = `https://t.me/${BOT_USERNAME}?startapp=ref_${id}`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(referralUrl)}&text=${encodeURIComponent("🤿 Play Deep Diver with me!")}`;
    const text = `${message}\n\n🤝 Invite a friend and earn 200 coins when a new diver joins:\n${referralUrl}`;
    try {
      const tgRes = await fetch(TG_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          reply_markup: {
            inline_keyboard: [[
              { text: "🤿 Dive Into the Game", url: MINI_APP_URL },
              { text: "🤝 Invite Friends", url: shareUrl }
            ]]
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
