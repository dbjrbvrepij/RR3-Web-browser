const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onObjectFinalized } = require("firebase-functions/v2/storage");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const { setGlobalOptions } = require("firebase-functions/v2");
const { randomInt, randomUUID, createHash } = require("node:crypto");
const { tmpdir } = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");
const { spawn } = require("node:child_process");
const ffmpegPath = require("ffmpeg-static");
const engine = require("./game-engine");

initializeApp();
setGlobalOptions({ region: "asia-south1", maxInstances: 20 });
const db = getFirestore();
const authAdmin = getAuth();
const storage = getStorage();
const ADMIN_REFERRAL_CODE = defineSecret("ADMIN_REFERRAL_CODE");
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,18}$/;

function requireUser(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to continue.");
  return request.auth.uid;
}
function requireAdmin(request) {
  const uid = requireUser(request);
  if (request.auth.token.admin !== true) throw new HttpsError("permission-denied", "Administrator access is required.");
  return uid;
}
function cleanText(value, max = 40) {
  return String(value || "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, max);
}
function normalizeUsername(value) { return cleanText(value, 18).replace(/\s+/g, "_"); }
function profileRef(uid) { return db.collection("profiles").doc(uid); }
function roomRef(code) { return db.collection("rooms").doc(String(code)); }
function assertRoomMember(room, uid) {
  if (!room.players.some(player => player.uid === uid)) throw new HttpsError("permission-denied", "You are not a player in this room. Spectators are not allowed.");
}
function assertRoomActive(room) {
  if (room.expiresAtMs && room.expiresAtMs < Date.now() && room.status === "waiting") throw new HttpsError("failed-precondition", "This room has expired.");
}
function userSummary(uid, profile) {
  return {
    uid,
    username: profile.username || `Player_${uid.slice(-4)}`,
    avatarUrl: profile.avatarUrl || "",
    diceSkinUrl: profile.diceSkinUrl || "",
    celebrationUrl: profile.celebrationUrl || ""
  };
}
function initialPlayers(count, hostUid, hostProfile) {
  const colorList = engine.colorsForCount(count);
  return [{ ...userSummary(hostUid, hostProfile), color: colorList[0], ready: false, connected: true, joinedAt: Date.now(), lastSeenAt: Date.now() }];
}
function roomResponse(code, room) { return { code, status: room.status, playerCount: room.playerCount, mode: room.mode }; }

async function enforceRateLimit(request, uid, action, maxAttempts, windowMs, message) {
  const ip = String(request.rawRequest?.ip || "unknown");
  const key = createHash("sha256").update(`${uid}|${ip}`).digest("hex").slice(0, 40);
  const ref = db.collection("rateLimits").doc(`${action}-${key}`);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const data = snap.exists ? snap.data() : {};
    const withinWindow = data.windowStartMs && now - data.windowStartMs < windowMs;
    const count = withinWindow ? Number(data.count || 0) : 0;
    if (count >= maxAttempts) throw new HttpsError("resource-exhausted", message);
    tx.set(ref, { windowStartMs: withinWindow ? data.windowStartMs : now, count: count + 1, updatedAtMs: now });
  });
}

