// ============================================================
// crypto.js - التشفير من طرف لطرف (End-to-End)
// الفكرة: الكود السري عمره ما بيروح للسيرفر. بنحوّله في المتصفح لتلات حاجات
// بدالة بطيئة عمدًا (PBKDF2) عشان التخمين يبقى مكلف:
//   1) "تذكرة دخول" (auth) : دي اللي بنبعتها للسيرفر بدل الكود
//   2) "مفتاح تشفير" (key) : AES-256 بيفضل في المتصفح بس، السيرفر مايشوفوش
//   3) "رقم الأمان" : أرقام تقارنها مع الطرف التاني مرة واحدة
// الرسايل والصور بتتشفر (AES-GCM) قبل ما تتبعت، فالسيرفر بيخزّن كلام مشفّر بس.
// ============================================================
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function deriveSecrets(code) {
  const base = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations: 300000, salt: enc.encode("private-room-e2e-v1") }, base, 768));
  const key = await crypto.subtle.importKey("raw", bits.slice(32, 64), "AES-GCM", false, ["encrypt", "decrypt"]);
  return { auth: hex(bits.slice(0, 32)), key, safety: safetyNumber(bits.slice(64, 96)) };
}

// رقم الأمان: ٦ مجموعات، كل واحدة ٥ أرقام
function safetyNumber(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const groups = [];
  for (let i = 0; i < 6; i++) groups.push(String(v.getUint32(i * 4) % 100000).padStart(5, "0"));
  return groups.join(" ");
}

const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// بنربط الرسالة بنوعها واسم المرسل (AAD) عشان السيرفر مايقدرش يبدّلهم من غير ما نكتشف
const aad = (kind, sender) => enc.encode(kind + "|" + sender);

export async function encryptBytes(key, bytes, kind, sender) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(kind, sender) }, key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
export const encryptText = (key, text, sender) => encryptBytes(key, enc.encode(text), "text", sender);

export async function decryptBytes(key, body, kind, sender) {
  const all = unb64(body);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12), additionalData: aad(kind, sender) }, key, all.slice(12));
  return new Uint8Array(pt);
}
export async function decryptText(key, body, sender) { return dec.decode(await decryptBytes(key, body, "text", sender)); }
