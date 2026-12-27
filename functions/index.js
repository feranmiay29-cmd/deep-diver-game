const { createHmac, timingSafeEqual } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getDatabase } = require("firebase-admin/database");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");

initializeApp({
  databaseURL: "https://deep-diver-game-default-rtdb.firebaseio.com"
});

const db = getFirestore();
const realtimeDb = getDatabase();
const BOT_TOKEN = defineSecret("BOT_TOKEN");
const ADMIN_CHAT_ID = defineSecret("ADMIN_CHAT_ID");
const WINNER_LIMIT = 3;
const ADMIN_TELEGRAM_USERNAME = "feranmiedward";
const ADMIN_TELEGRAM_CONTACT = "feranmiEdward";

function verifyTelegramUser(initData, botToken) {
  if (typeof initData !== "string" || !initData) {
    throw new HttpsError("unauthenticated", "Valid Telegram Web App data is required.");
  }

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash)) {
    throw new HttpsError("unauthenticated", "Telegram Web App data signature is invalid.");
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const actualHash = Buffer.from(receivedHash, "hex");
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    throw new HttpsError("unauthenticated", "Telegram Web App data signature is invalid.");
  }

  let user;
  try {
    user = JSON.parse(params.get("user") || "");
  } catch {
    throw new HttpsError("unauthenticated", "Telegram user data is invalid.");
  }
  if ((typeof user?.id !== "string" && typeof user?.id !== "number") || !String(user.id)) {
    throw new HttpsError("unauthenticated", "Telegram user data is invalid.");
  }
  return user;
}

exports.getGameStats = onCall({ secrets: [BOT_TOKEN] }, async (request) => {
  const telegramUser = verifyTelegramUser(request.data?.initData, BOT_TOKEN.value());
  const username = String(telegramUser.username || "").replace(/^@/, "").toLowerCase();
  if (username !== ADMIN_TELEGRAM_USERNAME) {
    throw new HttpsError("permission-denied", "Admin access required.");
  }

  const snapshot = await realtimeDb.ref("players").get();
  const players = snapshot.val();
  const totalUsers = players && typeof players === "object"
    ? Object.keys(players).length
    : 0;

  return {
    totalUsers,
    checkedAt: Date.now()
  };
});

