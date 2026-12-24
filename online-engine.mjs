export function clone(value) { return JSON.parse(JSON.stringify(value)); }
export function pipTotal(tile) { return tile[0] + tile[1]; }
export function teamOf(seat) { return seat % 2; }
export function makeDeck() {
  const deck = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) deck.push([a, b]);
  return deck;
}
export function shuffle(deck, random = Math.random) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
export function sortHand(hand) {
  hand.sort((a, b) => {
    const da = a[0] === a[1] ? 1 : 0, db = b[0] === b[1] ? 1 : 0;
    return db - da || pipTotal(b) - pipTotal(a) || b[1] - a[1];
  });
  return hand;
}
export function createGame(scores = [0, 0], roundNumber = 1, random = Math.random) {
  const hands = [[], [], [], []];
  const deck = shuffle(makeDeck(), random);
  for (let i = 0; i < deck.length; i++) hands[i % 4].push(deck[i]);
  hands.forEach(sortHand);
  let starter = 0, bestDouble = -1, openingTile = null;
  for (let p = 0; p < 4; p++) for (const tile of hands[p]) {
    if (tile[0] === tile[1] && tile[0] > bestDouble) {
      bestDouble = tile[0]; starter = p; openingTile = tile.slice();
    }
  }
  if (!openingTile) {
    let best = -1;
    for (let p = 0; p < 4; p++) for (const tile of hands[p]) {
      const value = pipTotal(tile);
      if (value > best) { best = value; starter = p; openingTile = tile.slice(); }
    }
  }
  return {
    hands, chain: [], ends: [null, null], scores: scores.slice(), turn: starter,
    passes: 0, openingTile, roundOver: false, winnerTeam: null, partyOver: false,
    result: null, roundNumber
  };
}
export function legalSides(tile, game) {
  if (!Array.isArray(tile) || tile.length !== 2) return [];
  if (game.chain.length === 0) {
    return game.openingTile && tile[0] === game.openingTile[0] && tile[1] === game.openingTile[1] ? ["right"] : [];
  }
  const sides = [];
  if (tile[0] === game.ends[0] || tile[1] === game.ends[0]) sides.push("left");
  if (tile[0] === game.ends[1] || tile[1] === game.ends[1]) sides.push("right");
  return sides;
}
function orientTile(tile, side, ends) {
  if (side === "right") return tile[0] === ends[1] ? tile.slice() : [tile[1], tile[0]];
  return tile[1] === ends[0] ? tile.slice() : [tile[1], tile[0]];
}
export function legalMoves(hand, game) {
  const moves = [];
  hand.forEach((tile, index) => legalSides(tile, game).forEach(side => moves.push({ index, side })));
  return moves;
}
function pointsInTeam(game, team) {
  return game.hands.reduce((sum, hand, seat) =>
    sum + (teamOf(seat) === team ? hand.reduce((v, tile) => v + pipTotal(tile), 0) : 0), 0);
}
function finishRound(game, winnerTeam, type, winningSeat = null) {
  const losingTeam = 1 - winnerTeam;
  const points = pointsInTeam(game, losingTeam);
  game.scores[winnerTeam] += points;
  game.roundOver = true;
  game.winnerTeam = winnerTeam;
  game.partyOver = game.scores[winnerTeam] >= 100;
  game.result = { type, winnerTeam, winningSeat, points, partyOver: game.partyOver };
}
function finishBlocked(game) {
  const team0 = pointsInTeam(game, 0), team1 = pointsInTeam(game, 1);
  if (team0 === team1) {
    game.roundOver = true; game.winnerTeam = null; game.partyOver = false;
    game.result = { type: "draw", winnerTeam: null, points: 0, partyOver: false };
    return;
  }
  finishRound(game, team0 < team1 ? 0 : 1, "blocked");
}
export function playTile(gameInput, seat, index, side) {
  const game = clone(gameInput);
  if (game.roundOver) throw new Error("انتهت الجولة بالفعل.");
  if (seat !== game.turn) throw new Error("ليس دورك الآن.");
  if (!Number.isInteger(index) || index < 0 || index >= game.hands[seat].length)
    throw new Error("الحجر المختار غير موجود.");
  const tile = game.hands[seat][index].slice();
  if (!legalSides(tile, game).includes(side)) throw new Error("هذا الحجر لا يركب في هذا الطرف.");
  const placed = game.chain.length === 0 ? tile.slice() : orientTile(tile, side, game.ends);
  if (game.chain.length === 0) { game.chain.push(placed); game.ends = [placed[0], placed[1]]; }
  else if (side === "left") { game.chain.unshift(placed); game.ends[0] = placed[0]; }
  else { game.chain.push(placed); game.ends[1] = placed[1]; }
  game.hands[seat].splice(index, 1);
  game.passes = 0;
  if (game.hands[seat].length === 0) finishRound(game, teamOf(seat), "out", seat);
  else game.turn = (seat + 1) % 4;
  return game;
}
export function passTurn(gameInput, seat) {
  const game = clone(gameInput);
  if (game.roundOver) throw new Error("انتهت الجولة بالفعل.");
  if (seat !== game.turn) throw new Error("ليس دورك الآن.");
  if (legalMoves(game.hands[seat], game).length)
    throw new Error("عندك حجر صالح للعب، لا يمكنك تمرير الدور.");
  game.passes += 1; game.turn = (seat + 1) % 4;
  if (game.passes >= 4) finishBlocked(game);
  return game;
}
export function nextRound(gameInput) {
  if (!gameInput.roundOver) throw new Error("لا يمكن بدء جولة جديدة قبل انتهاء الحالية.");
  const scores = gameInput.partyOver ? [0, 0] : gameInput.scores.slice();
  return createGame(scores, gameInput.roundNumber + 1);
}