exports.ensureProfile = onCall(async request => {
  const uid = requireUser(request);
  const ref = profileRef(uid);
  const snap = await ref.get();
  const user = await authAdmin.getUser(uid);
  if (snap.exists) {
    const requestedExisting = normalizeUsername(request.data?.username || user.displayName || "");
    const existing = snap.data();
    if (USERNAME_RE.test(requestedExisting) && existing.username?.startsWith("Player_") && existing.username !== requestedExisting) {
      await db.runTransaction(async tx => {
        const [profileSnap, newIndexSnap] = await Promise.all([tx.get(ref), tx.get(db.collection("usernameIndex").doc(requestedExisting.toLowerCase()))]);
        if (!profileSnap.exists || !profileSnap.data().username?.startsWith("Player_")) return;
        if (newIndexSnap.exists && newIndexSnap.data().uid !== uid) return;
        const oldIndexRef = db.collection("usernameIndex").doc(String(profileSnap.data().username).toLowerCase());
        const oldIndexSnap = await tx.get(oldIndexRef);
        if (oldIndexSnap.exists && oldIndexSnap.data().uid === uid) tx.delete(oldIndexRef);
        tx.set(db.collection("usernameIndex").doc(requestedExisting.toLowerCase()), { uid, createdAt: FieldValue.serverTimestamp() });
        tx.update(ref, { username: requestedExisting });
      });
    }
    return { profile: (await ref.get()).data() };
  }
  let requested = normalizeUsername(request.data?.username || user.displayName || `Player_${uid.slice(-4)}`);
  if (!USERNAME_RE.test(requested)) requested = `Player_${uid.slice(-4)}`;
  let chosen = requested;
  const indexRef = name => db.collection("usernameIndex").doc(name.toLowerCase());
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.exists) return;
    let key = chosen.toLowerCase();
    let idx = await tx.get(indexRef(key));
    if (idx.exists && idx.data().uid !== uid) {
      chosen = `${requested.slice(0, 13)}_${uid.slice(-4)}`;
      key = chosen.toLowerCase();
      idx = await tx.get(indexRef(key));
      if (idx.exists && idx.data().uid !== uid) throw new HttpsError("already-exists", "Could not reserve a username. Try another one.");
    }
    tx.set(indexRef(key), { uid, createdAt: FieldValue.serverTimestamp() });
    tx.set(ref, {
      uid, username: chosen, playerId: `RR-${uid.slice(0, 8).toUpperCase()}`,
      avatarUrl: user.photoURL || "", role: request.auth.token.admin === true ? "admin" : "player",
      wins: 0, losses: 0, matches: 0, createdAt: FieldValue.serverTimestamp(),
      diceSkinUrl: "", celebrationUrl: "", celebrationProcessing: false
    });
    tx.set(db.collection("privateProfiles").doc(uid), { email: user.email || "", emailVerified: user.emailVerified || false }, { merge: true });
  });
  return { profile: (await ref.get()).data() };
});

exports.createPrivateRoom = onCall(async request => {
  const uid = requireUser(request);
  if (request.auth.token.firebase?.sign_in_provider !== "google.com" && request.auth.token.email_verified !== true) throw new HttpsError("failed-precondition", "Verify your email address before creating online rooms.");
  await enforceRateLimit(request, uid, "create-room", 5, 10 * 60 * 1000, "Too many rooms created. Try again later.");
  const count = Number(request.data?.playerCount);
  if (![2, 3, 4].includes(count)) throw new HttpsError("invalid-argument", "Choose 2, 3 or 4 players.");
  const mode = ["classic", "quick", "custom"].includes(request.data?.mode) ? request.data.mode : "classic";
  const settings = engine.cleanSettings(request.data?.settings || {}, mode);
  const pSnap = await profileRef(uid).get();
  if (!pSnap.exists) throw new HttpsError("failed-precondition", "Your player profile is not ready yet.");
  const players = initialPlayers(count, uid, pSnap.data());
  const codeColors = engine.colorsForCount(count);
  let code, created = false, room;
  for (let attempt = 0; attempt < 12 && !created; attempt++) {
    code = String(randomInt(100000, 1000000));
    const ref = roomRef(code);
    room = {
      code, hostUid: uid, playerCount: count, mode, settings, status: "waiting",
      players, playerUids: [uid], gameState: null, createdAtMs: Date.now(), expiresAtMs: Date.now() + ROOM_TTL_MS,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    };
    try { await ref.create(room); created = true; } catch (error) { if (error.code !== 6 && error.code !== "already-exists") throw error; }
  }
  if (!created) throw new HttpsError("resource-exhausted", "Could not allocate a room code. Try again.");
  return roomResponse(code, room);
});

