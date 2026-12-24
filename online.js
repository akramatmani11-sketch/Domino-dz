import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = (id) => document.getElementById(id);
const cfg = window.DOMINO_SUPABASE_CONFIG || {};
const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.url || "") &&
  typeof cfg.anonKey === "string" && cfg.anonKey.length > 40 && !cfg.anonKey.includes("YOUR_");
const supabase = configured ? createClient(cfg.url, cfg.anonKey, {
  auth: { persistSession: false, autoRefreshToken: true },
  global: { headers: { "x-application-name": "Domino-DZ" } }
}) : null;

const SESSION_KEY = "domino-dz-online-session-v1";
let session = null;
let pollTimer = null;
let heartbeatTimer = null;
let busy = false;
let lastResultKey = "";
let lastView = null;
let keepLobbyOpen = false;

function setStatus(message, isError = false) {
  const el = $("onlineRoomStatus");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("error", !!isError);
}
function setBusy(value) {
  busy = value;
  ["createRoomBtn", "joinRoomBtn", "startOnlineBtn"].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !!value;
  });
}
function cleanCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}
function getName() {
  return String($("onlineName").value || "").trim().replace(/[<>]/g, "").slice(0, 18) || "لاعب";
}
function saveSession() {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (_) {}
}
function readSession() {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (value && /^[A-Z0-9]{6}$/.test(value.roomId) && /^[a-f0-9]{64}$/.test(value.token)) return value;
  } catch (_) {}
  return null;
}
function stopTimers() {
  if (pollTimer) clearInterval(pollTimer);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  pollTimer = heartbeatTimer = null;
}
function openModal() {
  $("welcome").style.display = "none";
  $("onlineModal").style.display = "flex";
  const params = new URLSearchParams(location.search);
  const inviteCode = cleanCode(params.get("room"));
  if (inviteCode && !$("onlineCode").value) $("onlineCode").value = inviteCode;
  if (!configured) {
    setStatus("الأونلاين يحتاج إعداد مشروع Supabase مرة واحدة. ملفات الإعداد والخادم موجودة في المشروع، لكن لم يتم ربط مفاتيح مشروعك بعد.", true);
    $("createRoomBtn").disabled = true;
    $("joinRoomBtn").disabled = true;
    return;
  }
  $("createRoomBtn").disabled = false;
  $("joinRoomBtn").disabled = false;
  if (!session) session = readSession();
  if (session) {
    keepLobbyOpen = true;
    $("onlineCode").value = session.roomId;
    setStatus("نحاول استرجاع اتصال الغرفة السابقة...");
    syncRoom();
  } else {
    setStatus(inviteCode ? "أدخل اسمك ثم اضغط «دخول بالكود»." : "أنشئ غرفة وشارك الكود مع ثلاثة أصدقاء.");
  }
}
async function invoke(action, extra = {}) {
  if (!supabase) throw new Error("خدمة الأونلاين غير مهيأة بعد.");
  const body = { action, ...extra };
  if (session && action !== "create" && action !== "join") {
    body.roomId = session.roomId;
    body.token = session.token;
  }
  const { data, error } = await supabase.functions.invoke("domino", { body });
  if (error) {
    const detail = data?.error || error.message || "تعذّر الاتصال بالخادم.";
    throw new Error(detail);
  }
  if (!data?.ok) throw new Error(data?.error || "رفض الخادم الطلب.");
  return data;
}
function renderSeats(view) {
  $("onlineRoomPanel").style.display = "block";
  $("onlineRoomCode").textContent = view.roomId;
  const players = view.players || [];
  const count = players.filter(Boolean).length;
  $("onlineSeatCount").textContent = count + " / 4";
  const labels = ["أنت • مكانك", "اللاعب على يسارك", "شريكك", "اللاعب على يمينك"];
  $("onlineSeats").innerHTML = players.map((player, index) => {
    const name = player ? escapeHtml(player.name) : "في انتظار لاعب";
    const label = labels[index];
    const connected = !!player?.connected;
    const state = player ? (connected ? "متصل" : "غير متصل") : "مكان فارغ";
    return '<div class="online-seat ' + (connected ? "connected" : "") + '">' +
      '<span class="seat-dot"></span><div><b>' + name + '</b><small>' + label + " · " + state + "</small></div></div>";
  }).join("");
  $("startOnlineBtn").style.display = view.isHost && view.full && view.ready && !view.game ? "block" : "none";
  $("shareRoomBtn").style.display = "block";
  $("leaveRoomBtn").style.display = "block";
  $("leaveRoomBtn").textContent = view.game ? "إخفاء النافذة" : "مغادرة الغرفة";
  if (view.game) {
    $("onlineRoomStatus").textContent = "المباراة بدأت. أغلق هذه النافذة للعب على الطاولة.";
  } else if (view.full && !view.ready) {
    $("onlineRoomStatus").textContent = "هناك لاعب غير متصل. انتظر حتى يتصل الأربعة قبل البداية.";
  } else if (view.full) {
    $("onlineRoomStatus").textContent = view.isHost ? "اكتمل اللاعبون الأربعة. أنت صاحب الغرفة، ابدأ المباراة." : "اكتمل اللاعبون الأربعة. في انتظار صاحب الغرفة ليبدأ.";
  } else {
    $("onlineRoomStatus").textContent = "الغرفة جاهزة. أرسل الكود وانتظر دخول " + (4 - count) + " لاعب.";
  }
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
function showResult(view) {
  const game = view.game;
  if (!game?.roundOver) {
    $("resultModal").style.display = "none";
    lastResultKey = "";
    return;
  }
  const key = game.roundNumber + ":" + JSON.stringify(game.result || {});
  if (key === lastResultKey) return;
  lastResultKey = key;
  const result = game.result || {};
  $("resultIcon").textContent = result.type === "draw" ? "🤝" : (result.winnerTeam === 0 ? "🏆" : "🁣");
  $("resultTitle").textContent = result.type === "draw" ? "تعادل في الجولة" :
    (result.winnerTeam === 0 ? "فريقك ربح الجولة!" : "الفريق المنافس ربح الجولة");
  const reason = result.type === "blocked" ? "اللعبة تسدّت، والفريق الأقل في مجموع الأحجار ربح." :
    result.type === "out" ? "خرج لاعب بكل أحجاره." : "تساوى الفريقان في مجموع الأحجار.";
  $("resultText").textContent = reason + (result.points ? " النقاط المضافة: " + result.points + "." : " لا نقاط لهذه الجولة.") +
    (game.partyOver ? " انتهت البارتي بوصول الفريق إلى 100 نقطة." : " نكمل حتى 100 نقطة.");
  $("resultScore0").textContent = game.scores[0];
  $("resultScore1").textContent = game.scores[1];
  $("nextRoundBtn").textContent = game.partyOver ? "بارتي جديدة" : "الجولة التالية";
  $("nextRoundBtn").disabled = !view.isHost;
  $("newPartyBtn").style.display = "none";
  $("resultModal").style.display = "flex";
}
function consumeView(view) {
  if (!view) return;
  const wasInGame = !!lastView?.game;
  lastView = view;
  renderSeats(view);
  if (view.game) {
    window.DominoDZ.setOnlineHandler({
      onPlay: (index, side) => sendAction("play", { index, side }),
      onPass: () => sendAction("pass"),
      onNextRound: () => {
        if (!lastView?.isHost) {
          setStatus("انتظر صاحب الغرفة ليبدأ الجولة التالية.");
          return;
        }
        sendAction("nextRound");
      }
    });
    window.DominoDZ.renderOnline(view);
    showResult(view);
    if (!wasInGame && !keepLobbyOpen) $("onlineModal").style.display = "none";
  } else {
    $("resultModal").style.display = "none";
  }
}
async function syncRoom() {
  if (!session || busy) return;
  try {
    const data = await invoke("get");
    consumeView(data.view);
  } catch (error) {
    setStatus(error.message, true);
    if (/رمز اللاعب|لم تعد عضوًا|غير موجودة/.test(error.message)) {
      session = null;
      try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
      stopTimers();
    }
  }
}
function startTimers() {
  stopTimers();
  pollTimer = setInterval(syncRoom, 1300);
  heartbeatTimer = setInterval(async () => {
    if (!session || busy) return;
    try { await invoke("heartbeat"); } catch (_) {}
  }, 9000);
}
async function enterRoom(data) {
  session = { roomId: data.view.roomId, token: data.token };
  saveSession();
  $("onlineCode").value = session.roomId;
  lastResultKey = "";
  consumeView(data.view);
  startTimers();
}
async function withBusy(task) {
  if (busy) return;
  setBusy(true);
  try { await task(); }
  catch (error) { setStatus(error.message || "حدث خطأ. حاول مرة أخرى.", true); }
  finally { setBusy(false); }
}
async function sendAction(action, extra = {}) {
  await withBusy(async () => {
    const data = await invoke(action, extra);
    if (data.view) consumeView(data.view);
  });
}
$("onlineBtn").addEventListener("click", openModal);
$("welcomeOnlineBtn").addEventListener("click", openModal);
$("closeOnlineBtn").addEventListener("click", () => { keepLobbyOpen = false; $("onlineModal").style.display = "none"; });
$("onlineCode").addEventListener("input", (event) => { event.target.value = cleanCode(event.target.value); });
$("createRoomBtn").addEventListener("click", () => withBusy(async () => {
  const data = await invoke("create", { name: getName() });
  await enterRoom(data);
  setStatus("تم إنشاء غرفتك. أرسل الكود إلى ثلاثة أصدقاء.");
}));
$("joinRoomBtn").addEventListener("click", () => withBusy(async () => {
  const roomId = cleanCode($("onlineCode").value);
  if (roomId.length !== 6) throw new Error("كود الغرفة لازم يكون 6 أحرف.");
  const data = await invoke("join", { roomId, name: getName() });
  await enterRoom(data);
  setStatus("دخلت الغرفة بنجاح. انتظر اكتمال اللاعبين.");
}));
$("startOnlineBtn").addEventListener("click", () => sendAction("start"));
$("copyRoomBtn").addEventListener("click", async () => {
  if (!session) return;
  const text = session.roomId;
  try {
    await navigator.clipboard.writeText(text);
    setStatus("تم نسخ كود الغرفة: " + text);
  } catch (_) {
    $("onlineCode").value = text;
    $("onlineCode").focus();
    $("onlineCode").select();
    setStatus("حددنا الكود. اضغط مطولًا ثم اختر نسخ.");
  }
});
$("shareRoomBtn").addEventListener("click", async () => {
  if (!session) return;
  const pageUrl = /^https?:$/.test(location.protocol) ? location.href : "https://akramatmani11-sketch.github.io/Domino-dz/";
  const url = new URL(pageUrl);
  url.searchParams.set("room", session.roomId);
  const message = "تعال العب دومينو DZ معايا! كود الغرفة: " + session.roomId + "\n" + url.toString();
  try {
    if (navigator.share) await navigator.share({ title: "Domino DZ", text: message, url: url.toString() });
    else {
      await navigator.clipboard.writeText(message);
      setStatus("تم نسخ رابط الدعوة والكود.");
    }
  } catch (error) {
    if (error?.name !== "AbortError") setStatus("لم نتمكن من مشاركة الرابط. انسخ الكود يدويًا.", true);
  }
});
$("leaveRoomBtn")?.addEventListener("click", async () => {
  if (!session) return;
  if (lastView?.game) {
    keepLobbyOpen = false;
    $("onlineModal").style.display = "none";
    setStatus("أخفيت نافذة الغرفة فقط. المباراة مستمرة ويمكنك فتحها من زر 🌐.");
    return;
  }
  await withBusy(async () => {
    try { await invoke("leave"); } catch (_) {}
    stopTimers();
    session = null;
    lastView = null;
    lastResultKey = "";
    try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
    if (window.DominoDZ.isOnline()) window.DominoDZ.exitOnline();
    $("onlineRoomPanel").style.display = "none";
    $("onlineCode").value = "";
    $("leaveRoomBtn").style.display = "none";
    keepLobbyOpen = false;
    setStatus("خرجت من الغرفة. تقدر تنشئ غرفة جديدة أو تلعب ضد الذكاء الاصطناعي.");
  });
});
const observer = new MutationObserver(() => {
  const active = !!session;
  $("leaveRoomBtn").style.display = active ? "block" : "none";
});
observer.observe($("onlineRoomPanel"), { attributes: true, attributeFilter: ["style"] });
window.addEventListener("beforeunload", () => {
  stopTimers();
});
if (new URLSearchParams(location.search).has("room")) {
  $("onlineCode").value = cleanCode(new URLSearchParams(location.search).get("room"));
}
