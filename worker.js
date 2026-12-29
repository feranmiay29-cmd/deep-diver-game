const DB_URL = "https://deep-diver-game-default-rtdb.firebaseio.com";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DAILY_AD_LIMIT = 6;
const AD_COOLDOWN_MS = 60_000;
const BOOST_DURATION_MS = 10 * 60_000;
const SPIN_TICKET_COST = 1000;
const SPIN_TICKET_DAILY_LIMIT = 5;
const MAX_PLAYER_WRITE_ATTEMPTS = 5;
const ADMIN_TELEGRAM_USERNAME = "feranmiEdward".toLowerCase();
const ADMIN_TEST_WEIGHTS = [0, 0, 0, 0, 0, 1, 1, 1];

const FIREBASE_SCOPES = [
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/firebase.database"
].join(" ");

const SLICES = [
  { name: "50 Coins", weight: 3000 },
  { name: "150 Coins", weight: 2500 },
  { name: "Extra O2", weight: 2000 },
  { name: "2x Boost", weight: 1500 },
  { name: "500 Coins", weight: 900 },
  { name: "50 Telegram Stars", weight: 70 },
  { name: "50 Stars Gift", weight: 25 },
  { name: "100 Stars Gift", weight: 5 }
];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

async function parseJsonResponse(response, serviceName) {
  const text = await response.text();
  let data;

  try {
    data = JSON.parse(text);
  } catch {
    const contentType = response.headers.get("content-type") || "unknown content type";
    throw new Error(
      `${serviceName} returned non-JSON (HTTP ${response.status}, ${contentType}).`
    );
  }

  if (!response.ok) {
    const detail = typeof data?.error === "string"
      ? data.error
      : data?.error?.message || "";
    throw new Error(
      `${serviceName} failed (HTTP ${response.status})` +
      `${detail ? `: ${detail}` : ""}.`
    );
  }

  return data;
}

function base64UrlEncode(value) {
  const bytes = typeof value === "string"
    ? new TextEncoder().encode(value)
    : value;
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function hmacSha256(keyBytes, dataStr) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(dataStr)
  );
  return new Uint8Array(signature);
}

async function verifyTelegramInitData(initData, botToken) {
  if (!initData) {
    throw new Error("Open the game in Telegram to spin.");
  }
  if (!botToken) {
    throw new Error("The BOT_TOKEN secret is not configured.");
  }

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) {
    throw new Error("Invalid Telegram session.");
  }

  const checkString = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secret = await hmacSha256(
    new TextEncoder().encode("WebAppData"),
    botToken
  );
  const expectedBytes = await hmacSha256(secret, checkString);
  const expectedHex = [...expectedBytes]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");

  if (expectedHex !== hash.toLowerCase()) {
    throw new Error("Invalid Telegram session.");
  }

  let user;
  try {
    user = JSON.parse(params.get("user") || "");
  } catch {
    throw new Error("Invalid Telegram user data.");
  }

  if (!user || user.id === undefined || user.id === null) {
    throw new Error("Invalid Telegram user data.");
  }

  return user;
}

async function getGoogleAccessToken(saJson) {
  if (!saJson) {
    throw new Error("The FIREBASE_SERVICE_ACCOUNT secret is not configured.");
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(saJson);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid JSON.");
  }

  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error(
      "FIREBASE_SERVICE_ACCOUNT must include client_email and private_key."
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const unsignedJwt = [
    base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    base64UrlEncode(JSON.stringify({
      iss: serviceAccount.client_email,
      scope: FIREBASE_SCOPES,
      aud: GOOGLE_TOKEN_URL,
      iat: now,
      exp: now + 3600
    }))
  ].join(".");

  const pem = serviceAccount.private_key.replace(
    /-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,
    ""
  );
  const keyBytes = Uint8Array.from(atob(pem), char => char.charCodeAt(0));
  const signingKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey,
    new TextEncoder().encode(unsignedJwt)
  );
  const assertion =
    `${unsignedJwt}.${base64UrlEncode(new Uint8Array(signature))}`;

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const data = await parseJsonResponse(response, "Google OAuth");

  if (!data.access_token) {
    throw new Error("Google OAuth did not return an access token.");
  }

  return data.access_token;
}

function firebasePlayerUrl(uid) {
  return `${DB_URL}/players/${encodeURIComponent(uid)}.json`;
}

async function readPlayer(uid, accessToken) {
  const response = await fetch(firebasePlayerUrl(uid), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "X-Firebase-ETag": "true"
    }
  });
  const player = await parseJsonResponse(response, "Firebase");
  const etag = response.headers.get("ETag");

  if (!etag) {
    throw new Error("Firebase did not return a player ETag for a safe update.");
  }

  return {
    player: player || { id: uid, cash: 0 },
    etag
  };
}

