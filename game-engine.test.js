const test = require("node:test");
const assert = require("node:assert/strict");
const game = require("../functions/game-engine");

function room(settings = {}) {
  const players = ["red", "yellow"].map((color, i) => ({ uid: `u${i}`, username: color, color }));
  return { players, settings: game.cleanSettings(settings, "classic"), gameState: null };
}

test("supports 2, 3 and 4 seats", () => {
  assert.deepEqual(game.colorsForCount(2), ["red", "yellow"]);
  assert.deepEqual(game.colorsForCount(3), ["red", "green", "yellow"]);
  assert.equal(game.colorsForCount(4).length, 4);
});

test("requires six to leave base by default", () => {
  const r = room(); const state = game.createGameState(r.players, r.settings);
  assert.equal(game.legalMove(state, "red", 0, 5, r.settings), false);
  assert.equal(game.legalMove(state, "red", 0, 6, r.settings), true);
});

test("exact finish rejects overshoot and allows exact home", () => {
  const r = room(); const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 55;
  assert.equal(game.legalMove(state, "red", 0, 3, r.settings), false);
  assert.equal(game.legalMove(state, "red", 0, 2, r.settings), true);
});

test("server roll persists a pending result", () => {
  const r = room(); const state = game.createGameState(r.players, r.settings);
  const result = game.resolveRoll(state, r, "u0", 6, false);
  assert.equal(state.pendingRoll, 6);
  assert.equal(result.advanced, false);
  assert.ok(result.legalTokenIndexes.includes(0));
});

test("moving all four tokens to home declares the winner", () => {
  const r = room({ sixToStart: false, exactFinish: true });
  const state = game.createGameState(r.players, r.settings);
  state.tokens.red = [57, 57, 57, 56]; state.pendingRoll = 1;
  const result = game.resolveMove(state, r, "u0", 3);
  assert.equal(result.won, true);
  assert.equal(state.finishedColor, "red");
});

test("three consecutive sixes forfeit when enabled", () => {
  const r = room({ threeSixRule: "forfeit" }); const state = game.createGameState(r.players, r.settings);
  state.sixStreak = 2;
  const result = game.resolveRoll(state, r, "u0", 6, false);
  assert.equal(result.forfeited, true);
  assert.equal(state.turnIndex, 1);
  assert.equal(state.pendingRoll, null);
});

test("capture sends a vulnerable rival token back to base", () => {
  const r = room({ capture: true, safeSquares: true });
  const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 4;       // Red moves to global square 5.
  state.tokens.yellow[0] = 31;   // Yellow's global square is also 5.
  state.pendingRoll = 1;
  const result = game.resolveMove(state, r, "u0", 0);
  assert.equal(result.captured, 1);
  assert.equal(state.tokens.yellow[0], -1);
});

test("safe squares protect tokens from capture", () => {
  const r = room({ capture: true, safeSquares: true });
  const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 7;       // Red lands on safe global square 8.
  state.tokens.yellow[0] = 34;   // Same global square 8 for yellow.
  state.pendingRoll = 1;
  const result = game.resolveMove(state, r, "u0", 0);
  assert.equal(result.captured, 0);
  assert.equal(state.tokens.yellow[0], 34);
});

test("blockade prevents a rival from crossing the blocked square", () => {
  const r = room({ blockades: true });
  const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 4;
  state.tokens.yellow[0] = 31;
  state.tokens.yellow[1] = 31;
  assert.equal(game.legalMove(state, "red", 0, 2, r.settings), false);
});

test("a six bonus keeps the same player after a valid move", () => {
  const r = room({ extraTurnOnSix: true });
  const state = game.createGameState(r.players, r.settings);
  state.pendingRoll = 6;
  state.sixStreak = 1;
  const result = game.resolveMove(state, r, "u0", 0);
  assert.equal(result.extraTurn, true);
  assert.equal(state.turnIndex, 0);
  assert.equal(state.sixStreak, 1);
});

test("quick mode enforces a 15-second server turn timer", () => {
  const settings = game.cleanSettings({ turnTimer: 0 }, "quick");
  assert.equal(settings.turnTimer, 15);
});

test("custom settings are normalized and Quick mode fixes the timer at 15 seconds", () => {
  const custom = game.cleanSettings({ turnTimer: 45, capture: false, threeSixRule: "none" }, "custom");
  assert.equal(custom.turnTimer, 45);
  assert.equal(custom.capture, false);
  assert.equal(custom.threeSixRule, "none");
  assert.equal(game.cleanSettings({ turnTimer: 60 }, "quick").turnTimer, 15);
  assert.equal(game.cleanSettings({ turnTimer: 20 }, "classic").turnTimer, 0);
});

test("capture can be disabled by custom rules", () => {
  const r = room({ capture: false, safeSquares: false }); const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 4;
  state.tokens.yellow[0] = 31;
  state.pendingRoll = 1;
  const result = game.resolveMove(state, r, "u0", 0);
  assert.equal(result.captured, 0);
  assert.equal(state.tokens.yellow[0], 31);
});

test("capture bonus preserves the player's turn when enabled", () => {
  const r = room({ capture: true, safeSquares: false, bonusCapture: true, extraTurnOnSix: false });
  const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 4;
  state.tokens.yellow[0] = 31;
  state.pendingRoll = 1;
  const result = game.resolveMove(state, r, "u0", 0);
  assert.equal(result.captured, 1);
  assert.equal(result.extraTurn, true);
  assert.equal(state.turnIndex, 0);
});

test("home-entry bonus preserves the player's turn when enabled", () => {
  const r = room({ sixToStart: false, bonusHome: true, extraTurnOnSix: false });
  const state = game.createGameState(r.players, r.settings);
  state.tokens.red[0] = 56;
  state.pendingRoll = 1;
  const result = game.resolveMove(state, r, "u0", 0);
  assert.equal(result.enteredHome, true);
  assert.equal(result.extraTurn, true);
  assert.equal(state.turnIndex, 0);
});
