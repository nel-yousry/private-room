// ============================================================
// app.js - قلب التطبيق: الدخول + الرسايل + الصور
// الفكرة: الرسايل بتتخزن في قاعدة Supabase (عن طريق دوال محمية بالكود)،
// وبنستخدم "قناة بث" لحظية عشان الرسالة توصل للطرف التاني في ثانية.
// ============================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { setupCalls } from "./call.js";

const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.APP_CONFIG;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const $ = (id) => document.getElementById(id);
const els = {
  login: $("login"), chat: $("chat"), name: $("nameInput"), code: $("codeInput"),
  enter: $("enterBtn"), err: $("loginError"), status: $("status"),
  list: $("messages"), form: $("composer"), text: $("textInput"),
  photoBtn: $("photoBtn"), file: $("fileInput"), leave: $("leaveBtn"),
  viewer: $("viewer"), viewerImg: $("viewerImg"),
};

// بطاقة هوية لكل جهاز (عشان نعرف مين "أنا" حتى لو الاسمين متشابهين)
let clientId = localStorage.getItem("clientId");
if (!clientId) { clientId = crypto.randomUUID(); localStorage.setItem("clientId", clientId); }

let state = { code: null, name: null, lastId: 0, channel: null, poll: null, seen: new Set() };

// ---------- أدوات صغيرة ----------
async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" });
function setStatus(t) { els.status.textContent = t; }

// ---------- الدخول ----------
async function tryEnter(name, code, remember = true) {
  els.err.hidden = true;
  const { data, error } = await db.rpc("check_code", { p_code: code });
  if (error || !data) throw new Error(error ? "في مشكلة في الاتصال، جرّب تاني" : "الكود غلط");
  if (remember) { localStorage.setItem("name", name); localStorage.setItem("code", code); }
  state.name = name; state.code = code;
  els.login.hidden = true; els.chat.hidden = false;
  await openRoom();
}

els.enter.addEventListener("click", async () => {
  const name = els.name.value.trim(), code = els.code.value.trim();
  if (!name || !code) { els.err.textContent = "اكتب اسمك والكود"; els.err.hidden = false; return; }
  els.enter.disabled = true;
  try { await tryEnter(name, code); }
  catch (e) { els.err.textContent = e.message; els.err.hidden = false; }
  els.enter.disabled = false;
});
els.code.addEventListener("keydown", (e) => { if (e.key === "Enter") els.enter.click(); });

els.leave.addEventListener("click", () => {
  localStorage.removeItem("code");
  location.reload();
});

// ---------- الغرفة ----------
async function openRoom() {
  els.list.innerHTML = "";
  state.seen.clear(); state.lastId = 0;
  await loadNew();

  // قناة البث: اسمها مشتق من الكود، فمحدش يعرفها غير اللي معاه الكود
  const roomKey = (await sha256Hex("room:" + state.code)).slice(0, 32);
  state.channel = db.channel("room-" + roomKey, { config: { broadcast: { self: false } } });
  state.channel.on("broadcast", { event: "msg" }, ({ payload }) => addMessage(payload));
  // مكالمة الفيديو لازم تسجّل إشاراتها قبل ما نشترك في القناة
  setupCalls({ db, channel: state.channel, state, clientId });
  state.channel.subscribe((s) => {
    if (s === "SUBSCRIBED") setStatus("متصل");
    else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") setStatus("الاتصال ضعيف... بنحاول");
  });
  // شبكة أمان: لو البث فاتنا رسالة، نسأل القاعدة كل ٤ ثواني
  state.poll = setInterval(loadNew, 4000);
}

async function loadNew() {
  const { data, error } = await db.rpc("get_messages", { p_code: state.code, p_after: state.lastId });
  if (error) { setStatus("الاتصال ضعيف... بنحاول"); return; }
  data.forEach(addMessage);
}

function addMessage(m) {
  if (state.seen.has(m.id)) return;
  state.seen.add(m.id);
  state.lastId = Math.max(state.lastId, m.id);
  const mine = m.client_id === clientId;
  const box = document.createElement("div");
  box.className = "msg " + (mine ? "mine" : "theirs");
  if (!mine) { const w = document.createElement("div"); w.className = "who"; w.textContent = m.sender; box.append(w); }
  if (m.kind === "image") {
    const img = document.createElement("img");
    img.src = m.body; img.alt = "صورة";
    img.addEventListener("click", () => { els.viewerImg.src = m.body; els.viewer.hidden = false; });
    box.append(img);
  } else {
    const t = document.createElement("div"); t.className = "text"; t.textContent = m.body; box.append(t);
  }
  const tm = document.createElement("div"); tm.className = "time"; tm.textContent = fmtTime(m.created_at); box.append(tm);
  const nearBottom = els.list.scrollHeight - els.list.scrollTop - els.list.clientHeight < 150;
  els.list.append(box);
  if (nearBottom || mine) els.list.scrollTop = els.list.scrollHeight;
}
els.viewer.addEventListener("click", () => (els.viewer.hidden = true));

// ---------- الإرسال ----------
async function send(kind, body) {
  const { data, error } = await db.rpc("send_message", {
    p_code: state.code, p_sender: state.name, p_client: clientId, p_kind: kind, p_body: body,
  });
  if (error) { alert("الرسالة ما اتبعتتش، جرّب تاني"); return false; }
  const row = data[0];
  addMessage(row);
  state.channel.send({ type: "broadcast", event: "msg", payload: row }); // نبلّغ الطرف التاني فورًا
  return true;
}

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const t = els.text.value.trim();
  if (!t) return;
  els.text.value = "";
  if (!(await send("text", t))) els.text.value = t;
});

// ---------- الصور ----------
// بنصغّر الصورة في المتصفح قبل الإرسال (أسرع وبتوفر مساحة)
function shrinkImage(file, maxSide = 1280, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
els.photoBtn.addEventListener("click", () => els.file.click());
els.file.addEventListener("change", async () => {
  const f = els.file.files[0];
  els.file.value = "";
  if (!f) return;
  setStatus("بيتبعت الصورة...");
  try { await send("image", await shrinkImage(f)); } catch { alert("الصورة دي مش شغالة"); }
  setStatus("متصل");
});

// ---------- دخول تلقائي لو الجهاز فاكر ----------
(async () => {
  els.name.value = localStorage.getItem("name") || "";
  const code = localStorage.getItem("code");
  if (code && els.name.value) {
    try { await tryEnter(els.name.value, code); } catch { els.login.hidden = false; }
  }
})();