exports.claimChallengeSpot = onCall({ secrets: [BOT_TOKEN] }, async (request) => {
  const { userId, username, levelReached, cycleId, initData } = request.data || {};

  if (
    typeof username !== "string" ||
    !username.trim() ||
    typeof cycleId !== "string" ||
    cycleId !== "cycle_1" ||
    levelReached !== 40
  ) {
    throw new HttpsError("invalid-argument", "Valid user, username, level, and cycle are required.");
  }

  const telegramUser = verifyTelegramUser(initData, BOT_TOKEN.value());
  const normalizedUserId = String(telegramUser.id);
  if (String(userId) !== normalizedUserId) {
    throw new HttpsError("permission-denied", "Telegram user ID does not match signed user data.");
  }
  const telegramUsername = typeof telegramUser.username === "string"
    ? telegramUser.username.trim().replace(/^@/, "")
    : "";
  const verifiedUsername = String(
    telegramUsername ||
    [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(" ").trim() ||
    "Diver"
  );

  const challengeRef = db.collection("challenges").doc(cycleId);
  const claimRef = challengeRef.collection("claims").doc(normalizedUserId);
  return db.runTransaction(async (transaction) => {
    const challenge = await transaction.get(challengeRef);
    const claim = await transaction.get(claimRef);
    const winners = challenge.exists ? challenge.get("winners") || [] : [];
    if (!Array.isArray(winners)) {
      throw new HttpsError("failed-precondition", "Challenge winners data is invalid.");
    }

    const existingWinner = winners.find(
      (winner) => String(winner?.userId) === normalizedUserId
    );
    if (existingWinner) {
      const repairedWinner = {
        ...existingWinner,
        username: verifiedUsername,
        telegramUsername: telegramUsername || null,
        userId: normalizedUserId
      };
      if (
        existingWinner.username !== repairedWinner.username ||
        existingWinner.telegramUsername !== repairedWinner.telegramUsername
      ) {
        transaction.set(challengeRef, {
          winners: winners.map((winner) =>
            String(winner?.userId) === normalizedUserId ? repairedWinner : winner
          )
        }, { merge: true });
      }
      return { success: false, reason: "already_claimed", rank: existingWinner.rank };
    }

    if (claim.exists) {
      const { rank, claimedAt } = claim.data();
      if (
        !Number.isInteger(rank) ||
        rank < 1 ||
        rank > WINNER_LIMIT ||
        !Number.isFinite(claimedAt) ||
        winners.length >= WINNER_LIMIT ||
        winners.some((winner) => winner?.rank === rank)
      ) {
        throw new HttpsError("failed-precondition", "Existing challenge claim cannot be restored.");
      }

      const restoredWinner = {
        rank,
        username: verifiedUsername,
        telegramUsername: telegramUsername || null,
        userId: normalizedUserId,
        claimedAt
      };
      transaction.set(challengeRef, {
        winners: [...winners, restoredWinner].sort((left, right) => left.rank - right.rank)
      }, { merge: true });
      return { success: true, rank, recovered: true };
    }

    if (winners.length >= WINNER_LIMIT) {
      return { success: false, reason: "challenge_full" };
    }

    const rank = winners.length + 1;
    const claimedAt = Date.now();
    transaction.set(claimRef, { rank, claimedAt });
    transaction.set(challengeRef, {
      winners: [...winners, {
        rank,
        username: verifiedUsername,
        telegramUsername: telegramUsername || null,
        userId: normalizedUserId,
        claimedAt
      }]
    }, { merge: true });

    return { success: true, rank };
  });
});

exports.notifyAdminOnWinner = onDocumentWritten(
  {
    document: "challenges/{cycleId}",
    secrets: [BOT_TOKEN, ADMIN_CHAT_ID],
    retry: true
  },
  async (event) => {
    const beforeWinners = event.data.before.get("winners") || [];
    const afterWinners = event.data.after.get("winners") || [];

    if (!Array.isArray(beforeWinners) || !Array.isArray(afterWinners)) {
      throw new Error("Challenge winners data must be an array.");
    }
    const previousWinnersById = new Map(
      beforeWinners
        .filter((winner) => typeof winner?.userId === "string" && winner.userId)
        .map((winner) => [winner.userId, winner])
    );
    const newWinners = afterWinners.filter(
      (winner) => {
        const userId = typeof winner?.userId === "string" ? winner.userId : "";
        const previousWinner = previousWinnersById.get(userId);
        return !previousWinner ||
          previousWinner.username !== winner.username ||
          previousWinner.telegramUsername !== winner.telegramUsername;
      }
    );
    if (!newWinners.length) {
      return;
    }

    for (const latestWinner of newWinners) {
      const rank = latestWinner.rank;
      const claimedAt = latestWinner.claimedAt;
      if (
        !Number.isInteger(rank) ||
        rank < 1 ||
        rank > WINNER_LIMIT ||
        !Number.isFinite(claimedAt) ||
        typeof latestWinner.userId !== "string" ||
        !latestWinner.userId
      ) {
        throw new Error("New challenge winner has invalid rank, userId, or claimedAt data.");
      }

      const message = [
        `🏆 Challenge winner (Rank ${rank}/${WINNER_LIMIT})`,
        `Username: ${String(latestWinner.username || "Diver").trim() || "Diver"}`,
        `Telegram contact: ${latestWinner.telegramUsername
          ? `@${latestWinner.telegramUsername}`
          : `No public username (user ID: ${latestWinner.userId})`}`,
        `Claimed at (UTC): ${new Date(claimedAt).toISOString()}`,
        `Spots remaining: ${Math.max(0, WINNER_LIMIT - rank)}`
      ].join("\n");
      const telegramUrl = `https://api.telegram.org/bot${BOT_TOKEN.value()}/sendMessage`;
      const response = await fetch(
        telegramUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: ADMIN_CHAT_ID.value(),
            text: message
          })
        }
      );
      const result = await response.json();

      if (!response.ok || !result.ok) {
        logger.error("Telegram winner notification failed", {
          status: response.status,
          description: result.description
        });
        throw new Error("Telegram winner notification failed.");
      }

      const winnerMessage = `🏆 CONGRATULATIONS! You locked Rank #${latestWinner.rank} of 3 on the Deep Diver Level 40 Challenge! Your 100 Telegram Stars prize is confirmed. Sit tight—your Stars will be sent shortly. If you do not have a public @username, message @${ADMIN_TELEGRAM_CONTACT} with your User ID: ${latestWinner.userId} to receive your prize.`;
      try {
        const winnerResponse = await fetch(telegramUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: latestWinner.userId,
            text: winnerMessage
          })
        });
        const winnerResult = await winnerResponse.json();

        if (!winnerResponse.ok || !winnerResult.ok) {
          logger.error("Telegram direct winner notification failed", {
            status: winnerResponse.status,
            description: winnerResult.description,
            userId: latestWinner.userId
          });
        }
      } catch (error) {
        logger.error("Telegram direct winner notification failed", {
          error: error.message,
          userId: latestWinner.userId
        });
      }
    }
  }
);
