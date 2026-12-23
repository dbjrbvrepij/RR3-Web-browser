const COLORS = ["red", "green", "yellow", "blue"];
const START = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const DEFAULT_SETTINGS = {
  sixToStart: true,
  extraTurnOnSix: true,
  threeSixRule: "forfeit",
  turnTimer: 0,
  capture: true,
  bonusCapture: true,
  bonusHome: true,
  exactFinish: true,
  safeSquares: true,
  blockades: true
};

function cleanSettings(input = {}, mode = "classic") {
  const source = { ...DEFAULT_SETTINGS, ...(input || {}) };
  const settings = {
    sixToStart: Boolean(source.sixToStart),
    extraTurnOnSix: Boolean(source.extraTurnOnSix),
    threeSixRule: source.threeSixRule === "none" ? "none" : "forfeit",
    turnTimer: [0, 15, 30, 45, 60].includes(Number(source.turnTimer)) ? Number(source.turnTimer) : 0,
    capture: Boolean(source.capture),
    bonusCapture: Boolean(source.bonusCapture),
    bonusHome: Boolean(source.bonusHome),
    exactFinish: Boolean(source.exactFinish),
    safeSquares: Boolean(source.safeSquares),
    blockades: Boolean(source.blockades)
  };
  if (mode === "quick") settings.turnTimer = 15;
  return settings;
}

function colorsForCount(count) {
  if (count === 2) return ["red", "yellow"];
  if (count === 3) return ["red", "green", "yellow"];
  return COLORS.slice();
}

function createGameState(players, settings) {
  return {
    tokens: Object.fromEntries(COLORS.map(color => [color, [-1, -1, -1, -1]])),
    turnIndex: 0,
    pendingRoll: null,
    sixStreak: 0,
    finishedColor: null,
    turnStartedAt: Date.now(),
    version: 0,
    lastRollEvent: null,
    log: [{ message: `${players[0].username} has the first turn.`, at: Date.now() }]
  };
}