async function updatePlayer(uid, accessToken, update) {
  const url = firebasePlayerUrl(uid);

  for (let attempt = 0; attempt < MAX_PLAYER_WRITE_ATTEMPTS; attempt++) {
    const { player, etag } = await readPlayer(uid, accessToken);
    const result = update(player);

    if (!result.changed) {
      return result;
    }

    const response = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "If-Match": etag
      },
      body: JSON.stringify(player)
    });

    if (response.status === 412) {
      continue;
    }

    await parseJsonResponse(response, "Firebase player update");
    return result;
  }

  throw new Error("Player data changed repeatedly. Please retry the request.");
}

function getWeightedSliceIndex(adminTestMode = false) {
  const weights = adminTestMode
    ? ADMIN_TEST_WEIGHTS
    : SLICES.map(slice => slice.weight);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);

  let roll = values[0] % total;
  for (let i = 0; i < weights.length; i++) {
    if (roll < weights[i]) return i;
    roll -= weights[i];
  }

  return 0;
}

function isAdminTelegramUser(user) {
  return String(user?.username || "").replace(/^@/, "").toLowerCase() ===
    ADMIN_TELEGRAM_USERNAME;
}

function grantPrize(player, sliceIndex, now, requestId) {
  if ([0, 1, 4].includes(sliceIndex)) {
    const coins = [50, 150, 500][[0, 1, 4].indexOf(sliceIndex)];
    player.cash = Number(player.cash || 0) + coins;
    player.totalEarned = Number(player.totalEarned || 0) + coins;
  } else if (sliceIndex === 2 || sliceIndex === 3) {
    const boostKey = sliceIndex === 2 ? "tankLvl" : "finsLvl";
    player.gearBoostExpiresAt = player.gearBoostExpiresAt || {};
    player.gearBoostExpiresAt[boostKey] =
      Math.max(now, Number(player.gearBoostExpiresAt[boostKey] || 0)) +
      BOOST_DURATION_MS;
  } else {
    player.pendingSpinGifts = player.pendingSpinGifts || [];
    player.pendingSpinGifts.push({
      requestId,
      prize: SLICES[sliceIndex].name,
      status: "pending",
      createdAt: now
    });
  }
}

async function recordSpinReward(accessToken, username, outcome) {
  const rewardUrl =
    `${DB_URL}/gift_winners/${outcome.createdAt}_${encodeURIComponent(outcome.requestId)}.json`;

  try {
    const response = await fetch(rewardUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        username,
        prize: SLICES[outcome.sliceIndex].name,
        createdAt: outcome.createdAt
      })
    });
    await parseJsonResponse(response, "Firebase wheel-reward update");
    return true;
  } catch (error) {
    console.error("Could not save wheel-reward record:", error);
    return false;
  }
}