exports.joinPrivateRoom = onCall(async request => {
  const uid = requireUser(request);
  if (request.auth.token.firebase?.sign_in_provider !== "google.com" && request.auth.token.email_verified !== true) throw new HttpsError("failed-precondition", "Verify your email address before joining online rooms.");
  const code = String(request.data?.code || "").replace(/\D/g, "").slice(0, 6);
  if (!/^\d{6}$/.test(code)) throw new HttpsError("invalid-argument", "Enter a six-digit room code.");
  await enforceRateLimit(request, uid, "join-room", 8, 10 * 60 * 1000, "Too many room-code attempts. Try again in a few minutes.");
  const pSnap = await profileRef(uid).get();
  if (!pSnap.exists) throw new HttpsError("failed-precondition", "Your profile is not ready.");
  const ref = roomRef(code);
  let response;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Room not found. Check the code.");
    const room = snap.data(); assertRoomActive(room);
    if (room.status !== "waiting") throw new HttpsError("failed-precondition", "This match has already started.");
    if (room.players.some(p => p.uid === uid)) { response = roomResponse(code, room); return; }
    if (room.players.length >= room.playerCount) throw new HttpsError("resource-exhausted", "This room is full.");
    const used = new Set(room.players.map(p => p.color));
    const color = engine.colorsForCount(room.playerCount).find(c => !used.has(c));
    if (!color) throw new HttpsError("failed-precondition", "No player seat is available.");
    const player = { ...userSummary(uid, pSnap.data()), color, ready: false, connected: true, joinedAt: Date.now(), lastSeenAt: Date.now() };
    room.players.push(player); room.playerUids.push(uid); room.updatedAt = FieldValue.serverTimestamp();
    tx.update(ref, { players: room.players, playerUids: room.playerUids, updatedAt: room.updatedAt });
    response = roomResponse(code, room);
  });
  return response;
});

exports.setRoomReady = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || "");
  const ref = roomRef(code);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) throw new HttpsError("not-found", "Room not found.");
    const room = snap.data(); assertRoomActive(room); if (room.status !== "waiting") throw new HttpsError("failed-precondition", "The match has started.");
    const index = room.players.findIndex(p => p.uid === uid); if (index < 0) throw new HttpsError("permission-denied", "You are not in this room.");
    room.players[index].ready = Boolean(request.data?.ready); room.players[index].connected = true; room.players[index].lastSeenAt = Date.now();
    tx.update(ref, { players: room.players, updatedAt: FieldValue.serverTimestamp() });
  });
  return { success: true };
});

exports.startPrivateMatch = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), ref = roomRef(code);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) throw new HttpsError("not-found", "Room not found.");
    const room = snap.data(); assertRoomActive(room);
    if (room.hostUid !== uid) throw new HttpsError("permission-denied", "Only the host can start the match.");
    if (room.status !== "waiting") throw new HttpsError("failed-precondition", "The match has already started.");
    if (room.players.length !== room.playerCount) throw new HttpsError("failed-precondition", "The room needs all selected players before starting.");
    if (!room.players.every(p => p.ready)) throw new HttpsError("failed-precondition", "Every player must be ready.");
    const gameState = engine.createGameState(room.players, room.settings);
    tx.update(ref, { status: "playing", gameState, startedAtMs: Date.now(), expiresAtMs: null, updatedAt: FieldValue.serverTimestamp() });
  });
  return { success: true };
});

exports.rollRoomDice = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), ref = roomRef(code);
  const overrideRef = db.collection("pendingDiceOverrides").doc(uid);
  let result;
  const randomRoll = randomInt(1, 7);
  await db.runTransaction(async tx => {
    const [roomSnap, overrideSnap] = await Promise.all([tx.get(ref), tx.get(overrideRef)]);
    const auditSnap = overrideSnap.exists && overrideSnap.data().auditId ? await tx.get(db.collection("adminAudit").doc(overrideSnap.data().auditId)) : null;
    if (!roomSnap.exists) throw new HttpsError("not-found", "Room not found.");
    const room = roomSnap.data(); assertRoomMember(room, uid);
    if (room.status !== "playing") throw new HttpsError("failed-precondition", "The match is not active.");
    const game = room.gameState;
    if (room.settings.turnTimer && Date.now() - game.turnStartedAt > room.settings.turnTimer * 1000) {
      engine.nextTurn(game, room.players.length); engine.appendLog(game, "Turn timer expired. The turn passed."); game.version++;
      tx.update(ref, { gameState: game, updatedAt: FieldValue.serverTimestamp() }); result = { advanced: true, timedOut: true }; return;
    }
    const current = room.players[game.turnIndex];
    if (!current || current.uid !== uid) throw new HttpsError("permission-denied", "It is not your turn.");
    let roll = randomRoll, overrideUsed = false;
    if (overrideSnap.exists) {
      const pending = overrideSnap.data();
      if (pending.expiresAtMs < Date.now()) tx.delete(overrideRef);
      else if (pending.roomCode === code) { roll = pending.value; overrideUsed = true; tx.delete(overrideRef); if (auditSnap?.exists) tx.update(auditSnap.ref, { consumed: true, consumedAt: FieldValue.serverTimestamp() }); }
    }
    try { result = engine.resolveRoll(game, room, uid, roll, overrideUsed); }
    catch (error) { throw new HttpsError("failed-precondition", error.message); }
    tx.update(ref, { gameState: game, updatedAt: FieldValue.serverTimestamp() });
  });
  return result;
});

