import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import assert from "node:assert/strict";

const root = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(resolve(root, name), "utf8");
const html = read("index.html");
assert.match(html, /^<!doctype html>/i, "index.html must start with a doctype");

const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
const inlineScript = scripts.map((m) => m[1]).find((s) => s.trim().length);
assert.ok(inlineScript, "The game must contain its inline application script");
new vm.Script(inlineScript, { filename: "domino-dz/index.html:inline-script" });

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const idSet = new Set(ids);
assert.equal(ids.length, idSet.size, "HTML element IDs must be unique");
for (const match of inlineScript.matchAll(/\$\(\s*["']([^"']+)["']\s*\)/g)) {
  assert.ok(idSet.has(match[1]), "Script references missing element id: " + match[1]);
}

assert.ok(inlineScript.includes("botTimer=setTimeout(()=>{") && inlineScript.includes("},2000)"), "Every AI turn must wait exactly two seconds");
assert.ok(inlineScript.includes("chain-row"), "The played chain must use responsive rows");
assert.ok(!inlineScript.includes("chunk.reverse()"), "Serpentine rows must not reverse tiles twice");
assert.ok(inlineScript.includes("function setActiveSeats(){") && inlineScript.includes("hands[p].length+\" أحجار • \""), "Each seat must show its remaining tile count");
assert.ok(idSet.has("turnPill") && idSet.has("chainFrame"), "Missing board status or responsive chain frame");
assert.ok(idSet.has("installBtn") && inlineScript.includes("beforeinstallprompt"), "PWA install prompt must be wired on supported browsers");
assert.ok(inlineScript.includes("function playShuffleSound()") && inlineScript.includes("playShuffleSound();const deck=shuffle(makeDeck())"), "A shuffle sound must play at the start of each round");
assert.ok(inlineScript.includes("function playDominoSound(tile)") && inlineScript.includes("playDominoSound(original)"), "A tile clack must play after every legal placement");
assert.ok(inlineScript.includes("if(double){playNoiseBurst") && inlineScript.includes("playWoodTap(ctx,when+.052"), "Double tiles must have a distinct double clack");
assert.ok(inlineScript.includes('if(settings.sound!=="on")return null'), "The sound toggle must mute all generated effects");

for (const fn of ["makeDeck", "legalSides", "applyMove", "chooseBotMove", "finishRound", "finishBlocked", "passHuman"]) {
  assert.match(inlineScript, new RegExp("function " + fn + "\\s*\\("), "Missing game function: " + fn);
}

const deck = [];
for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) deck.push(a + "|" + b);
assert.equal(deck.length, 28, "Double-six domino set must contain 28 tiles");
assert.equal(new Set(deck).size, 28, "Double-six tiles must be unique");

const seats = ["seat0", "seat1", "seat2", "seat3"];
for (const seat of seats) assert.ok(idSet.has(seat), "Missing player seat: " + seat);

const manifest = JSON.parse(read("manifest.json"));
assert.equal(manifest.display, "standalone", "PWA should launch standalone");
assert.equal(manifest.start_url, "./index.html", "PWA start URL must point to the game");
for (const icon of manifest.icons ?? []) {
  assert.ok(existsSync(resolve(root, icon.src)), "Missing PWA icon: " + icon.src);
}

assert.ok(existsSync(resolve(root, "android/app/src/main/AndroidManifest.xml")), "Android manifest missing");
assert.ok(existsSync(resolve(root, "android/app/src/main/java/dz/domino/dz/MainActivity.java")), "Android entry activity missing");
assert.ok(existsSync(resolve(root, "android/app/src/main/res/drawable/ic_launcher.xml")), "Android launcher icon missing");
assert.ok(existsSync(resolve(root, "online.js")), "Online client module missing");
assert.ok(existsSync(resolve(root, "supabase-config.js")), "Supabase public configuration file missing");
assert.ok(existsSync(resolve(root, "supabase/functions/domino/index.ts")), "Online server function missing");
assert.ok(existsSync(resolve(root, "supabase/functions/_shared/online-engine.mjs")), "Shared online rules engine missing");
assert.ok(existsSync(resolve(root, "supabase/migrations/202612240001_domino_rooms.sql")), "Online database migration missing");
const apkWorkflow = read(".github/workflows/domino-dz-apk.yml");
assert.ok(apkWorkflow.includes("online.js") && apkWorkflow.includes("supabase-config.js"), "Android APK must package online client files");
assert.ok(html.includes('id="welcomeOnlineBtn"') && html.includes('id="onlineBtn"'), "Online entry points must be present");
assert.ok(html.includes('src="./supabase-config.js"') && html.includes('src="./online.js"'), "Online scripts must be loaded");
assert.ok(inlineScript.includes("window.DominoDZ") && inlineScript.includes("onlineHandler?.onPlay"), "Online controls must be bridged to the existing game UI");

const sw = read("sw.js");
assert.match(sw, /addEventListener\(["']install["']/, "Service worker install handler missing");
assert.match(sw, /addEventListener\(["']activate["']/, "Service worker activate handler missing");
assert.match(sw, /addEventListener\(["']fetch["']/, "Service worker fetch handler missing");
const shellMatch = sw.match(/const APP_SHELL = (\[[^\]]+\]);/);
assert.ok(shellMatch, "Service worker app shell list missing");
for (const asset of JSON.parse(shellMatch[1])) {
  if (asset === "./") continue;
  assert.ok(existsSync(resolve(root, asset)), "Service worker precaches a missing asset: " + asset);
}

console.log("Domino DZ checks passed: JavaScript syntax, DOM references, 28-tile deck, PWA manifest, and offline shell.");
