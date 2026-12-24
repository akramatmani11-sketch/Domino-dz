import test from "node:test";
import assert from "node:assert/strict";
import { makeDeck, createGame, playTile, passTurn, nextRound, legalMoves } from "./supabase/functions/_shared/online-engine.mjs";

test("double-six deck is complete and unique", () => {
  const deck = makeDeck();
  assert.equal(deck.length, 28);
  assert.equal(new Set(deck.map(tile => tile.join("|"))).size, 28);
});
test("new game deals seven tiles to each player and chooses highest double", () => {
  const game = createGame([0, 0], 1, () => 0.37);
  assert.deepEqual(game.hands.map(hand => hand.length), [7, 7, 7, 7]);
  assert.equal(game.hands.flat().length, 28);
  assert.deepEqual(game.openingTile, [6, 6]);
  assert.ok(game.hands[game.turn].some(tile => tile[0] === 6 && tile[1] === 6));
});
test("opening move ends a hand and awards the opposing team's remaining pips", () => {
  const game = { hands: [[[6,6]], [[6,5]], [[2,2]], [[3,3]]], chain: [], ends: [null,null], scores: [0,0], turn: 0, passes: 0, openingTile: [6,6], roundOver: false, winnerTeam: null, partyOver: false, result: null, roundNumber: 1 };
  const next = playTile(game, 0, 0, "right");
  assert.deepEqual(next.chain, [[6,6]]);
  assert.equal(next.roundOver, true);
  assert.equal(next.winnerTeam, 0);
  assert.equal(next.scores[0], 17);
  assert.deepEqual(game.chain, [], "engine must not mutate the saved state");
});
test("engine rejects moves from the wrong seat", () => {
  const game = createGame();
  assert.throws(() => playTile(game, (game.turn + 1) % 4, 0, "right"), /ليس دورك/);
});
test("engine refuses pass when the player has a legal move", () => {
  const game = { hands: [[[6,2]], [[0,0]], [[1,1]], [[3,3]]], chain: [[6,6]], ends: [6,6], scores: [0,0], turn: 0, passes: 0, openingTile: [6,6], roundOver: false, winnerTeam: null, partyOver: false, result: null, roundNumber: 1 };
  assert.ok(legalMoves(game.hands[0], game).length > 0);
  assert.throws(() => passTurn(game, 0), /لا يمكنك تمرير/);
});
test("four legal passes close a blocked round and score the opposing team", () => {
  let game = { hands: [[[0,0]], [[1,1]], [[2,2]], [[3,3]]], chain: [[6,6]], ends: [6,6], scores: [0,0], turn: 0, passes: 0, openingTile: [6,6], roundOver: false, winnerTeam: null, partyOver: false, result: null, roundNumber: 1 };
  for (let seat = 0; seat < 4; seat++) game = passTurn(game, seat);
  assert.equal(game.roundOver, true);
  assert.equal(game.winnerTeam, 0);
  assert.equal(game.scores[0], 8);
  assert.equal(game.result.type, "blocked");
});
test("next round carries scores forward, then resets after 100 points", () => {
  const game = { hands: [[],[],[],[]], chain: [[6,6]], ends: [6,6], scores: [42,0], turn: 0, passes: 0, openingTile: [6,6], roundOver: true, winnerTeam: 0, partyOver: false, result: { type: "out" }, roundNumber: 3 };
  assert.deepEqual(nextRound(game).scores, [42,0]);
  assert.equal(nextRound(game).roundNumber, 4);
  assert.deepEqual(nextRound({ ...game, scores: [100,0], partyOver: true }).scores, [0,0]);
});