exports.moveRoomToken = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), tokenIndex = Number(request.data?.tokenIndex), ref = roomRef(code);
  let result;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) throw new HttpsError("not-found", "Room not found.");
    const room = snap.data(); assertRoomMember(room, uid);
    if (room.status !== "playing") throw new HttpsError("failed-precondition", "The match is not active.");
    const game = room.gameState;
    if (room.settings.turnTimer && Date.now() - game.turnStartedAt > room.settings.turnTimer * 1000) {
      engine.nextTurn(game, room.players.length); engine.appendLog(game, "Turn timer expired. The turn passed."); game.version++;
      tx.update(ref, { gameState: game, updatedAt: FieldValue.serverTimestamp() });
      result = { advanced: true, timedOut: true }; return;
    }
    try { result = engine.resolveMove(game, room, uid, tokenIndex); }
    catch (error) { throw new HttpsError("failed-precondition", error.message); }
    const changes = { gameState: game, updatedAt: FieldValue.serverTimestamp() };
    if (result.won) {
      changes.status = "finished"; changes.finishedAtMs = Date.now();
      const winner = room.players.find(p => p.uid === uid);
      const profileUpdates = room.players.map(p => ({ ref: profileRef(p.uid), uid: p.uid, won: p.uid === uid }));
      // Game result is committed with the room; statistics are incremented in idempotent completion records below.
      const finishRef = db.collection("matchResults").doc(code);
      const finishSnap = await tx.get(finishRef);
      if (!finishSnap.exists) {
        tx.create(finishRef, { roomCode: code, winnerUid: uid, playerUids: room.players.map(p => p.uid), completedAt: FieldValue.serverTimestamp() });
        for (const item of profileUpdates) tx.set(item.ref, {
          matches: FieldValue.increment(1), wins: item.won ? FieldValue.increment(1) : FieldValue.increment(0),
          losses: item.won ? FieldValue.increment(0) : FieldValue.increment(1)
        }, { merge: true });
      }
      changes.winnerUid = uid; changes.winnerUsername = winner?.username || "";
    }
    tx.update(ref, changes);
  });
  return result;
});

exports.advanceExpiredTurn = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), ref = roomRef(code);
  let advanced = false;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) return;
    const room = snap.data(); assertRoomMember(room, uid);
    if (room.status !== "playing" || !room.settings.turnTimer) return;
    const game = room.gameState;
    if (Date.now() - game.turnStartedAt <= room.settings.turnTimer * 1000) return;
    const timedOut = room.players[game.turnIndex];
    engine.nextTurn(game, room.players.length); engine.appendLog(game, `${timedOut.username}'s timer expired. The turn passed.`); game.version++;
    tx.update(ref, { gameState: game, updatedAt: FieldValue.serverTimestamp() }); advanced = true;
  });
  return { advanced };
});

exports.touchRoom = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), ref = roomRef(code);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) return;
    const room = snap.data();
    const index = room.players.findIndex(p => p.uid === uid); if (index < 0) return;
    room.players[index].connected = true; room.players[index].lastSeenAt = Date.now();
    const host = room.players.find(p => p.uid === room.hostUid);
    if (host && host.uid !== uid && Date.now() - (host.lastSeenAt || 0) > 90000) room.hostUid = uid;
    tx.update(ref, { players: room.players, hostUid: room.hostUid, updatedAt: FieldValue.serverTimestamp() });
  });
  return { success: true };
});

