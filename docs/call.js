// ============================================================
// call.js - مكالمة فيديو 1:1 بتقنية WebRTC
// الفكرة: الفيديو بيمشي مباشرة من موبايل لموبايل (peer-to-peer).
// لكن الاتنين محتاجين "يتعرّفوا" على بعض الأول، فبنستخدم نفس قناة البث
// بتاعة الشات كـ "سيرفر إشارات" (signaling) نبعت عليها: دعوة، عرض، رد، عناوين شبكة.
// ولو الشبكة مانعة الاتصال المباشر (شائع في شبكات الموبايل)، بنستخدم TURN
// وهو سيرفر وسيط بيمرّر الفيديو (مجاني من Metered).
// ============================================================
const $ = (id) => document.getElementById(id);

export function setupCalls({ db, channel, state, clientId }) {
  const els = {
    btn: $("callBtn"), overlay: $("callOverlay"), remote: $("remoteVideo"), local: $("localVideo"),
    status: $("callStatus"), mute: $("muteBtn"), cam: $("camBtn"), hang: $("hangBtn"),
    incoming: $("incoming"), caller: $("callerName"), accept: $("acceptBtn"), decline: $("declineBtn"),
  };
  els.btn.hidden = false;

  let pc = null, stream = null, peerId = null, pendingIce = [], ringTimer = null, invite = null;
  let iceServers = null;

  const signal = (payload) =>
    channel.send({ type: "broadcast", event: "call", payload: { ...payload, from: clientId, name: state.name } });

  // بنجيب إعدادات TURN من القاعدة (محمية بالكود، مش مكتوبة في GitHub)
  async function getIce() {
    if (iceServers) return iceServers;
    const { data, error } = await db.rpc("get_ice", { p_code: state.code });
    iceServers = !error && Array.isArray(data) ? data : [{ urls: "stun:stun.l.google.com:19302" }];
    return iceServers;
  }

  async function openMedia() {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    els.local.srcObject = stream;
  }

  async function makePeer() {
    pc = new RTCPeerConnection({ iceServers: await getIce() });
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => { els.remote.srcObject = e.streams[0]; els.status.textContent = ""; els.remote.play().catch(() => {}); };
    pc.onicecandidate = (e) => { if (e.candidate) signal({ type: "ice", to: peerId, candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") els.status.textContent = "";
      if (pc.connectionState === "failed") { els.status.textContent = "الاتصال فشل"; setTimeout(() => endCall(false), 1500); }
      if (pc.connectionState === "disconnected") { els.status.textContent = "الاتصال ضعيف..."; const p = pc; setTimeout(() => { if (pc === p && p.connectionState === "disconnected") endCall(false); }, 8000); }
    };
  }

  function showCall(text) { els.overlay.hidden = false; els.status.textContent = text; }

  function endCall(notify = true) {
    if (notify && peerId) signal({ type: "hangup", to: peerId });
    clearTimeout(ringTimer);
    if (pc) { pc.close(); pc = null; }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    els.local.srcObject = null; els.remote.srcObject = null;
    els.overlay.hidden = true; els.incoming.hidden = true;
    peerId = null; pendingIce = []; invite = null;
    els.mute.classList.remove("off"); els.cam.classList.remove("off");
  }

  // ---------- أنا اللي بتصل ----------
  els.btn.addEventListener("click", async () => {
    if (pc || stream) return;
    try { await openMedia(); } catch { alert("لازم تسمح بالكاميرا والمايك"); return; }
    peerId = "*"; // لسه معرفناش مين هيرد
    showCall("بيرن...");
    signal({ type: "invite" });
    ringTimer = setTimeout(() => { els.status.textContent = "محدش ردّ"; setTimeout(() => endCall(true), 1500); }, 45000);
  });

  // ---------- أنا اللي بستقبل ----------
  els.accept.addEventListener("click", async () => {
    els.incoming.hidden = true;
    peerId = invite.from;
    try { await openMedia(); } catch { alert("لازم تسمح بالكاميرا والمايك"); signal({ type: "decline", to: peerId }); endCall(false); return; }
    showCall("بيتوصل...");
    await makePeer();
    signal({ type: "accept", to: peerId });
  });
  els.decline.addEventListener("click", () => {
    signal({ type: "decline", to: invite.from });
    els.incoming.hidden = true; invite = null;
  });

  // لو المتصفح منع التشغيل التلقائي، أي لمسة على الشاشة تشغّل الفيديو
  els.overlay.addEventListener("click", () => els.remote.play().catch(() => {}));
  els.hang.addEventListener("click", () => endCall(true));
  els.mute.addEventListener("click", () => {
    const t = stream && stream.getAudioTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; els.mute.classList.toggle("off", !t.enabled);
  });
  els.cam.addEventListener("click", () => {
    const t = stream && stream.getVideoTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; els.cam.classList.toggle("off", !t.enabled);
  });

  // ---------- رسايل الإشارات ----------
  channel.on("broadcast", { event: "call" }, async ({ payload: m }) => {
    if (m.from === clientId) return;
    if (m.to && m.to !== "*" && m.to !== clientId) return;

    if (m.type === "invite") {
      if (pc || stream || invite) { signal({ type: "decline", to: m.from }); return; } // مشغول
      invite = m; els.caller.textContent = m.name || "حد";
      els.incoming.hidden = false;
    } else if (m.type === "accept" && stream && !pc) {
      clearTimeout(ringTimer);
      peerId = m.from;
      showCall("بيتوصل...");
      await makePeer();
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      signal({ type: "offer", to: peerId, sdp: pc.localDescription.toJSON() });
    } else if (m.type === "offer" && pc) {
      await pc.setRemoteDescription(m.sdp);
      for (const c of pendingIce) await pc.addIceCandidate(c);
      pendingIce = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signal({ type: "answer", to: peerId, sdp: pc.localDescription.toJSON() });
    } else if (m.type === "answer" && pc) {
      await pc.setRemoteDescription(m.sdp);
      for (const c of pendingIce) await pc.addIceCandidate(c);
      pendingIce = [];
    } else if (m.type === "ice") {
      if (pc && pc.remoteDescription) { try { await pc.addIceCandidate(m.candidate); } catch {} }
      else pendingIce.push(m.candidate);
    } else if (m.type === "decline" && stream) {
      els.status.textContent = "رفض المكالمة"; setTimeout(() => endCall(false), 1500);
    } else if (m.type === "hangup") {
      if (invite && invite.from === m.from) { els.incoming.hidden = true; invite = null; }
      else if (pc || stream) { endCall(false); }
    }
  });
}
