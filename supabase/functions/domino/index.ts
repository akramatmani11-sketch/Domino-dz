import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { clone, createGame, nextRound, playTile, passTurn } from "../_shared/online-engine.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
type RoomSeat = { name: string; tokenHash: string; lastSeenAt: number };
type RoomState = { hostTokenHash: string; seats: Array<RoomSeat | null>; game: any };
type RoomRecord = { id: string; state: RoomState; version: number; expires_at: string };

const json = (body: unknown, status: number = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomHex(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function makeCode() {
  const data = new Uint8Array(6);
  crypto.getRandomValues(data);
  return [...data].map((v) => CODE_CHARS[v % CODE_CHARS.length]).join("");
}
async function hashToken(token: string): Promise<string> {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function cleanName(value: unknown): string {
  const name = String(value ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 18);
  return name || "لاعب";
}
function getSeat(state: RoomState, tokenHash: string): number {
  return state.seats.findIndex((seat) => seat?.tokenHash === tokenHash);
}
function makeView(room: RoomRecord, state: RoomState, playerSeat: number, tokenHash: string): Record<string, unknown> {
  const rotated = [0, 1, 2, 3].map((offset) => {
    const actual = (playerSeat + offset) % 4;
    const seat = state.seats[actual];
    return seat ? {
      name: seat.name,
      connected: Number(seat.lastSeenAt || 0) > Date.now() - 30000,
      isYou: actual === playerSeat,
    } : null;
  });
  let game = null;
  if (state.game) {
    const actualGame = state.game;
    const ownTeam = playerSeat % 2;
    const result = actualGame.result ? {
      ...actualGame.result,
      winnerTeam: actualGame.result.winnerTeam === null
        ? null
        : (actualGame.result.winnerTeam === ownTeam ? 0 : 1),
    } : null;
    game = {
      hand: clone(actualGame.hands[playerSeat]),
      handCounts: [0, 1, 2, 3].map((offset) => actualGame.hands[(playerSeat + offset) % 4].length),
      chain: clone(actualGame.chain),
      ends: clone(actualGame.ends),
      scores: [actualGame.scores[ownTeam], actualGame.scores[1 - ownTeam]],
      turn: (actualGame.turn - playerSeat + 4) % 4,
      passes: actualGame.passes,
      openingTile: clone(actualGame.openingTile),
      roundOver: actualGame.roundOver,
      winnerTeam: actualGame.winnerTeam === null ? null
        : (actualGame.winnerTeam === ownTeam ? 0 : 1),
      partyOver: actualGame.partyOver,
      result,
      roundNumber: actualGame.roundNumber,
    };
  }
  return {
    roomId: room.id,
    seat: playerSeat,
    isHost: state.hostTokenHash === tokenHash,
    players: rotated,
    full: state.seats.every(Boolean),
    ready: state.seats.every((seat) => !!seat && Number(seat.lastSeenAt || 0) > Date.now() - 30000),
    game,
    expiresAt: room.expires_at,
  };
}
async function readRoom(roomId: string): Promise<RoomRecord> {
  const { data, error } = await supabase
    .from("domino_rooms").select("id,state,version,expires_at")
    .eq("id", roomId).maybeSingle();
  if (error) throw new Error("تعذّر الاتصال بقاعدة الغرف: " + error.message);
  if (!data || new Date(data.expires_at).getTime() <= Date.now()) {
    if (data) await supabase.from("domino_rooms").delete().eq("id", roomId);
    throw new Error("الغرفة غير موجودة أو انتهت صلاحيتها.");
  }
  return data as unknown as RoomRecord;
}
async function mutateRoom(roomId: string, tokenHash: string, mutator: (state: RoomState, seat: number) => unknown | Promise<unknown>): Promise<{ room: RoomRecord; state: RoomState; seat: number; result: unknown }> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const room = await readRoom(roomId);
    const seat = getSeat(room.state, tokenHash);
    if (seat < 0) throw new Error("رمز اللاعب غير صالح لهذه الغرفة.");
    const state = clone(room.state) as RoomState;
    const currentHostSeat = getSeat(state, state.hostTokenHash);
    if (currentHostSeat >= 0 && currentHostSeat !== seat &&
        Number(state.seats[currentHostSeat]?.lastSeenAt || 0) < Date.now() - 30000) {
      state.hostTokenHash = tokenHash;
    }
    const result = await mutator(state, seat);
    const { data, error } = await supabase
      .from("domino_rooms")
      .update({ state, version: room.version + 1, updated_at: new Date().toISOString() })
      .eq("id", roomId).eq("version", room.version)
      .select("version").maybeSingle();
    if (error) throw new Error("تعذّر حفظ الحركة: " + error.message);
    if (data) return { room: { ...room, state, version: data.version }, state, seat, result };
  }
  throw new Error("الغرفة تستقبل حركات كثيرة الآن. أعد المحاولة.");
}
async function createRoom(name: unknown): Promise<Record<string, unknown>> {
  const token = randomHex();
  const tokenHash = await hashToken(token);
  for (let attempt = 0; attempt < 8; attempt++) {
    const id = makeCode();
    const now = Date.now();
    await supabase.from("domino_rooms").delete().lt("expires_at", new Date(now).toISOString());
    const state = {
      hostTokenHash: tokenHash,
      seats: [{ name: cleanName(name), tokenHash, lastSeenAt: now }, null, null, null],
      game: null,
    };
    const { data, error } = await supabase.from("domino_rooms")
      .insert({ id, state, version: 1, expires_at: new Date(now + 12 * 60 * 60 * 1000).toISOString() })
      .select("id,state,version,expires_at").maybeSingle();
    if (!error && data) return { token, view: makeView(data, state, 0, tokenHash) };
    if (error && error.code !== "23505") throw new Error("تعذّر إنشاء الغرفة: " + error.message);
  }
  throw new Error("لم نتمكن من إنشاء كود غرفة فريد. أعد المحاولة.");
}
async function joinRoom(roomId: string, name: unknown): Promise<Record<string, unknown>> {
  const token = randomHex();
  const tokenHash = await hashToken(token);
  const changed = await (async () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const room = await readRoom(roomId);
      const state = clone(room.state) as RoomState;
      if (state.game) throw new Error("بدأت المباراة بالفعل. اطلب من صاحب الغرفة إنشاء غرفة جديدة.");
      const seat = state.seats.findIndex((value) => value === null);
      if (seat < 0) throw new Error("الغرفة ممتلئة. عدد اللاعبين أربعة فقط.");
      state.seats[seat] = { name: cleanName(name), tokenHash, lastSeenAt: Date.now() };
      if (!state.hostTokenHash) state.hostTokenHash = tokenHash;
      const { data, error } = await supabase.from("domino_rooms")
        .update({ state, version: room.version + 1, updated_at: new Date().toISOString() })
        .eq("id", roomId).eq("version", room.version)
        .select("version").maybeSingle();
      if (error) throw new Error("تعذّر الانضمام: " + error.message);
      if (data) return { room: { ...room, state, version: data.version }, state, seat };
    }
    throw new Error("اللاعبون ينضمون الآن بسرعة. أعد المحاولة.");
  })();
  return { token, view: makeView(changed.room, changed.state, changed.seat, tokenHash) };
}
function requireHost(state: RoomState, tokenHash: string): void {
  if (state.hostTokenHash !== tokenHash) throw new Error("هذا الإجراء متاح لصاحب الغرفة فقط.");
}
async function handleAction(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const action = String(body.action || "");
  const roomId = String(body.roomId || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (action === "create") return createRoom(body.name);
  if (action === "join") {
    if (!/^[A-Z0-9]{6}$/.test(roomId)) throw new Error("أدخل كود غرفة صحيحًا من 6 أحرف.");
    return joinRoom(roomId, body.name);
  }
  const token = String(body.token || "");
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("جلسة اللاعب غير صالحة. ادخل الغرفة من جديد.");
  if (!/^[A-Z0-9]{6}$/.test(roomId)) throw new Error("كود الغرفة غير صحيح.");
  const tokenHash = await hashToken(token);
  if (action === "get") {
    const room = await readRoom(roomId);
    const seat = getSeat(room.state, tokenHash);
    if (seat < 0) throw new Error("لم تعد عضوًا في هذه الغرفة.");
    return { view: makeView(room, room.state, seat, tokenHash) };
  }
  const updated = await mutateRoom(roomId, tokenHash, async (state: RoomState, seat: number) => {
    const now = Date.now();
    const actor = state.seats[seat];
    if (!actor) throw new Error("مكان اللاعب غير موجود في الغرفة.");
    if (action === "heartbeat") {
      actor.lastSeenAt = now;
      return;
    }
    if (action === "start") {
      requireHost(state, tokenHash);
      if (state.game) return;
      if (!state.seats.every((player) => !!player && Number(player.lastSeenAt || 0) > Date.now() - 30000)) throw new Error("لا تبدأ المباراة حتى يكون اللاعبون الأربعة متصلين.");
      state.game = createGame();
      return;
    }
    if (action === "play") {
      if (!state.game) throw new Error("لم تبدأ المباراة بعد.");
      state.game = playTile(state.game, seat, Number(body.index), String(body.side || ""));
      return;
    }
    if (action === "pass") {
      if (!state.game) throw new Error("لم تبدأ المباراة بعد.");
      state.game = passTurn(state.game, seat);
      return;
    }
    if (action === "nextRound") {
      requireHost(state, tokenHash);
      if (!state.game) throw new Error("لم تبدأ المباراة بعد.");
      state.game = nextRound(state.game);
      return;
    }
    if (action === "leave") {
      if (!state.game) {
        state.seats[seat] = null;
        if (state.hostTokenHash === tokenHash) {
          const next = state.seats.find((value) => value);
          state.hostTokenHash = next?.tokenHash ?? "";
        }
      } else {
        actor.lastSeenAt = 0;
      }
      return;
    }
    throw new Error("طلب غير معروف.");
  });
  if (action === "leave") return { left: true };
  return { view: makeView(updated.room, updated.state, updated.seat, tokenHash) };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ error: "استخدم POST فقط." }, 405);
  try {
    const body = await request.json() as Record<string, unknown>;
    const result = await handleAction(body);
    return json({ ok: true, ...result });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "حدث خطأ غير معروف." });
  }
});