exports.leavePrivateRoom = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), ref = roomRef(code);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) return;
    const room = snap.data(); const index = room.players.findIndex(p => p.uid === uid); if (index < 0) return;
    if (room.status === "waiting") {
      room.players.splice(index, 1); room.playerUids = room.players.map(p => p.uid);
    } else {
      room.players[index].connected = false; room.players[index].leftAt = Date.now();
    }
    if (room.hostUid === uid) {
      const next = room.players.find(p => p.uid !== uid && p.connected) || room.players.find(p => p.uid !== uid);
      if (next) room.hostUid = next.uid;
    }
    if (room.status === "waiting" && room.players.length === 0) tx.delete(ref);
    else tx.update(ref, { players: room.players, playerUids: room.playerUids || room.players.map(p => p.uid), hostUid: room.hostUid || null, updatedAt: FieldValue.serverTimestamp() });
  });
  return { success: true };
});

exports.syncRoomCosmetics = onCall(async request => {
  const uid = requireUser(request), code = String(request.data?.code || ""), ref = roomRef(code), pRef = profileRef(uid);
  await db.runTransaction(async tx => {
    const [roomSnap, profileSnap] = await Promise.all([tx.get(ref), tx.get(pRef)]);
    if (!roomSnap.exists || !profileSnap.exists) throw new HttpsError("not-found", "Room or profile not found.");
    const room = roomSnap.data(); const idx = room.players.findIndex(p => p.uid === uid);
    if (idx < 0) throw new HttpsError("permission-denied", "You are not a room player.");
    const p = profileSnap.data();
    for (const field of ["avatarUrl", "diceSkinUrl", "celebrationUrl"]) room.players[idx][field] = p[field] || "";
    tx.update(ref, { players: room.players, updatedAt: FieldValue.serverTimestamp() });
  });
  return { success: true };
});

exports.redeemAdminCode = onCall({ secrets: [ADMIN_REFERRAL_CODE] }, async request => {
  const uid = requireUser(request);
  if (request.auth.token.firebase?.sign_in_provider !== "google.com" && request.auth.token.email_verified !== true) throw new HttpsError("failed-precondition", "Verify your email address before activating administrator access.");
  const supplied = String(request.data?.code || "").trim();
  await enforceRateLimit(request, uid, "admin-code", 5, 15 * 60 * 1000, "Too many admin-code attempts. Try again later.");
  if (!supplied || supplied !== ADMIN_REFERRAL_CODE.value()) throw new HttpsError("permission-denied", "The admin referral code is not valid.");
  const ref = db.collection("system").doc("initialAdmin");
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().redeemedBy && snap.data().redeemedBy !== uid) throw new HttpsError("failed-precondition", "The one-time admin invitation has already been redeemed.");
    if (!snap.exists || !snap.data().redeemedBy) tx.set(ref, { redeemedBy: uid, redeemedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
  const user = await authAdmin.getUser(uid);
  await authAdmin.setCustomUserClaims(uid, { ...(user.customClaims || {}), admin: true });
  await profileRef(uid).set({ role: "admin", adminActivatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true, role: "admin" };
});

exports.adminListRooms = onCall(async request => {
  requireAdmin(request);
  const snap = await db.collection("rooms").where("status", "in", ["waiting", "playing"]).limit(50).get();
  return { rooms: snap.docs.map(d => {
    const r = d.data(); return { code: d.id, status: r.status, mode: r.mode, playerCount: r.playerCount, hostUid: r.hostUid, players: r.players.map(p => ({ uid: p.uid, username: p.username, color: p.color, connected: p.connected })), createdAtMs: r.createdAtMs };
  }) };
});

exports.adminListAudit = onCall(async request => {
  requireAdmin(request);
  const snap = await db.collection("adminAudit").orderBy("createdAt", "desc").limit(30).get();
  return { entries: snap.docs.map(doc => { const d = doc.data(); return { id: doc.id, action: d.action, adminUid: d.adminUid, targetUid: d.targetUid, roomCode: d.roomCode, value: d.value, consumed: Boolean(d.consumed), createdAt: d.createdAt?.toMillis?.() || 0 }; }) };
});

exports.adminForceNextRoll = onCall(async request => {
  const adminUid = requireAdmin(request);
  const code = String(request.data?.code || ""); const targetUid = String(request.data?.targetUid || "");
  const value = Number(request.data?.value);
  if (!/^\d{6}$/.test(code) || !targetUid || !Number.isInteger(value) || value < 1 || value > 6) throw new HttpsError("invalid-argument", "Choose a room, player and dice value from 1 to 6.");
  const ref = roomRef(code), overrideRef = db.collection("pendingDiceOverrides").doc(targetUid), auditRef = db.collection("adminAudit").doc();
  await db.runTransaction(async tx => {
    const [roomSnap, pendingSnap] = await Promise.all([tx.get(ref), tx.get(overrideRef)]);
    if (!roomSnap.exists) throw new HttpsError("not-found", "Room not found.");
    const room = roomSnap.data();
    if (room.status !== "playing" || !room.players.some(p => p.uid === targetUid)) throw new HttpsError("failed-precondition", "Target player must be seated in an active match.");
    if (pendingSnap.exists && pendingSnap.data().expiresAtMs > Date.now()) throw new HttpsError("already-exists", "That player already has a pending one-use override.");
    tx.set(overrideRef, { roomCode: code, value, createdBy: adminUid, auditId: auditRef.id, createdAtMs: Date.now(), expiresAtMs: Date.now() + 24 * 60 * 60 * 1000 });
    tx.create(auditRef, { action: "force_next_roll", adminUid, targetUid, roomCode: code, value, createdAt: FieldValue.serverTimestamp(), consumed: false });
  });
  return { success: true, message: `The next roll for ${targetUid} in room ${code} is set to ${value}. It will be consumed once.` };
});

exports.expireOldRooms = onSchedule("every 60 minutes", async () => {
  const now = Date.now();
  const waiting = await db.collection("rooms").where("status", "==", "waiting").limit(250).get();
  const batch = db.batch(); waiting.docs.filter(doc => (doc.data().expiresAtMs || 0) <= now).forEach(doc => batch.delete(doc.ref));
  const finished = await db.collection("rooms").where("status", "==", "finished").limit(250).get();
  finished.docs.filter(doc => (doc.data().finishedAtMs || 0) <= now - 24 * 60 * 60 * 1000).forEach(doc => batch.delete(doc.ref));
  await batch.commit();
});

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let error = ""; child.stderr.on("data", chunk => { error += chunk.toString(); });
    child.on("error", reject); child.on("close", code => code === 0 ? resolve() : reject(new Error(error.slice(-1800) || `ffmpeg exited ${code}`)));
  });
}