async function notifyAdminOfGiftWinner(env, uid, username, outcome) {
  if (!env.ADMIN_CHAT_ID) {
    console.error("Could not send Telegram winner notification: ADMIN_CHAT_ID is not configured.");
    return false;
  }

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.ADMIN_CHAT_ID,
          text:
            `🎉 STAR/GIFT WINNER!\nUser: @${username} (${uid})\n` +
            `Prize: ${SLICES[outcome.sliceIndex].name}`
        })
      }
    );
    const result = await parseJsonResponse(response, "Telegram");
    if (!response.ok || !result.ok) {
      console.error("Telegram notification failed:", result.description);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Could not send Telegram winner notification:", error);
    return false;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    try {
      const {
        action = "spin",
        initData,
        spinType,
        requestId
      } = body || {};

      if (
        typeof requestId !== "string" ||
        !/^[A-Za-z0-9-]{1,80}$/.test(requestId)
      ) {
        return jsonResponse({ error: "Invalid request ID." }, 400);
      }

      const user = await verifyTelegramInitData(initData, env.BOT_TOKEN);
      const uid = String(user.id);
      const username = user.username || `Diver_${uid}`;
      const adminTestMode =
        env.ADMIN_TEST_MODE === "true" && isAdminTelegramUser(user);
      const today = new Date().toISOString().slice(0, 10);
      const now = Date.now();
      const accessToken = await getGoogleAccessToken(
        env.FIREBASE_SERVICE_ACCOUNT
      );

      if (action === "purchaseTicket") {
        const result = await updatePlayer(uid, accessToken, player => {
          const purchases = player.spinTicketPurchases || {};
          if (Object.hasOwn(purchases, requestId)) {
            return { changed: false, body: purchases[requestId] };
          }

          const state = player.spinState || {};
          if (state.freeSpinDate !== today) {
            return {
              changed: false,
              status: 409,
              body: { error: "Use today's free spin before buying a ticket." }
            };
          }

          const ticketsPurchasedToday =
            state.ticketPurchaseDate === today
              ? Number(state.ticketsPurchasedToday || 0)
              : 0;

          if (ticketsPurchasedToday >= SPIN_TICKET_DAILY_LIMIT) {
            return {
              changed: false,
              status: 409,
              body: { error: "You have reached today's ticket purchase limit." }
            };
          }

          const cash = Number(player.cash || 0);
          if (!Number.isFinite(cash) || cash < SPIN_TICKET_COST) {
            return {
              changed: false,
              status: 409,
              body: { error: "You do not have enough coins to buy a ticket." }
            };
          }

          const newPurchaseCount = ticketsPurchasedToday + 1;
          player.cash = cash - SPIN_TICKET_COST;
          player.spinTickets = Math.max(0, Number(player.spinTickets) || 0) + 1;
          player.spinState = {
            ...state,
            ticketPurchaseDate: today,
            ticketsPurchasedToday: newPurchaseCount
          };

          const resultBody = {
            cash: player.cash,
            tickets: player.spinTickets,
            ticketsPurchasedToday: newPurchaseCount,
            ticketPurchaseDate: today
          };
          purchases[requestId] = resultBody;
          player.spinTicketPurchases = purchases;

          return { changed: true, body: resultBody };
        });

        return jsonResponse(result.body, result.status || 200);
      }

      if (action !== "spin" || !["free", "ad", "ticket"].includes(spinType)) {
        return jsonResponse({ error: "Invalid spin request." }, 400);
      }

      const result = await updatePlayer(uid, accessToken, player => {
        const requests = player.spinRequests || {};
        if (Object.hasOwn(requests, requestId)) {
          return {
            changed: false,
            body: requests[requestId],
            replayed: true
          };
        }

        const state = player.spinState || {};
        const adSpinsUsed =
          state.adSpinDate === today ? Number(state.adSpinsUsed || 0) : 0;

        if (spinType === "free" && state.freeSpinDate === today) {
          return {
            changed: false,
            status: 409,
            body: { error: "Your free spin has already been used today." }
          };
        }

        if (spinType === "ad" && adSpinsUsed >= DAILY_AD_LIMIT) {
          return {
            changed: false,
            status: 409,
            body: { error: "You have used all ad spins for today." }
          };
        }

        if (
          spinType === "ad" &&
          now - Number(state.lastAdSpinAt || 0) < AD_COOLDOWN_MS
        ) {
          return {
            changed: false,
            status: 409,
            body: { error: "Please wait before using another ad spin." }
          };
        }

        if (spinType === "ticket" && Number(player.spinTickets || 0) < 1) {
          return {
            changed: false,
            status: 409,
            body: { error: "You do not have a spin ticket." }
          };
        }

        if (spinType === "ticket" && state.freeSpinDate !== today) {
          return {
            changed: false,
            status: 409,
            body: { error: "Use today's free spin before using a ticket." }
          };
        }

        const sliceIndex = getWeightedSliceIndex(adminTestMode);
        const remainingAdSpins = spinType === "ad"
          ? DAILY_AD_LIMIT - adSpinsUsed - 1
          : DAILY_AD_LIMIT - adSpinsUsed;

        if (spinType === "free") {
          state.freeSpinDate = today;
        } else if (spinType === "ad") {
          state.adSpinDate = today;
          state.adSpinsUsed = adSpinsUsed + 1;
          state.lastAdSpinAt = now;
        } else {
          player.spinTickets = Number(player.spinTickets) - 1;
        }

        grantPrize(player, sliceIndex, now, requestId);

        const ticketsPurchasedToday =
          state.ticketPurchaseDate === today
            ? Number(state.ticketsPurchasedToday || 0)
            : 0;
        const outcome = {
          sliceIndex,
          remainingAdSpins,
          remainingTickets: Math.max(0, Number(player.spinTickets) || 0),
          ticketsPurchasedToday,
          ticketPurchaseDate: state.ticketPurchaseDate || "",
          adminTestMode,
          createdAt: now,
          requestId
        };

        requests[requestId] = outcome;
        player.spinRequests = requests;
        player.spinState = state;

        return {
          changed: true,
          body: outcome,
          giftWinner: sliceIndex >= 5
        };
      });

      if (result.status) {
        return jsonResponse(result.body, result.status);
      }

      const responseBody = { ...result.body };
      if (!result.replayed) {
        responseBody.rewardBroadcast =
          await recordSpinReward(accessToken, username, result.body);
        if (result.giftWinner) {
          responseBody.adminNotificationSent =
            await notifyAdminOfGiftWinner(env, uid, username, result.body);
        }
      }

      return jsonResponse(responseBody);
    } catch (error) {
      console.error("Spin request failed:", error);
      return jsonResponse(
        { error: error.message || "Spin failed" },
        500
      );
    }
  }
};