function globalPosition(color, progress) {
  return (START[color] + progress) % 52;
}
function isSafeSquare(settings, color, progress) {
  return settings.safeSquares && SAFE.has(globalPosition(color, progress));
}
function hasOpponentBlockade(game, color, global) {
  return COLORS.some(other => other !== color && (game.tokens[other] || []).filter(p => p >= 0 && p < 52 && globalPosition(other, p) === global).length >= 2);
}
function legalMove(game, color, tokenIndex, roll, settings) {
  if (!COLORS.includes(color) || !Number.isInteger(tokenIndex) || tokenIndex < 0 || tokenIndex > 3) return false;
  const progress = game.tokens[color][tokenIndex];
  if (progress === 57) return false;
  if (progress === -1) return !settings.sixToStart || roll === 6;
  let target = progress + roll;
  if (target > 57 && settings.exactFinish) return false;
  if (target > 57) target = 57;
  if (settings.blockades && progress < 52) {
    for (let step = progress + 1; step <= Math.min(target, 51); step++) {
      if (hasOpponentBlockade(game, color, globalPosition(color, step))) return false;
    }
  }
  if (settings.blockades && target >= 0 && target < 52 && hasOpponentBlockade(game, color, globalPosition(color, target))) return false;
  return true;
}
function nextTurn(game, playerCount) {
  game.pendingRoll = null;
  game.sixStreak = 0;
  game.turnIndex = (game.turnIndex + 1) % playerCount;
  game.turnStartedAt = Date.now();
}
function appendLog(game, message) {
  game.log = [{ message, at: Date.now() }, ...(game.log || [])].slice(0, 40);
}
function resolveRoll(game, room, rollingUid, roll, adminOverride = false) {
  const settings = room.settings;
  const current = room.players[game.turnIndex];
  if (!current || current.uid !== rollingUid) throw new Error("It is not your turn.");
  if (game.pendingRoll !== null) throw new Error("Move the token from your previous roll first.");
  if (settings.turnTimer && Date.now() - game.turnStartedAt > settings.turnTimer * 1000) {
    nextTurn(game, room.players.length);
    appendLog(game, "Turn timer expired. The turn passed.");
    game.version++;
    return { advanced: true, noMoves: false };
  }
  game.sixStreak = roll === 6 ? (game.sixStreak || 0) + 1 : 0;
  game.lastRollEvent = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, uid: rollingUid, color: current.color, value: roll, at: Date.now(), adminOverride };
  if (roll === 6 && settings.threeSixRule === "forfeit" && game.sixStreak >= 3) {
    game.sixStreak = 0;
    nextTurn(game, room.players.length);
    appendLog(game, `${current.username} rolled three consecutive sixes. Turn forfeited.`);
    game.version++;
    return { advanced: true, noMoves: false, forfeited: true };
  }
  const moves = (game.tokens[current.color] || []).map((_, i) => legalMove(game, current.color, i, roll, settings) ? i : -1).filter(i => i >= 0);
  if (!moves.length) {
    const retain = roll === 6 && settings.extraTurnOnSix;
    if (!retain) nextTurn(game, room.players.length);
    else game.turnStartedAt = Date.now();
    appendLog(game, `${current.username} rolled ${roll}; no legal token move.`);
    game.version++;
    return { advanced: !retain, noMoves: true, extraTurn: retain };
  }
  game.pendingRoll = roll;
  appendLog(game, `${current.username} rolled ${roll}${adminOverride ? " (admin override)" : ""}.`);
  game.version++;
  return { advanced: false, noMoves: false, legalTokenIndexes: moves };
}
function resolveMove(game, room, uid, tokenIndex) {
  const settings = room.settings;
  const player = room.players[game.turnIndex];
  if (!player || player.uid !== uid) throw new Error("It is not your turn.");
  if (game.pendingRoll === null) throw new Error("Roll the dice first.");
  const roll = game.pendingRoll;
  if (!legalMove(game, player.color, tokenIndex, roll, settings)) throw new Error("That token cannot make this move.");
  const previous = game.tokens[player.color][tokenIndex];
  let target = previous === -1 ? (settings.sixToStart ? 0 : Math.max(0, roll - 1)) : previous + roll;
  if (target > 57) target = 57;
  game.tokens[player.color][tokenIndex] = target;
  let captured = 0;
  if (settings.capture && target >= 0 && target < 52 && !isSafeSquare(settings, player.color, target)) {
    const global = globalPosition(player.color, target);
    for (const rival of room.players) {
      if (rival.color === player.color) continue;
      (game.tokens[rival.color] || []).forEach((p, i) => {
        if (p >= 0 && p < 52 && globalPosition(rival.color, p) === global && !isSafeSquare(settings, rival.color, p)) {
          game.tokens[rival.color][i] = -1;
          captured++;
        }
      });
    }
  }
  const enteredHome = target === 57;
  const won = game.tokens[player.color].every(p => p === 57);
  game.pendingRoll = null;
  if (won) game.finishedColor = player.color;
  const extra = (roll === 6 && settings.extraTurnOnSix) || (captured > 0 && settings.bonusCapture) || (enteredHome && settings.bonusHome);
  appendLog(game, `${player.username} moved token ${tokenIndex + 1}${captured ? ` and captured ${captured}` : ""}${enteredHome ? " home" : ""}.`);
  if (!won && !extra) nextTurn(game, room.players.length);
  else if (extra && !won) { game.turnStartedAt = Date.now(); }
  game.version++;
  return { captured, enteredHome, won, extraTurn: extra && !won, color: player.color };
}

module.exports = {
  COLORS, DEFAULT_SETTINGS, colorsForCount, cleanSettings, createGameState,
  globalPosition, isSafeSquare, legalMove, resolveRoll, resolveMove, nextTurn, appendLog
};