exports.processCelebrationVideo = onObjectFinalized({ memory: "2GiB", timeoutSeconds: 180, maxInstances: 3 }, async event => {
  const object = event.data;
  const match = String(object.name || "").match(/^users\/([^/]+)\/uploads\/celebration\/(.+)$/);
  if (!match || !String(object.contentType || "").startsWith("video/")) return;
  const uid = match[1], bucket = storage.bucket(object.bucket), source = bucket.file(object.name);
  const profile = profileRef(uid);
  const tmp = path.join(tmpdir(), `${randomUUID()}`);
  const input = `${tmp}-input`, output = `${tmp}-clip.mp4`;
  try {
    await profile.set({ celebrationProcessing: true, celebrationError: "" }, { merge: true });
    const start = Math.max(0, Math.min(600, Number(object.metadata?.clipStartSeconds || 0)));
    await source.download({ destination: input });
    await runFfmpeg(["-y", "-stream_loop", "-1", "-ss", String(start), "-i", input, "-t", "5", "-vf", "scale='min(640,iw)':-2:force_original_aspect_ratio=decrease", "-c:v", "libx264", "-preset", "veryfast", "-crf", "29", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", "-pix_fmt", "yuv420p", output]);
    const token = randomUUID();
    const destinationPath = `users/${uid}/cosmetics/celebration.mp4`;
    const destination = bucket.file(destinationPath);
    await destination.save(await fs.readFile(output), { resumable: false, metadata: { contentType: "video/mp4", cacheControl: "public,max-age=31536000,immutable", metadata: { firebaseStorageDownloadTokens: token } } });
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(destinationPath)}?alt=media&token=${token}`;
    await profile.set({ celebrationUrl: url, celebrationProcessing: false, celebrationError: "", celebrationUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await source.delete({ ignoreNotFound: true });
  } catch (error) {
    await profile.set({ celebrationProcessing: false, celebrationError: cleanText(error.message, 240) }, { merge: true });
    throw error;
  } finally {
    await Promise.all([fs.rm(input, { force: true }), fs.rm(output, { force: true })]);
  }
});
