import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

export const config = { path: "/api/*" };

const ROLES = ["Инвестор", "Бизнесмен", "Стартапер", "Сотрудник", "Студент", "Другое"];
const PROMO = [[3, 5], [7, 10], [30, 30]];
const hasPro = (u) => !!(u.pro && (!u.proUntil || u.proUntil > Date.now()));
// ссылки на соцсети в проекте: бесплатно 1, с Pro до 10
const linkCap = (u) => (hasPro(u) ? 10 : 1);
const priceOf = (kind, plan, i, pro) => kind === "pro" ? (plan === "year" ? 79 : 9.99) : +(PROMO[i][1] * (pro ? 0.8 : 1)).toFixed(2);
const DAY = 86400000;
const CATS = ["IT", "AI", "Разработка игр", "Торговля", "Недвижимость", "PR", "Графический дизайн", "Создание контента", "Репетиторство", "Машиностроение", "Доставка", "Розничная торговля", "Оптовая торговля", "Сервисное обслуживание", "Сельское хозяйство", "Спорт и фитнес", "Мода и одежда", "Другое"];
const PAYT = ["bank", "card", "qr", "crypto", "cash", "other"];
const REPORTS = {
  "Незаконные товары и услуги": ["Оружие", "Наркотики, психоактивные вещества", "Подделка документов", "Вредоносное ПО, средства взлома", "Контрафактные товары", "Другие товары и услуги"],
  "Мошенничество": ["Выдача себя за другое лицо", "Ложные финансовые обещания", "Вредоносное ПО, фишинг", "Сомнительный продавец, товар"],
  "Нарушение авторских прав": [],
  "Спам": ["Оскорбления или клевета", "Реклама незаконной продукции", "Прочая реклама"],
  "Другое": [],
};
// жалобы на стартап (отдельный список причин; «Украли мою идею» — главная)
const SREPORTS = {
  "Украли мою идею": [],
  "Мошенничество": ["Ложные финансовые обещания", "Сбор денег без проекта", "Выдача себя за другое лицо"],
  "Незаконная деятельность": [],
  "Спам или реклама": [],
  "Другое": [],
};
const isPlat = (u) => String(process.env.ADMIN_CONTACTS || "").split(",").map((x) => ckey(x.trim())).filter(Boolean).includes(ckey(u.contact));
// Блокировка аккаунта администратором платформы: until = 0 — навсегда, иначе время окончания (мс)
const BAN_DAYS = [1, 3, 7, 30, 0];
const banInfo = (u) => (u && u.ban && (u.ban.until === 0 || u.ban.until > Date.now()) ? { until: u.ban.until, reason: u.ban.reason || "" } : null);
// жалоба на пользователя: 24 часа нельзя создавать стартапы и писать сообщения (данные не трогаем)
const limInfo = (u) => (u && u.lim && u.lim.until > Date.now() ? { until: u.lim.until } : null);
const limErr = (l) => new Response(JSON.stringify({ error: "limited", until: l.until }), { status: 403, headers: { "content-type": "application/json" } });
const banErr = (bi) => new Response(JSON.stringify({ error: "banned", until: bi.until, reason: bi.reason }), { status: 403, headers: { "content-type": "application/json" } });
const pollView = (pl, uid) => {
  const votes = pl.votes || {};
  const opts = pl.opts.map((t, i) => { const vs = Object.values(votes).filter((v) => v.s.includes(i)); return { t, n: vs.length, names: pl.anon ? undefined : vs.map((v) => v.n).slice(0, 20) }; });
  return { q: pl.q, opts, total: Object.keys(votes).length, anon: pl.anon, multi: pl.multi, mine: (votes[uid] || { s: [] }).s, end: pl.end || 0, closed: !!(pl.end && Date.now() >= pl.end) };
};
// срок голосования: h часов от сейчас (до 30 дней); 0 — без срока
const pollEnd = (h) => { const n = Number(h) || 0; return n > 0 ? Date.now() + Math.min(n, 720) * 3600000 : 0; };
// закреп на время: 1 ч / 1 день / неделя; 0 — навсегда. Истёкшие закрепы просто не показываются
const pinUntil = (h) => ([1, 24, 168].includes(Number(h)) ? Date.now() + Number(h) * 3600000 : 0);
const pinAlive = (pb, k) => !(pb && pb[k] && pb[k].until && pb[k].until <= Date.now());
const MEDIA_OK = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"];
const UN_RE = /^[a-z0-9_]{3,20}$/;
const st = (n) => (globalThis.__store ? globalThis.__store(n) : getStore({ name: n, consistency: "strong" }));
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
const err = (e, s = 400) => json({ error: e }, s);
const rid = () => crypto.randomBytes(8).toString("hex");
// Справочник для поиска людей: на каждого человека ОДИН пустой ключ "<id>.<hex(имя\nюзернейм)>" в хранилище udir.
// Поиск читает только список ключей (1 запрос на 1000 человек), а не карточки всех пользователей.
const hexs = (s) => Buffer.from(String(s), "utf8").toString("hex");
async function dirPut(u) {
  if (!u || !u.id) return;
  const UD = st("udir"), nk = u.id + "." + hexs(String(u.name || "").toLowerCase().slice(0, 40) + "\n" + (u.uname || ""));
  const old = await keysOf(UD, u.id + ".");
  if (old.length === 1 && old[0] === nk) return;
  for (const k of old) if (k !== nk) await UD.delete(k);
  await UD.set(nk, "1");
}
async function dirDel(id) { const UD = st("udir"); for (const k of await keysOf(UD, id + ".")) await UD.delete(k); }
async function dirSearch(q) {
  const UD = st("udir");
  // один раз заполняем справочник из уже существующих пользователей
  if (!(await st("codes").get("udir:ok"))) { for (const { v } of await list(st("users"), "")) await dirPut(v); await st("codes").set("udir:ok", "1"); }
  const out = [];
  for (const k of await keysOf(UD, "")) {
    const i = k.indexOf("."); if (i < 0) continue;
    const [nm, un] = Buffer.from(k.slice(i + 1), "hex").toString("utf8").split("\n");
    if ((un && un.includes(q)) || (nm || "").includes(q)) out.push({ id: k.slice(0, i), un: un || "" });
  }
  return out.sort((a, b) => (b.un.startsWith(q) ? 1 : 0) - (a.un.startsWith(q) ? 1 : 0));
}
const ckey = (c) => (String(c).startsWith("tg:") ? "tg:" + String(c).slice(3).replace(/\D/g, "") : String(c).includes("@") ? String(c).trim().toLowerCase() : String(c).replace(/\D/g, ""));
// Telegram Mini App: проверка подписи initData ботом (TELEGRAM_BOT_TOKEN), см. core.telegram.org/bots/webapps
function tgVerify(initData) {
  const tok = process.env.TELEGRAM_BOT_TOKEN; if (!tok) return "unavailable";
  let q; try { q = new URLSearchParams(String(initData || "")); } catch { return null; }
  const h = String(q.get("hash") || ""); if (!/^[0-9a-f]{64}$/.test(h)) return null;
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(tok).digest();
  const check = (skip) => { const s = [...q.entries()].filter(([k]) => !skip.includes(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => k + "=" + v).join("\n"); return crypto.createHmac("sha256", secretKey).update(s).digest("hex"); };
  if (!safeEq(check(["hash"]), h) && !safeEq(check(["hash", "signature"]), h)) return null;
  const at = Number(q.get("auth_date") || 0); if (!at || Date.now() / 1000 - at > 86400) return null;
  let u; try { u = JSON.parse(q.get("user") || "null"); } catch { return null; }
  if (!u || !Number.isSafeInteger(u.id)) return null;
  return { id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.username || "", start: String(q.get("start_param") || "") };
}
const validContact = (c) => (String(c).includes("@") ? /^\S+@\S+\.\S+$/.test(c) : String(c).replace(/\D/g, "").length >= 7);
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString("hex");
const secret = () => process.env.SESSION_SECRET || "";
const sha = (x) => crypto.createHash("sha256").update(String(x) + secret()).digest("hex");
const nname = (n) => String(n).trim().replace(/\s+/g, " ").toLowerCase();
const isMail = (c) => String(c).includes("@");
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function signObj(o, ttl) {
  const p = Buffer.from(JSON.stringify({ ...o, e: Date.now() + ttl })).toString("base64url");
  return p + "." + crypto.createHmac("sha256", secret()).update(p).digest("base64url");
}
function verifyObj(tok) {
  const [p, s] = String(tok || "").split(".");
  if (!p || !s || !secret()) return null;
  const ok = crypto.createHmac("sha256", secret()).update(p).digest("base64url");
  if (!safeEq(s, ok)) return null;
  try { const d = JSON.parse(Buffer.from(p, "base64url").toString()); return d.e > Date.now() ? d : null; } catch { return null; }
}
// v — версия сессий пользователя (кнопка «Выйти на всех устройствах» увеличивает её, старые токены перестают работать);
// f — вход по коду из письма: 15 минут можно задать новый пароль без старого (восстановление пароля)
const sign = (u, f) => signObj({ u: u.id, v: u.tv || 0, ...(f ? { f: Date.now() } : {}) }, 30 * DAY);
const verify = (tok) => { const d = verifyObj(tok); return d && d.u ? d : null; };
async function mail(to, text, subject) {
  if (globalThis.__mail) return globalThis.__mail(to, text, subject);
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) throw new Error("mail_unavailable");
  const nm = (await import("nodemailer")).default;
  const port = process.env.SMTP_PORT || "465";
  const t = nm.createTransport({ host: process.env.SMTP_HOST || "smtp.gmail.com", port: +port, secure: port === "465", auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  await t.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject: subject || "Код подтверждения Kurulush", text });
}
// SMS-коды через Firebase Phone Auth (Google). Код отправляет сам Firebase в браузере, сервер проверяет ID-токен у Google.
// Переменные Netlify (публичные, не секрет): FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN, FIREBASE_PROJECT_ID, FIREBASE_APP_ID
const fbCfg = () => (process.env.FIREBASE_API_KEY && process.env.FIREBASE_PROJECT_ID ? { apiKey: process.env.FIREBASE_API_KEY, authDomain: process.env.FIREBASE_AUTH_DOMAIN || process.env.FIREBASE_PROJECT_ID + ".firebaseapp.com", projectId: process.env.FIREBASE_PROJECT_ID, appId: process.env.FIREBASE_APP_ID || undefined } : null);
const smsOn = () => !!(globalThis.__fb || fbCfg());
// номер телефона из ID-токена Firebase; проверку подписи и проекта делает сам Google (accounts:lookup с нашим API-ключом)
async function fbPhone(idToken) {
  if (globalThis.__fb) return globalThis.__fb(idToken);
  const r = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(process.env.FIREBASE_API_KEY), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }) });
  if (!r.ok) return null;
  const d = await r.json().catch(() => ({}));
  const u = d.users && d.users[0];
  return u && u.phoneNumber ? String(u.phoneNumber) : null;
}
async function googleVerify(cred) {
  if (globalThis.__google) return globalThis.__google(cred);
  const id = process.env.GOOGLE_CLIENT_ID; if (!id) return null;
  const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(cred));
  if (!r.ok) return null;
  const d = await r.json();
  if (d.aud !== id || String(d.email_verified) !== "true" || !d.email) return null;
  return { email: String(d.email).toLowerCase(), name: d.name || "" };
}
async function keysOf(store, prefix) { const { blobs } = await store.list({ prefix }); return blobs.map((b) => b.key).sort(); }
async function getMany(store, keys) { return (await Promise.all(keys.map(async (key) => ({ key, v: await store.get(key, { type: "json" }) })))).filter((x) => x.v); }
const keyTs = (k) => Number(String(k).split(":").slice(-2, -1)[0]) || 0;
async function list(store, prefix) {
  const { blobs } = await store.list({ prefix });
  return (await Promise.all(blobs.map(async (b) => ({ key: b.key, v: await store.get(b.key, { type: "json" }) })))).filter((x) => x.v);
}
const pub = (u) => ({ id: u.id, name: u.name, contact: u.contact, role: u.role, about: u.about || "", uname: u.uname || null, photo: okImg(u.photo), thumb: okImg(u.thumb), hasPw: !!u.pw, links: u.links || [], pro: hasPro(u) ? u.pro : null, proUntil: u.proUntil || null, pins: hasPro(u) ? u.pins || [] : [], orig: !!(u.orig && u.photo), lim: limInfo(u), gender: u.gender || null, byear: u.byear || null, verified: u.verified ? u.verified.at : null, vreq: u.vreq || null, hideLs: !!u.hideLs });
const pubUser = (u) => ({ id: u.id, name: u.name, uname: u.uname || null, role: u.role, about: u.about || "", photo: okImg(u.photo), links: u.links || [], pro: hasPro(u), pins: hasPro(u) ? u.pins || [] : [], verified: u.verified ? u.verified.at : null });
// несколько аккаунтов с одного устройства (для админа): uid → id других аккаунтов, входивших с того же устройства (u.devs — хеши последних 5 устройств)
function sameDev(users) { const byDev = new Map(), out = new Map(); for (const u of users) for (const h of u.devs || []) { if (!byDev.has(h)) byDev.set(h, new Set()); byDev.get(h).add(u.id); } for (const s of byDev.values()) if (s.size > 1) for (const id of s) { const o = out.get(id) || new Set(); for (const x of s) if (x !== id) o.add(x); out.set(id, o); } const r = new Map(); for (const [k, v] of out) r.set(k, [...v]); return r; }
const lite = (u) => ({ id: u.id, name: u.name, uname: u.uname || null, role: u.role, thumb: okImg(u.thumb), pro: hasPro(u) });
const cleanUrl = (x) => {
  let t = String(x || "").trim().slice(0, 200); if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = "https://" + t;
  try { const u = new URL(t); return ["http:", "https:"].includes(u.protocol) && u.hostname.includes(".") ? u.href : null; } catch { return null; }
};
const clip = (s, n) => String(s ?? "").trim().slice(0, n);
// фото/аватар: только встроенная картинка data:image (никаких внешних ссылок — по ним можно собирать IP зрителей)
const IMG_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+\/=]+$/;
const okImg = (x, max) => (typeof x === "string" && x.length < (max || 150000) && IMG_RE.test(x) ? x : null);

// context.waitUntil: письма отправляются после ответа, пользователь не ждёт почту
let CTX = null;
export default async (req, context) => {
  CTX = context || null;
  try { return await route(req); } catch (e) { return err("server", 500); }
};

async function route(req) {
  const p = new URL(req.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const m = req.method;
  let b = {};
  if (m === "POST" || m === "PUT") { try { b = await req.json(); } catch {} }
  const U = st("users"), X = st("contacts"), UN = st("unames"), K = st("codes"), M = st("media"), S = st("startups"), J = st("joins"), C = st("chats"), I = st("chatidx"), F = st("follows"), BL = st("blocks"), AN = st("stats"), INV = st("invites"), RP = st("reports"), PAY = st("payments");
  const NT = st("notifs");
  // уведомления: {k: вид, n: имя, t: проект, a: сумма/что, sid}; текст собирает клиент (переводится)
  const notify = async (uid, k, d, mailText) => {
    if (!uid) return;
    try { await NT.setJSON(uid + ":" + String(Date.now()).padStart(13, "0") + ":" + rid(), { k, ...d, ts: Date.now() }); } catch {}
    if (mailText) {
      const job = (async () => { try { const u = await U.get(uid, { type: "json" }); if (u && isMail(u.contact)) await mail(u.contact, mailText + "\n\nОткройте Kurulush: https://kurulush.netlify.app", "Kurulush: " + mailText.slice(0, 60)); } catch {} })();
      if (CTX && typeof CTX.waitUntil === "function") CTX.waitUntil(job); else await job;
    }
  };
  const blockedEither = async (a1, b1) => !!(await BL.get("b:" + a1 + ":" + b1)) || !!(await BL.get("b:" + b1 + ":" + a1));

  const trust = (u, dev) => { const h = sha(dev || ""); if (dev && !(u.devs || []).includes(h)) u.devs = [...(u.devs || []), h].slice(-5); };
  const lock = async (k, ok) => {
    const key = "rl:" + k, r = (await K.get(key, { type: "json" })) || { n: 0, t: Date.now() };
    if (Date.now() - r.t > 15 * 60000) { r.n = 0; r.t = Date.now(); }
    if (ok === undefined) return r.n >= 8;
    if (ok) await K.delete(key); else { r.n++; await K.setJSON(key, r); }
  };
  const sendCode = async (email) => {
    const rec = (await K.get("c:" + email, { type: "json" })) || {};
    if (rec.ts && Date.now() - rec.ts < 30000) return "wait";
    const hr = Date.now() - 3600000, sent = (rec.sent || []).filter((t) => t > hr);
    if (sent.length >= 5) return "wait";
    const code = String(crypto.randomInt(100000, 1000000));
    try { await mail(email, "Ваш код подтверждения Kurulush: " + code + "\nОн действует 10 минут. Никому его не сообщайте."); } catch (e) { return e.message === "mail_unavailable" ? "mail_unavailable" : "mail_failed"; }
    await K.setJSON("c:" + email, { h: sha(code), exp: Date.now() + 600000, tries: 0, ts: Date.now(), sent: [...sent, Date.now()] });
    return "ok";
  };
  const checkCode = async (email, code) => {
    const rec = await K.get("c:" + email, { type: "json" });
    if (!rec || rec.exp < Date.now() || rec.tries >= 5) return false;
    if (!safeEq(rec.h, sha(String(code || "").trim()))) { rec.tries++; await K.setJSON("c:" + email, rec); return false; }
    rec.exp = 0; await K.setJSON("c:" + email, rec); return true;
  };
  const issue = async (u, dev, f) => { const bi = !isPlat(u) && banInfo(u); if (bi) return banErr(bi); trust(u, dev); await U.setJSON(u.id, u); await dirPut(u); return json({ token: sign(u, f), user: pub(u) }); };
  // ограничение частоты по IP (проверка «есть ли аккаунт» и т. п.)
  const ip = () => String(req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?";
  const ipLimit = async (k, max, win) => { const key = "ip:" + k + ":" + sha(ip()).slice(0, 24), r = (await K.get(key, { type: "json" })) || { n: 0, t: Date.now() }; if (Date.now() - r.t > win) { r.n = 0; r.t = Date.now(); } r.n++; await K.setJSON(key, r); return r.n > max; };
  const byContact = async (c) => { const id = await X.get(ckey(c)); return id ? await U.get(id, { type: "json" }) : null; };
  const codeErr = (r) => r === "wait" ? err("wait", 429) : r === "mail_unavailable" ? err("mail_unavailable", 501) : err("mail_failed", 502);

  const EV = st("events");
  const evPub = (e, n) => ({ id: e.id, title: e.title, when: e.when, place: e.place, desc: e.desc, price: e.price, going: n });
  if (p[0] === "events" && p[1] === "public" && p[2] && m === "GET") {
    const e = await EV.get("e:" + p[2], { type: "json" });
    if (!e) return err("notfound", 404);
    return json({ event: evPub(e, (await list(EV, "g:" + e.id + ":")).length) });
  }
  if (p[0] === "config" && m === "GET") return json({ google: process.env.GOOGLE_CLIENT_ID || null, sms: smsOn(), firebase: fbCfg() });
  if (p[0] === "auth" && p[1] === "sms" && p[2] === "verify" && m === "POST") {
    if (!smsOn()) return err("sms_unavailable", 501);
    const ph = await fbPhone(String(b.idToken || "").slice(0, 4096));
    if (!ph) return err("code", 401);
    const dg = ph.replace(/\D/g, "");
    if (dg.length < 8 || dg.length > 15) return err("phone");
    const phone = "+" + dg;
    if (await X.get(ckey(phone))) return err("exists", 409);
    return json({ ticket: signObj({ k: "t", c: phone, g: 0 }, 30 * 60000), phone });
  }
  if (p[0] === "auth" && p[1] === "check" && m === "POST") {
    if (await ipLimit("chk", 30, 15 * 60000)) return err("wait", 429);
    const c = clip(b.contact, 80);
    if (!validContact(c)) return err("contact");
    /* pw:false — аккаунт создан через Google/Telegram и пароля нет: клиент сразу шлёт код на почту вместо поля пароля */
    const cu = await byContact(c);
    return json(cu ? { exists: true, pw: !!cu.pw } : { exists: false });
  }
  if (p[0] === "auth" && p[1] === "code" && m === "POST") {
    const email = clip(b.email, 80).toLowerCase();
    if (!isMail(email) || !validContact(email)) return err("contact");
    // не больше 30 писем с кодом в час с одного IP (защита от рассылки кодов на чужие адреса и от исчерпания лимита Gmail;
    // 30 — с запасом для общего Wi-Fi в университете/на встрече)
    if (await ipLimit("code", 30, 3600000)) return err("wait", 429);
    const exists = !!(await X.get(ckey(email)));
    if (b.purpose === "reg" && exists) return err("exists", 409);
    if (b.purpose === "login" && !exists) return json({ ok: true });
    const r = await sendCode(email);
    return r === "ok" ? json({ ok: true }) : codeErr(r);
  }
  if (p[0] === "auth" && p[1] === "verify" && m === "POST") {
    const email = clip(b.email, 80).toLowerCase();
    if (await ipLimit("vfy", 60, 15 * 60000)) return err("wait", 429);
    if (await X.get(ckey(email))) return err("exists", 409);
    if (!(await checkCode(email, b.code))) return err("code", 401);
    return json({ ticket: signObj({ k: "t", c: email, g: 0 }, 30 * 60000) });
  }
  if (p[0] === "auth" && p[1] === "google" && m === "POST") {
    const g = await googleVerify(String(b.credential || ""));
    if (!g) return err("google", 401);
    const u = await byContact(g.email);
    if (u) return issue(u, b.device);
    return json({ ticket: signObj({ k: "t", c: g.email, g: 1 }, 30 * 60000), name: g.name });
  }
  if (p[0] === "auth" && p[1] === "telegram" && m === "POST") {
    const g = tgVerify(b.initData);
    if (g === "unavailable") return err("tg_unavailable", 501);
    if (!g) return err("telegram", 401);
    const u = await byContact("tg:" + g.id);
    if (u) return issue(u, b.device);
    return json({ ticket: signObj({ k: "t", c: "tg:" + g.id, g: 1 }, 30 * 60000), name: g.name });
  }
  if (p[0] === "register" && m === "POST") {
    const name = clip(b.name, 40), role = clip(b.role, 30) || "Другое";
    let contact, viaGoogle = false;
    if (b.ticket) { const t = verifyObj(b.ticket); if (!t || t.k !== "t") return err("ticket", 401); contact = t.c; viaGoogle = !!t.g; }
    else { contact = clip(b.contact, 80); if (isMail(contact) || /^\s*tg:/i.test(contact) || !validContact(contact)) return err("contact"); return err(smsOn() ? "sms_required" : "phone_closed", 403); }
    if (!name) return err("name");
    if (!viaGoogle && String(b.password || "").length < 8) return err("password");
    const k = ckey(contact);
    if (await X.get(k)) return err("exists", 409);
    const id = rid(), salt = rid();
    const u = { id, name, contact, role, about: "", photo: null, pro: null, ts: Date.now(), devs: [] };
    if (b.gender === "m" || b.gender === "f") u.gender = b.gender;
    { const y = Number(b.byear), ny = new Date().getFullYear(); if (Number.isInteger(y) && y >= ny - 100 && y <= ny - 10) u.byear = y; }
    if (b.password) { u.salt = salt; u.pw = hash(String(b.password), salt); }
    // приглашение друга: ссылка #r=<id пригласившего> → +1 проект пригласившему (без Pro)
    let refBy = null;
    // защита от накрутки: +1 не даётся, если новый аккаунт создан с устройства пригласившего или с устройства, с которого уже регистрировали приглашённого
    if (b.ref && /^[A-Za-z0-9_-]{4,40}$/.test(String(b.ref))) {
      const ru = await U.get(String(b.ref), { type: "json" }), dh = b.device ? sha(String(b.device)) : "";
      // та же почта под другим видом (имя+1@gmail.com, и.мя@gmail.com) засчитывается только один раз
      const mailBase = (c) => { const mm = /^([^@+]+)(?:\+[^@]*)?@(.+)$/.exec(String(c || "").toLowerCase()); return mm ? (/^(gmail|googlemail)\.com$/.test(mm[2]) ? mm[1].replace(/\./g, "") + "@gmail.com" : mm[1] + "@" + mm[2]) : ""; };
      const mbase = mailBase(contact), mh = mbase ? "rml:" + sha(mbase) : "";
      if (ru && ru.id !== id) {
        if (dh && !(ru.devs || []).includes(dh) && !(await K.get("rdv:" + dh)) && !(mh && ((await K.get(mh)) || mbase === mailBase(ru.contact)))) { refBy = ru.id; u.ref = ru.id; await K.set("rdv:" + dh, id); if (mh) await K.set(mh, id); }
        else { u.refx = ru.id; await K.set("refx:" + ru.id + ":" + id, String(Date.now())); } // не засчитано: то же устройство — админ видит отдельно
      }
    }
    await X.set(k, id);
    const res = await issue(u, b.device);
    if (refBy && res.status === 200) { await K.set("ref:" + refBy + ":" + id, String(Date.now())); const r2 = await U.get(refBy, { type: "json" }); if (r2) { r2.refn = (r2.refn || 0) + 1; await U.setJSON(r2.id, r2); } await notify(refBy, "refok", { n: name }); }
    return res;
  }
  if (p[0] === "login" && p[1] === "code" && m === "POST") {
    const email = clip(b.email, 80).toLowerCase();
    if (await lock(email)) return err("locked", 429);
    const u = await byContact(email);
    if (!u || !(await checkCode(email, b.code))) { await lock(email, false); return err("code", 401); }
    await lock(email, true);
    return issue(u, b.device, true);
  }
  if (p[0] === "login" && m === "POST") {
    const c = clip(b.contact, 80), k = ckey(c);
    if (await lock(k)) return err("locked", 429);
    const u = await byContact(c);
    if (!u || !u.pw || !safeEq(hash(String(b.password || ""), u.salt), u.pw)) { await lock(k, false); return err("credentials", 401); }
    if (isMail(u.contact) && p[1] !== "verify" && !(u.devs || []).includes(sha(b.device || ""))) {
      const r = await sendCode(u.contact.toLowerCase());
      return r === "ok" || r === "wait" ? err("verify", 403) : codeErr(r);
    }
    if (p[1] === "verify" && isMail(u.contact) && !(u.devs || []).includes(sha(b.device || ""))) {
      if (!(await checkCode(u.contact.toLowerCase(), b.code))) { await lock(k, false); return err("code", 401); }
    }
    await lock(k, true);
    return issue(u, b.device);
  }

  const tk = verify((req.headers.get("authorization") || "").replace(/^Bearer /, ""));
  const me = tk && (await U.get(tk.u, { type: "json" }));
  if (!me || (tk.v || 0) !== (me.tv || 0)) return err("auth", 401);
  const freshCode = !!(tk.f && Date.now() - tk.f < 15 * 60000);
  { const bi = !isPlat(me) && banInfo(me); if (bi) return banErr(bi); }
  const myLim = !isPlat(me) && limInfo(me);
  // обновить проект «точечно»: свежая копия читается прямо перед записью, правки создателя не затираются
  const patchS = async (sid, fn) => { const x = await S.get(sid, { type: "json" }); if (!x) return null; fn(x); await S.setJSON(sid, x); return x; };
  // лимит загрузок: не больше 150 МБ в сутки на человека (было 60; подняли под видео до 50 МБ); файлы, которые так и не прикрепили, удаляются через 2 часа
  const upClean = async (all) => {
    const key = "upq:" + me.id, q = (await K.get(key, { type: "json" })) || [], keep = [];
    for (const it of q) {
      if (!all && Date.now() - it.ts < 2 * 3600000) { keep.push(it); continue; }
      if (it.k === "pay") { const mt = await M.get("qm/" + it.id, { type: "json" }); if (mt && !mt.sid) { await M.delete("qb/" + it.id); await M.delete("qm/" + it.id); } }
      else { const mt = await M.get("m/" + it.id, { type: "json" }); if (mt && !mt.used) await delFile(it.id, mt); }
    }
    if (all) await K.delete(key); else await K.setJSON(key, keep.slice(-200));
  };
  const upAllow = async (bytes) => {
    if (isPlat(me)) return true;
    const key = "upd:" + me.id + ":" + new Date().toISOString().slice(0, 10), used = Number(await K.get(key)) || 0;
    if (used + bytes > 150 * 1024 * 1024) return false;
    await K.set(key, String(used + bytes)); return true;
  };
  const upTrack = async (id, k) => { await upClean(false); const key = "upq:" + me.id, q = (await K.get(key, { type: "json" })) || []; q.push({ id, k, ts: Date.now() }); await K.setJSON(key, q.slice(-200)); };
  // суточный счётчик действий одного человека (жалобы и т.п.): true — лимит исчерпан
  // «был(а) в сети»: кто скрыл своё время (hideLs), у того другие видят только «недавно» (-1, если заходил за 3 дня) или ничего (0);
  // как в Telegram — кто скрыл своё, тот не видит и чужое
  const lsOut = (t, raw) => { raw = Number(raw) || 0; if (!(t && t.hideLs) && !me.hideLs) return raw; return raw && Date.now() - raw < 3 * 86400000 ? -1 : 0; };
  const dayCap = async (k, max) => { const dk = "cap:" + k + ":" + me.id + ":" + new Date().toISOString().slice(0, 10), n = Number(await K.get(dk)) || 0; if (n >= max) return true; await K.set(dk, String(n + 1)); return false; };
  // загрузка файла в чат (группа/личный). Большое видео (до 50 МБ) телефон шлёт частями до 4 МБ:
  // часть 0 хранится как "b/<id>" (как раньше), часть i — "b/<id>.<i>"; в meta — parts. Получатель скачивает части и собирает.
  const chatUpload = async (scope) => {
    const buf = Buffer.from(String(b.data || ""), "base64");
    if (!buf.length || buf.length > 4 * 1024 * 1024) return err("size", 413);
    if (b.id) {
      const id = String(b.id), mt = await M.get("m/" + id, { type: "json" }), i = Math.floor(Number(b.part));
      if (!mt || mt.sid !== scope || mt.up !== me.id || mt.used || !(i >= 1 && i < (mt.parts || 1))) return err("part");
      if (!(await upAllow(buf.length))) return err("quota", 429);
      await M.set("b/" + id + "." + i, buf);
      return json({ ok: true, id, part: i });
    }
    const parts = Math.max(1, Math.min(20, Math.floor(Number(b.parts) || 1)));
    const size = parts > 1 ? Math.floor(Number(b.size) || 0) : buf.length;
    if (parts > 1 && (size > 50 * 1024 * 1024 || size < buf.length)) return err("size", 413);
    if (!(await upAllow(buf.length))) return err("quota", 429);
    const name = clip(b.name, 100) || "file", type = MEDIA_OK.includes(b.type) ? b.type : "application/octet-stream", id = rid();
    await M.set("b/" + id, buf);
    await M.setJSON("m/" + id, { sid: scope, name, type, size, parts, up: me.id });
    await upTrack(id, "chat");
    return json({ id, name, type, size, parts });
  };
  // все ли части большого файла на месте (перед отправкой сообщения)
  const partsOk = async (id, mt) => { const n = mt.parts || 1; if (n < 2) return true; const ks = await keysOf(M, "b/" + id + "."); return ks.length >= n - 1; };
  const delFile = async (id, mt) => { const n = (mt && mt.parts) || 1; await M.delete("b/" + id); for (let i = 1; i < n; i++) await M.delete("b/" + id + "." + i); await M.delete("m/" + id); };
  const sendPart = async (id, mt) => {
    const n = mt.parts || 1, i = Math.max(0, Math.min(n - 1, Math.floor(Number(new URL(req.url).searchParams.get("part")) || 0)));
    const data = await M.get("b/" + id + (i ? "." + i : ""), { type: "arrayBuffer" });
    if (!data) return err("notfound", 404);
    const inline = mt.type.startsWith("image/") || mt.type.startsWith("video/");
    return new Response(data, { headers: { "content-type": n > 1 ? "application/octet-stream" : mt.type, "content-disposition": (inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(mt.name), "x-content-type-options": "nosniff", "cache-control": "private, max-age=86400", "x-parts": String(n) } });
  };

  // закреплённые проекты в профиле (Pro): до 3 своих стартапов, порядок = порядок в массиве
  if (p[0] === "me" && p[1] === "orig" && m === "GET") {
    const data = me.orig ? await M.get("uo/" + me.id, { type: "arrayBuffer" }) : null;
    if (!data) return err("notfound", 404);
    return new Response(data, { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  }
  // один запрос вместо восьми: всё, что приложение обновляет раз в 8 секунд (меньше запусков функции = меньше расход кредитов Netlify)
  if (p[0] === "sync" && m === "GET" && !req.headers.get("x-ku-sync")) {
    // «в сети»: отметка последнего появления (пишем не чаще раза в минуту, отдельно от профиля — чтобы не затирать его правки)
    const lsNow = Date.now(), lsOld = Number(await K.get("ls:" + me.id)) || 0;
    if (lsNow - lsOld > 60000) await K.set("ls:" + me.id, String(lsNow));
    const base = new URL(req.url).origin, hd = new Headers(req.headers); hd.set("x-ku-sync", "1");
    const paths = ["startups", "joins", "chats", "requests", "investments/pending", "me?lite=1", "notifs", "events"];
    const r = await Promise.all(paths.map(async (x) => { try { const rs = await route(new Request(base + "/api/" + x, { headers: hd })); return [rs.status, await rs.json().catch(() => null)]; } catch { return [500, null]; } }));
    return json({ r });
  }
  if (p[0] === "me" && p[1] === "password" && m === "PUT") {
    const nw = String(b.password || "");
    if (nw.length < 8 || nw.length > 200) return err("password");
    if (me.pw && !freshCode) {
      if (await lock("pw:" + me.id)) return err("locked", 429);
      // забыли пароль: вместо старого пароля — код из письма (POST /me/pwcode)
      if (b.code) { if (!isMail(me.contact) || !(await checkCode(String(me.contact).toLowerCase(), b.code))) { await lock("pw:" + me.id, false); return err("code", 401); } }
      else
      if (!safeEq(hash(String(b.old || ""), me.salt), me.pw)) { await lock("pw:" + me.id, false); return err("old", 401); }
    }
    me.salt = rid(); me.pw = hash(nw, me.salt);
    me.tv = (me.tv || 0) + 1; // остальные устройства выходят
    await U.setJSON(me.id, me);
    return json({ token: sign(me), user: pub(me) });
  }
  if (p[0] === "me" && p[1] === "pwcode" && m === "POST") {
    if (!isMail(me.contact)) return err("contact");
    const st = await sendCode(String(me.contact).toLowerCase());
    if (st === "wait") return err("wait", 429);
    if (st !== "ok") return err(st, st === "mail_unavailable" ? 501 : 502);
    return json({ ok: true });
  }
  // запрос галочки «Проверенный профиль»: только при полностью заполненном профиле, не чаще раза в сутки
  if (p[0] === "me" && p[1] === "verifyreq" && m === "POST") {
    if (me.verified) return err("already", 409);
    if (!(me.thumb || me.photo) || !me.uname || !String(me.about || "").trim() || !(me.links || []).filter(Boolean).length) return err("incomplete");
    if (me.vreq && Date.now() - me.vreq < DAY) return err("wait", 429);
    me.vreq = Date.now(); await U.setJSON(me.id, me);
    const txt = "Запрос на галочку «Проверенный профиль»: " + me.name + (me.uname ? " (@" + me.uname + ")" : "") + ". Профиль: https://kurulush.netlify.app/#u=" + me.id;
    for (const c of String(process.env.ADMIN_CONTACTS || "").split(",").map((x) => x.trim()).filter(Boolean)) {
      const a = await byContact(c);
      if (a) await notify(a.id, "vreq", { n: me.name, uid: me.id }, isMail(c) ? txt : null);
    }
    return json({ ok: true, vreq: me.vreq });
  }
  if (p[0] === "me" && p[1] === "logoutall" && m === "POST") {
    me.tv = (me.tv || 0) + 1; me.devs = []; await U.setJSON(me.id, me);
    return json({ token: sign(me) });
  }
  if (p[0] === "me" && p[1] === "pins" && m === "PUT") {
    if (!hasPro(me)) return err("pro_required", 402);
    const mine = new Set((await list(S, "")).filter((x) => x.v.own === me.id).map((x) => x.v.id));
    me.pins = [...new Set((Array.isArray(b.pins) ? b.pins : []).map(String))].filter((x) => mine.has(x)).slice(0, 3);
    await U.setJSON(me.id, me);
    return json({ pins: me.pins });
  }
  if (p[0] === "me") {
    // ?lite=1 — без большого фото профиля (для опроса раз в 8 с; фото есть в первом запросе и на вкладке профиля)
    if (m === "GET") return json({ admin: isPlat(me), user: new URL(req.url).searchParams.get("lite") ? { ...pub(me), photo: undefined } : pub(me), pwReset: freshCode, refs: me.refn || 0, followers: (await keysOf(F, "f:" + me.id + ":")).length, following: (await keysOf(F, "g:" + me.id + ":")).length });
    if (m === "PUT") {
      if (b.name !== undefined) { const nn = clip(b.name, 40); if (nn) me.name = nn; }
      if (b.uname !== undefined) {
        const un = String(b.uname || "").trim().replace(/^@/, "").toLowerCase();
        if (un !== (me.uname || "")) {
          if (un && !UN_RE.test(un)) return err("uname_bad", 400);
          if (un && (await UN.get(un))) return err("uname_taken", 409);
          if (me.uname) await UN.delete(me.uname);
          if (un) await UN.set(un, me.id);
          me.uname = un || null;
        }
      }
      if (b.role !== undefined && clip(b.role, 30)) me.role = clip(b.role, 30);
      if (b.gender === "m" || b.gender === "f") me.gender = b.gender;
      if (b.byear !== undefined) { const y = Number(b.byear), ny = new Date().getFullYear(); if (Number.isInteger(y) && y >= ny - 100 && y <= ny - 10) me.byear = y; }
      if (b.about !== undefined) me.about = clip(b.about, 300);
      if (b.hideLs !== undefined) me.hideLs = !!b.hideLs;
      if (b.photo !== undefined) { me.photo = okImg(b.photo, 150000); me.thumb = me.photo ? okImg(b.thumb, 12000) : null; }
      // оригинал фото профиля (для повторного редактирования): хранится отдельно, видит только владелец
      if (b.photo !== undefined && !me.photo) { await M.delete("uo/" + me.id); me.orig = false; }
      else if (me.photo && b.orig) { const ob = Buffer.from(String(b.orig), "base64"); if (ob.length && ob.length <= 3 * 1024 * 1024) { await M.set("uo/" + me.id, ob); me.orig = true; } }
      if (b.links !== undefined) me.links = (Array.isArray(b.links) ? b.links : []).slice(0, 3).map(cleanUrl).filter(Boolean);
      await U.setJSON(me.id, me);
      await dirPut(me);
      for (const { v } of await list(S, "")) if (v.own === me.id) { v.by = me.name; v.ph = me.thumb || null; await S.setJSON(v.id, v); }
      return json({ user: pub(me) });
    }
    if (m === "DELETE") {
      for (const { v } of await list(S, "")) if (v.own === me.id) await delStartup(v.id);
      for (const { key } of await list(J, "u:" + me.id + ":")) { const sid = key.split(":")[2]; await leave(sid, me.id); }
      for (const { key } of await list(I, me.id + ":")) await I.delete(key);
      for (const { key } of await list(F, "g:" + me.id + ":")) { await F.delete(key); await F.delete("f:" + key.split(":")[2] + ":" + me.id); }
      for (const { key } of await list(F, "f:" + me.id + ":")) { await F.delete(key); await F.delete("g:" + key.split(":")[2] + ":" + me.id); }
      await M.delete("uo/" + me.id);
      if (me.ref) { await K.delete("ref:" + me.ref + ":" + me.id); const r2 = await U.get(me.ref, { type: "json" }); if (r2 && r2.refn > 0) { r2.refn--; await U.setJSON(r2.id, r2); } }
      if (me.refx) await K.delete("refx:" + me.refx + ":" + me.id);
      for (const k of [...(await keysOf(K, "ref:" + me.id + ":")), ...(await keysOf(K, "refx:" + me.id + ":"))]) await K.delete(k);
      for (const k of await keysOf(NT, me.id + ":")) await NT.delete(k);
      await upClean(true);
      await X.delete(ckey(me.contact)); if (me.uname) await UN.delete(me.uname); await K.delete("ls:" + me.id); await dirDel(me.id); await U.delete(me.id);
      return json({ ok: true });
    }
  }

  async function delStartup(sid) {
    for (const { key } of await list(J, "s:" + sid + ":")) { const u = key.split(":")[2]; await J.delete(key); await J.delete("u:" + u + ":" + sid); }
    const s0 = await S.get(sid, { type: "json" });
    for (const mm of (s0 && s0.media) || []) { await M.delete("pb/" + mm.id); await M.delete("pm/" + mm.id); }
    for (const x of (s0 && s0.pay) || []) if (x.img) { await M.delete("qb/" + x.img); await M.delete("qm/" + x.img); }
    await S.delete(sid);
    // чат проекта с файлами, приглашения, аналитика (личные переписки с создателем остаются — их видят только двое)
    await Promise.all((await list(C, "g:" + sid + ":")).map(async ({ key, v }) => { if (v.att) await delFile(v.att.id, v.att); await C.delete(key); }));
    await Promise.all([...(await keysOf(AN, "v:" + sid + ":")), ...(await keysOf(AN, "u:" + sid + ":")), "pc:" + sid, "fix1:" + sid].map((k) => AN.delete(k)));
    await Promise.all((await list(INV, "")).filter((x) => x.v.sid === sid).map((x) => INV.delete(x.key)));
  }
  async function leave(sid, u) {
    const rec = await J.get("u:" + u + ":" + sid, { type: "json" });
    if (!rec) return;
    await J.delete("u:" + u + ":" + sid); await J.delete("s:" + sid + ":" + u);
    if (rec.st === "ok") await patchS(sid, (s) => { s.members = Math.max(0, (s.members || 1) - 1); });
  }


  if (p[0] === "joins" && m === "GET") {
    const rows = (await list(J, "u:" + me.id + ":")).map((x) => ({ sid: x.key.split(":")[2], st: x.v.st }));
    const by = (st) => rows.filter((r) => r.st === st).map((r) => r.sid);
    return json({ ids: by("ok"), pending: by("pending"), rejected: by("no") });
  }
  if (p[0] === "requests" && m === "GET") {
    const out = [];
    await Promise.all((await list(S, "")).filter(({ v: s }) => s.own === me.id).map(async ({ v: s }) => {
      await Promise.all((await list(J, "s:" + s.id + ":")).filter(({ v }) => v.st === "pending").map(async ({ key, v }) => {
        const u = await U.get(key.split(":")[2], { type: "json" });
        if (u) out.push({ sid: s.id, title: s.title, uid: u.id, name: u.name, role: u.role, about: u.about || "", photo: u.thumb || null, ts: v.ts });
      }));
    }));
    return json({ requests: out.sort((a, b) => b.ts - a.ts) });
  }

  const memberSet = async () => new Set((await list(J, "u:" + me.id + ":")).filter((x) => x.v.st === "ok").map((x) => x.key.split(":")[2]));
  // реквизиты: {t, v, img?}; наличные можно без текста; картинка — заранее загруженная через POST /payimg
  const cleanPay = async (arr, sid, old) => {
    const out = [];
    for (const x of (Array.isArray(arr) ? arr : []).slice(0, 4)) {
      const t0 = PAYT.includes(x && x.t) ? x.t : "other", v = clip(x && x.v, 150);
      let img = null;
      if (x && x.img) {
        const meta = await M.get("qm/" + String(x.img), { type: "json" });
        if (meta && meta.own === me.id && (!meta.sid || meta.sid === sid)) { img = String(x.img); if (meta.sid !== sid) await M.setJSON("qm/" + img, { ...meta, sid }); }
      }
      if (v || img || t0 === "cash") out.push(img ? { t: t0, v, img } : { t: t0, v });
    }
    for (const o of old || []) if (o.img && !out.some((x) => x.img === o.img)) { await M.delete("qb/" + o.img); await M.delete("qm/" + o.img); }
    return out;
  };
  const viewS = (s, mem) => {
    const s1 = { ...s, ph: okImg(s.ph), logo: okImg(s.logo) };
    const ins = s.own === me.id || mem.has(s.id);
    // «скрытое описание»: полное описание видят только создатель, принятые участники и администратор платформы
    const hid = !!s.priv && !ins && !isPlat(me);
    const base = ins ? { ...s1, hasPay: !!(s.pay && s.pay.length) } : { ...s1, pay: undefined, chat: undefined, hasPay: !!(s.pay && s.pay.length), full: hid ? undefined : s1.full, locked: hid || undefined };
    return { ...base, invs: (s.invs || []).filter((e) => s.own === me.id || e.uid === me.id || e.st === "confirmed") };
  };
  // bp = у автора есть Pro (для значка в ленте)
  const withBp = async (arr) => { const ids = [...new Set(arr.map((x) => x.own))], pro = {}; await Promise.all(ids.map(async (id) => { const u = await U.get(id, { type: "json" }); pro[id] = !!(u && hasPro(u)); })); return arr.map((x) => ({ ...x, bp: pro[x.own] })); };
  // показы/переходы рекламы хранятся отдельно (AN "pc:<sid>") и прибавляются к старым значениям
  const withPC = async (arr) => Promise.all(arr.map(async (x) => { if (!x.promo) return x; const pc = (await AN.get("pc:" + x.id, { type: "json" })) || {}; return { ...x, promo: { ...x.promo, views: (x.promo.views || 0) + (pc.views || 0), clicks: (x.promo.clicks || 0) + (pc.clicks || 0) } }; }));
  const defChat = () => ({ desc: "", photo: null, perm: { info: false, pin: false, media: true }, slow: 0, pins: [], admins: [] });

  if (p[0] === "investments" && p[1] === "pending" && m === "GET") {
    const out = [];
    for (const { v } of await list(S, "")) for (const e of v.invs || []) if (e.uid === me.id && e.st === "pending") out.push({ sid: v.id, title: v.title, by: v.by, ...e });
    return json({ pending: out });
  }
  if (p[0] === "pay" && p[1] === "info") {
    const stt = (await PAY.get("s:main", { type: "json" })) || {};
    // реквизиты для оплаты Pro/продвижения: карта, номер телефона (MBank/O!Bank), платёжные ссылки банков, криптокошелёк USDT
    const payOut = () => ({ card: stt.card || "", rate: stt.rate || 0, hasQr: !!stt.qr, phone: stt.phone || "", mb: stt.mb || "", ob: stt.ob || "", crypto: stt.caddr ? { addr: stt.caddr, net: stt.cnet || "TRC20" } : null });
    const httpsOnly = (v) => { const s = String(v || "").trim().slice(0, 400); return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : ""; };
    if (m === "GET") return json(payOut());
    if (m === "PUT") {
      if (!isPlat(me)) return err("forbidden", 403);
      if (b.card !== undefined) stt.card = clip(b.card, 500);
      if (b.rate !== undefined) { const r = Number(b.rate); stt.rate = r > 0 && r <= 1000 ? r : 0; }
      if (b.phone !== undefined) stt.phone = String(b.phone || "").replace(/[^\d+ ()-]/g, "").slice(0, 25);
      if (b.mb !== undefined) stt.mb = httpsOnly(b.mb);
      if (b.ob !== undefined) stt.ob = httpsOnly(b.ob);
      if (b.caddr !== undefined) stt.caddr = String(b.caddr || "").replace(/[^A-Za-z0-9:_-]/g, "").slice(0, 120);
      if (b.cnet !== undefined) stt.cnet = ["TRC20", "TON", "BEP20", "ERC20"].includes(b.cnet) ? b.cnet : "TRC20";
      await PAY.setJSON("s:main", stt);
      return json(payOut());
    }
  }
  if (p[0] === "pay" && p[1] === "qr") {
    const stt = (await PAY.get("s:main", { type: "json" })) || {};
    if (m === "GET") {
      if (!stt.qr) return err("notfound", 404);
      const meta = await M.get("pm/" + stt.qr, { type: "json" }), data = await M.get("pb/" + stt.qr, { type: "arrayBuffer" });
      if (!meta || !data) return err("notfound", 404);
      return new Response(data, { headers: { "content-type": meta.type, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" } });
    }
    if (m === "POST") {
      if (!isPlat(me)) return err("forbidden", 403);
      const type = ["image/jpeg", "image/png", "image/webp"].includes(b.type) ? b.type : null, buf = Buffer.from(String(b.data || ""), "base64");
      if (!type || !buf.length || buf.length > 1.5 * 1024 * 1024) return err("file", 400);
      const id = rid(); await M.set("pb/" + id, buf); await M.setJSON("pm/" + id, { sid: "pay", type });
      stt.qr = id; await PAY.setJSON("s:main", stt);
      return json({ hasQr: true });
    }
  }
  if (p[0] === "payments") {
    if (m === "POST" && !p[1]) {
      const kind = b.kind === "pro" ? "pro" : b.kind === "promo" ? "promo" : null;
      if (!kind) return err("kind");
      let plan = null, sid2 = null, idx = null;
      if (kind === "pro") { plan = b.plan === "year" ? "year" : b.plan === "month" ? "month" : null; if (!plan) return err("plan"); }
      else {
        idx = Number(b.i); sid2 = String(b.sid || "");
        const s2 = await S.get(sid2 || "x", { type: "json" });
        if (!PROMO[idx] || !s2 || s2.own !== me.id) return err("promo");
      }
      const method = ["qr", "card", "crypto"].includes(b.method) ? b.method : null;
      if (!method) return err("method");
      // крипта: без хеша транзакции админ не сможет найти перевод
      if (method === "crypto" && String(b.comment || "").trim().length < 10) return err("tx");
      if ((await list(PAY, "p:")).filter((x) => x.v.uid === me.id && x.v.st === "pending").length >= 5) return err("limit", 429);
      let receipt = null;
      if (b.receipt) {
        const buf = Buffer.from(String(b.receipt), "base64");
        if (!buf.length || buf.length > 1.5 * 1024 * 1024) return err("receipt", 413);
        receipt = rid(); await M.set("pb/" + receipt, buf); await M.setJSON("pm/" + receipt, { sid: "pay", type: "image/jpeg" });
      }
      const pay = { id: rid(), uid: me.id, kind, plan, sid: sid2, i: idx, amount: priceOf(kind, plan, idx, hasPro(me)), method, comment: clip(b.comment, 200), receipt, st: "pending", ts: Date.now() };
      await PAY.setJSON("p:" + String(pay.ts).padStart(13, "0") + ":" + pay.id, pay);
      return json({ payment: { ...pay, receipt: !!receipt } });
    }
    // досрочная отмена Pro / продвижения: возврат за неиспользованные дни (деньги переводит админ вручную)
    if (p[1] === "cancel" && (m === "GET" || m === "POST")) {
      const q = m === "GET" ? Object.fromEntries(new URL(req.url).searchParams) : b;
      const kind = q.kind === "pro" ? "pro" : q.kind === "promo" ? "promo" : null;
      if (!kind) return err("kind");
      let until = 0, s5 = null;
      if (kind === "pro") { if (!hasPro(me)) return err("nothing", 409); until = me.proUntil || 0; }
      else { s5 = await S.get(String(q.sid || "x"), { type: "json" }); if (!s5 || s5.own !== me.id) return err("notfound", 404); if (!s5.promo || s5.promo.until <= Date.now()) return err("nothing", 409); until = s5.promo.until; }
      const recs = (await list(PAY, "p:")).filter((x) => x.v.uid === me.id && x.v.st === "approved" && x.v.kind === kind && !x.v.rf && (kind === "pro" || x.v.sid === s5.id)).sort((a, c) => (c.v.at || c.v.ts) - (a.v.at || a.v.ts));
      let left = Math.max(0, until - Date.now()), amount = 0; const used = [];
      for (const r of recs) {
        if (left <= 0) break;
        const len = (kind === "pro" ? (r.v.plan === "year" ? 365 : 30) : (PROMO[r.v.i] || [30])[0]) * DAY, cov = Math.min(left, len);
        amount += (Number(r.v.amount) || 0) * cov / len; left -= cov; used.push(r);
      }
      amount = Math.floor(amount * 100) / 100;
      const days = Math.ceil(Math.max(0, until - Date.now()) / DAY);
      if (m === "GET") return json({ amount, days, until });
      const to = clip(b.to, 200);
      if (amount > 0 && !String(to || "").trim()) return err("to");
      if (kind === "pro") { me.pro = null; me.proUntil = null; await U.setJSON(me.id, me); }
      else await patchS(s5.id, (x) => { if (x.promo) x.promo.until = Date.now(); });
      let rf = null;
      if (amount > 0) {
        rf = { id: rid(), uid: me.id, kind, sid: s5 ? s5.id : null, title: s5 ? s5.title : "", amount, days, to, pays: used.map((r) => r.v.id), st: "requested", ts: Date.now() };
        await PAY.setJSON("r:" + String(rf.ts).padStart(13, "0") + ":" + rf.id, rf);
        for (const r of used) { r.v.rf = rf.id; await PAY.setJSON(r.key, r.v); }
        const txt = "Запрос на возврат $" + amount + ": " + me.name + " отменил(а) " + (kind === "pro" ? "Pro" : "продвижение «" + rf.title + "»") + ". Откройте Настройки → Платежи и реквизиты.";
        for (const c of String(process.env.ADMIN_CONTACTS || "").split(",").map((x) => x.trim()).filter(Boolean)) {
          const a = await byContact(c);
          if (a) await notify(a.id, "rfreq", { n: me.name, a: "$" + amount }, isMail(c) ? txt : null);
        }
      }
      return json({ ok: true, refund: rf });
    }
    // админ отметил, что деньги за отмену возвращены
    if (p[1] === "refund" && p[2] && m === "POST") {
      if (!isPlat(me)) return err("forbidden", 403);
      const rec = (await list(PAY, "r:")).find((x) => x.v.id === p[2]);
      if (!rec) return err("notfound", 404);
      if (rec.v.st !== "requested") return err("done", 409);
      rec.v.st = "done"; rec.v.by = me.id; rec.v.at = Date.now(); rec.v.note = clip(b.note, 200);
      await PAY.setJSON(rec.key, rec.v);
      await notify(rec.v.uid, "rfok", { a: "$" + rec.v.amount }, "Возврат $" + rec.v.amount + " отправлен на указанные вами реквизиты.");
      return json({ ok: true });
    }
    if (m === "GET" && p[1] === "mine") {
      const rows = (await list(PAY, "p:")).map((x) => x.v).filter((x) => x.uid === me.id).sort((a, b) => b.ts - a.ts).slice(0, 50);
      const rfs = (await list(PAY, "r:")).map((x) => x.v).filter((x) => x.uid === me.id).sort((a, b) => b.ts - a.ts).slice(0, 20);
      return json({ payments: rows.map((x) => ({ ...x, receipt: !!x.receipt })), refunds: rfs });
    }
    if (m === "GET" && !p[1]) {
      if (!isPlat(me)) return err("forbidden", 403);
      const rows = (await list(PAY, "p:")).map((x) => x.v).sort((a, b) => b.ts - a.ts).slice(0, 100), out = [];
      for (const r of rows) { const u = await U.get(r.uid, { type: "json" }); let title = ""; if (r.sid) { const s3 = await S.get(r.sid, { type: "json" }); title = s3 ? s3.title : ""; } out.push({ ...r, receipt: !!r.receipt, user: u ? lite(u) : { name: "удалён" }, title }); }
      const rfs = [];
      for (const r of (await list(PAY, "r:")).map((x) => x.v).sort((a, b) => b.ts - a.ts).slice(0, 50)) { const u = await U.get(r.uid, { type: "json" }); rfs.push({ ...r, user: u ? lite(u) : { name: "удалён" } }); }
      return json({ payments: out, refunds: rfs });
    }
    if (m === "GET" && p[1] && p[2] === "receipt") {
      const row = (await list(PAY, "p:")).map((x) => x.v).find((x) => x.id === p[1]);
      if (!row || !row.receipt || (row.uid !== me.id && !isPlat(me))) return err("notfound", 404);
      const meta = await M.get("pm/" + row.receipt, { type: "json" }), data = await M.get("pb/" + row.receipt, { type: "arrayBuffer" });
      if (!meta || !data) return err("notfound", 404);
      return new Response(data, { headers: { "content-type": meta.type, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" } });
    }
    if (m === "POST" && p[1] && (p[2] === "approve" || p[2] === "reject")) {
      if (!isPlat(me)) return err("forbidden", 403);
      const rec = (await list(PAY, "p:")).find((x) => x.v.id === p[1]);
      if (!rec) return err("notfound", 404);
      const row = rec.v;
      if (row.st !== "pending") return err("done", 409);
      if (p[2] === "approve") {
        if (row.kind === "pro") {
          const u = await U.get(row.uid, { type: "json" });
          if (!u) return err("notfound", 404);
          const from = hasPro(u) && u.proUntil ? u.proUntil : Date.now();
          u.pro = row.plan; u.proUntil = from + (row.plan === "year" ? 365 : 30) * DAY;
          await U.setJSON(u.id, u);
        } else {
          const s4 = await S.get(row.sid, { type: "json" }), o = PROMO[row.i];
          if (!s4 || !o) return err("notfound", 404);
          const start = s4.promo && s4.promo.until > Date.now() ? s4.promo.until : Date.now();
          s4.promo = { until: start + o[0] * DAY, views: s4.promo?.views || 0, clicks: s4.promo?.clicks || 0, price: row.amount };
          await S.setJSON(s4.id, s4);
        }
        row.st = "approved";
      } else { row.st = "rejected"; row.reason = clip(b.reason, 200); }
      row.by = me.id; row.at = Date.now();
      await notify(row.uid, row.st === "approved" ? "payok" : "payno", { a: row.kind === "pro" ? (row.plan === "year" ? "Pro на год" : "Pro на месяц") : "Продвижение", t: row.title || "" }, row.st === "approved" ? "Оплата подтверждена: " + (row.kind === "pro" ? "подписка Pro включена" : "продвижение включено") + "." : null);
      await PAY.setJSON(rec.key, row);
      return json({ ok: true });
    }
  }
  // приглашённые пользователем (для админа): имя, дата регистрации
  async function refList(uid, pre) { const out = []; for (const k of await keysOf(K, pre + uid + ":")) { const u = await U.get(k.split(":")[2], { type: "json" }); if (u) out.push({ ...lite(u), ts: u.ts || null }); } return out.sort((a, b) => (b.ts || 0) - (a.ts || 0)); }
  if (p[0] === "admin" && p[1] === "users" && m === "GET") {
    if (!isPlat(me)) return err("forbidden", 403);
    const f = String(new URL(req.url).searchParams.get("f") || "all"), now = Date.now(), days = { d1: 1, d7: 7, d30: 30 }[f];
    const all = (await list(U, "")).map((x) => x.v), sm = sameDev(all), nm = new Map(all.map((u) => [u.id, u.name]));
    let users = all;
    if (days) users = users.filter((u) => u.ts && now - u.ts <= days * DAY);
    else if (f === "pro") users = users.filter(hasPro);
    else if (f === "banned") users = users.filter((u) => banInfo(u));
    else if (f === "multi") users = users.filter((u) => (sm.get(u.id) || []).length);
    const rc = new Map(); for (const k of await keysOf(K, "ref:")) { const r = k.split(":")[1]; rc.set(r, (rc.get(r) || 0) + 1); }
    if (f === "refs") users = users.filter((u) => rc.get(u.id)).sort((a, b) => rc.get(b.id) - rc.get(a.id));
    else users.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const via = (u) => (String(u.contact || "").startsWith("tg:") ? "telegram" : isMail(u.contact) ? (u.pw ? "email" : "google") : "phone");
    return json({ users: users.slice(0, 500).map((u) => ({ ...lite(u), ts: u.ts || null, via: via(u), ban: banInfo(u), plat: isPlat(u), proInfo: hasPro(u) ? { plan: u.pro, until: u.proUntil || null } : null, same: (sm.get(u.id) || []).map((id) => nm.get(id) || "?"), refs: rc.get(u.id) || 0 })) });
  }
  if (p[0] === "admin" && p[1] === "stats" && m === "GET") {
    if (!isPlat(me)) return err("forbidden", 403);
    const now = Date.now(), users = (await list(U, "")).map((x) => x.v), sts = (await list(S, "")).map((x) => x.v), sm = sameDev(users);
    const since = (d) => users.filter((u) => u.ts && now - u.ts <= d * DAY).length;
    const pays = (await list(PAY, "p:")).map((x) => x.v), ok = pays.filter((x) => x.st === "approved");
    const buys = { approved: ok.length, pending: pays.filter((x) => x.st === "pending").length, sum: +ok.reduce((s, x) => s + (Number(x.amount) || 0), 0).toFixed(2), pro: ok.filter((x) => x.kind === "pro").length, promo: ok.filter((x) => x.kind === "promo").length, d30: ok.filter((x) => (x.at || x.ts) && now - (x.at || x.ts) <= 30 * DAY).length };
    { const rfs = (await list(PAY, "r:")).map((x) => x.v); buys.refunded = +rfs.filter((x) => x.st === "done").reduce((s, x) => s + (Number(x.amount) || 0), 0).toFixed(2); buys.rfwait = rfs.filter((x) => x.st === "requested").length; }
    return json({ users: users.length, d1: since(1), d7: since(7), d30: since(30), pro: users.filter(hasPro).length, banned: users.filter((u) => banInfo(u)).length, multi: users.filter((u) => (sm.get(u.id) || []).length).length, refs: (await keysOf(K, "ref:")).length, startups: sts.length, startups7: sts.filter((s) => s.ts && now - s.ts <= 7 * DAY).length, buys });
  }
  if (p[0] === "reports" && m === "GET") {
    if (!isPlat(me)) return err("forbidden", 403);
    const rows = (await list(RP, "r:")).map((x) => x.v).sort((a, b) => b.ts - a.ts).slice(0, 100), out = [];
    for (const r of rows) { const [a1, t1] = await Promise.all([U.get(r.by, { type: "json" }), U.get(r.target, { type: "json" })]); const s9 = r.sid ? await S.get(r.sid, { type: "json" }) : null; out.push({ ...r, sgone: !!r.sid && !s9, sts: s9 ? s9.ts : null, by: a1 ? lite(a1) : { name: "удалён" }, target: t1 ? { ...lite(t1), ban: banInfo(t1), lim: limInfo(t1), plat: isPlat(t1) } : { name: "удалён" } }); }
    return json({ reports: out });
  }
  if (p[0] === "invites" && p[1] && p[2] === "accept" && m === "POST") {
    const inv = await INV.get(p[1], { type: "json" });
    if (!inv || inv.exp < Date.now() || (inv.uses || 0) >= 20) return err("expired", 410);
    const s0 = await S.get(inv.sid, { type: "json" });
    if (!s0) return err("notfound", 404);
    if (s0.own === me.id) return json({ startup: { id: s0.id, title: s0.title }, own: true });
    if (await blockedEither(s0.own, me.id)) return err("blocked", 403);
    const rec = await J.get("u:" + me.id + ":" + s0.id, { type: "json" });
    if (rec && rec.kick) return err("kicked", 403);
    if (!rec || rec.st !== "ok") {
      const v = { st: "ok", ts: Date.now(), inv: true };
      await J.setJSON("u:" + me.id + ":" + s0.id, v); await J.setJSON("s:" + s0.id + ":" + me.id, v);
      await patchS(s0.id, (x) => { x.members = (x.members || 0) + 1; });
      inv.uses = (inv.uses || 0) + 1; await INV.setJSON(p[1], inv);
    }
    return json({ startup: { id: s0.id, title: s0.title } });
  }
  if (p[0] === "users" && !p[1] && m === "GET") {
    const q = String(new URL(req.url).searchParams.get("q") || "").trim().replace(/^@/, "").toLowerCase();
    if (q.length < 2) return json({ users: [] });
    // ищем по справочнику (только ключи), карточки читаем лишь у первых 20 найденных
    const hits = (await dirSearch(q)).slice(0, 20);
    const us = await Promise.all(hits.map((h) => U.get(h.id, { type: "json" })));
    // fl = число подписчиков (для сортировки «популярные»)
    const out = await Promise.all(us.filter(Boolean).map(async (u) => ({ ...lite(u), fl: (await keysOf(F, "f:" + u.id + ":")).length })));
    return json({ users: out });
  }
  if (p[0] === "users" && p[1] && (p[2] === "followers" || p[2] === "following") && m === "GET") {
    const keys = await list(F, (p[2] === "followers" ? "f:" : "g:") + p[1] + ":");
    const out = [];
    for (const { key } of keys) { const u = await U.get(key.split(":")[2], { type: "json" }); if (u) out.push(lite(u)); }
    return json({ users: out });
  }
  if (p[0] === "blocks" && m === "GET") {
    const out = [];
    for (const { key } of await list(BL, "b:" + me.id + ":")) { const u = await U.get(key.split(":")[2], { type: "json" }); if (u) out.push(lite(u)); }
    return json({ users: out });
  }
  if (p[0] === "users" && p[1]) {
    const t = await U.get(p[1], { type: "json" });
    if (!t) return err("notfound", 404);
    if (p[2] === "report" && m === "POST") {
      if (t.id === me.id) return err("own");
      const cat = String(b.cat || ""), sub1 = String(b.sub || "");
      if (!Object.prototype.hasOwnProperty.call(REPORTS, cat)) return err("cat");
      if (REPORTS[cat].length && !REPORTS[cat].includes(sub1)) return err("sub");
      // не больше 10 жалоб в сутки от одного человека (иначе можно «завалить» админа и спрятать настоящие жалобы)
      if (!isPlat(me) && (await dayCap("rep", 10))) return err("wait", 429);
      await RP.setJSON("r:" + String(Date.now()).padStart(13, "0") + ":" + rid(), { by: me.id, target: t.id, cat, sub: sub1, comment: clip(b.comment, 500), ts: Date.now() });
      // жалоба только записывается; ограничение ставит администратор вручную (POST /users/:id/lim)
      return json({ ok: true });
    }
    if (p[2] === "lim" && m === "POST") {
      if (!isPlat(me)) return err("forbidden", 403);
      if (t.id === me.id || isPlat(t)) return err("own");
      const days = Number(b.days);
      if (![1, 3, 7, 30].includes(days)) return err("days");
      t.lim = { until: Date.now() + days * DAY, at: Date.now(), by: me.id, adm: true }; await U.setJSON(t.id, t);
      return json({ ok: true, lim: limInfo(t) });
    }
    if (p[2] === "lim" && m === "DELETE") {
      if (!isPlat(me)) return err("forbidden", 403);
      delete t.lim; await U.setJSON(t.id, t);
      return json({ ok: true });
    }
    // «Проверенный профиль»: ставит только администратор платформы после личной встречи
    if (p[2] === "verify" && (m === "POST" || m === "DELETE")) {
      if (!isPlat(me)) return err("forbidden", 403);
      if (m === "DELETE") { delete t.verified; await U.setJSON(t.id, t); return json({ ok: true }); }
      t.verified = { at: Date.now(), by: me.id }; delete t.vreq; await U.setJSON(t.id, t);
      await notify(t.id, "verok", {}, "Ваш профиль получил галочку «Проверенный профиль» ✓ — команда Kurulush подтвердила вашу личность.");
      return json({ ok: true, verified: t.verified.at });
    }
    if (p[2] === "pro" && m === "DELETE") {
      if (!isPlat(me)) return err("forbidden", 403);
      t.pro = null; t.proUntil = null; await U.setJSON(t.id, t);
      return json({ ok: true });
    }
    if (p[2] === "ban" && (m === "POST" || m === "DELETE")) {
      if (!isPlat(me)) return err("forbidden", 403);
      if (t.id === me.id || isPlat(t)) return err("own");
      if (m === "DELETE") { delete t.ban; await U.setJSON(t.id, t); return json({ ok: true }); }
      const days = Number(b.days);
      if (!BAN_DAYS.includes(days)) return err("days");
      t.ban = { until: days ? Date.now() + days * DAY : 0, reason: clip(b.reason, 200), by: me.id, at: Date.now() };
      await U.setJSON(t.id, t);
      return json({ ok: true, ban: banInfo(t) });
    }
    if (p[2] === "block" && (m === "POST" || m === "DELETE")) {
      if (t.id === me.id) return err("own");
      if (m === "DELETE") { await BL.delete("b:" + me.id + ":" + t.id); return json({ ok: true }); }
      await BL.set("b:" + me.id + ":" + t.id, "1");
      for (const k of ["f:" + t.id + ":" + me.id, "g:" + me.id + ":" + t.id, "f:" + me.id + ":" + t.id, "g:" + t.id + ":" + me.id]) await F.delete(k);
      for (const { v: s0 } of await list(S, "")) {
        if (s0.own !== me.id) continue;
        const rec = await J.get("u:" + t.id + ":" + s0.id, { type: "json" });
        if (!rec) continue;
        await J.delete("u:" + t.id + ":" + s0.id); await J.delete("s:" + s0.id + ":" + t.id);
        if (rec.st === "ok") await patchS(s0.id, (x) => { x.members = Math.max(0, (x.members || 1) - 1); });
      }
      return json({ ok: true });
    }
    if (p[2] === "follow" && (m === "POST" || m === "DELETE")) {
      if (t.id === me.id) return err("own");
      if (m === "POST" && (await blockedEither(me.id, t.id))) return err("blocked", 403);
      if (m === "POST") { await F.set("f:" + t.id + ":" + me.id, "1"); await F.set("g:" + me.id + ":" + t.id, "1"); }
      else { await F.delete("f:" + t.id + ":" + me.id); await F.delete("g:" + me.id + ":" + t.id); }
      return json({ ok: true });
    }
    if (!p[2] && m === "GET") {
      const mem0 = await memberSet(); const projects = await withPC((await list(S, "")).map((x) => viewS(x.v, mem0)).filter((x) => x.own === t.id).sort((a, b) => b.ts - a.ts));
      return json({ user: pubUser(t), ls: lsOut(t, await K.get("ls:" + t.id)), projects, followers: (await keysOf(F, "f:" + t.id + ":")).length, following: (await keysOf(F, "g:" + t.id + ":")).length, isFollowing: !!(await F.get("f:" + t.id + ":" + me.id)), iBlocked: !!(await BL.get("b:" + me.id + ":" + t.id)), blockedMe: !!(await BL.get("b:" + t.id + ":" + me.id)), ...(isPlat(me) ? { ban: banInfo(t), lim: limInfo(t), plat: isPlat(t), vreq: t.vreq || null, proInfo: hasPro(t) ? { plan: t.pro, until: t.proUntil || null } : null, same: await (async () => { const all = (await list(U, "")).map((x) => x.v), ids = sameDev(all).get(t.id) || []; return all.filter((u) => ids.includes(u.id)).map(lite); })(), invited: await refList(t.id, "ref:"), invitedX: await refList(t.id, "refx:") } : {}) });
    }
  }

  if (p[0] === "events") {
    if (!p[1] && m === "GET") {
      const evs = (await list(EV, "e:")).map((x) => x.v).filter((e) => e.when > Date.now() - DAY).sort((a, b) => a.when - b.when);
      const out = [];
      for (const e of evs) { const g = await list(EV, "g:" + e.id + ":"); out.push({ ...evPub(e, g.length), me: g.some((x) => x.key.endsWith(":" + me.id)) }); }
      return json({ events: out });
    }
    if (!p[1] && m === "POST") {
      if (!isPlat(me)) return err("forbidden", 403);
      const title = clip(b.title, 80), place = clip(b.place, 120), desc = clip(b.desc, 1000), when = Number(b.when);
      if (!title || !place || !(when > Date.now())) return err("fields");
      const pr = Number(b.price), price = Number.isFinite(pr) && pr >= 0 && pr <= 100000 ? Math.round(pr) : 200;
      const e = { id: rid(), title, place, desc, when, price, ts: Date.now() };
      await EV.setJSON("e:" + e.id, e);
      await NT.setJSON("all:" + String(Date.now()).padStart(13, "0") + ":" + rid(), { k: "event", t: title, eid: e.id, when, ts: Date.now() });
      return json({ event: evPub(e, 0) });
    }
    const e = p[1] && (await EV.get("e:" + p[1], { type: "json" }));
    if (!e) return err("notfound", 404);
    if (p[2] === "go" && m === "POST") {
      const k = "g:" + e.id + ":" + me.id;
      if (await EV.get(k)) await EV.delete(k); else await EV.set(k, String(Date.now()));
      return json({ ok: true });
    }
    if (p[2] === "people" && m === "GET") {
      if (!isPlat(me)) return err("forbidden", 403);
      const out = [];
      for (const { key } of await list(EV, "g:" + e.id + ":")) { const u = await U.get(key.split(":")[2], { type: "json" }); if (u) out.push(lite(u)); }
      return json({ users: out });
    }
    if (!p[2] && m === "DELETE") {
      if (!isPlat(me)) return err("forbidden", 403);
      for (const { key } of await list(EV, "g:" + e.id + ":")) await EV.delete(key);
      await EV.delete("e:" + e.id);
      return json({ ok: true });
    }
    return err("notfound", 404);
  }
  if (p[0] === "notifs" && m === "GET") {
    const [ok1, ak1] = await Promise.all([keysOf(NT, me.id + ":"), keysOf(NT, "all:")]);
    const [ownR, allR] = await Promise.all([getMany(NT, ok1.slice(-60)), getMany(NT, ak1.slice(-60))]);
    const own = ownR.map((x) => ({ ...x.v, id: x.key })), all = allR.map((x) => ({ ...x.v, id: x.key }));
    const items = [...own, ...all].sort((a, b) => b.ts - a.ts).slice(0, 60);
    return json({ items, seen: Number(await K.get("nseen:" + me.id)) || 0 });
  }
  if (p[0] === "notifs" && p[1] === "seen" && m === "POST") { await K.set("nseen:" + me.id, String(Date.now())); return json({ ok: true }); }
  if (p[0] === "announce" && m === "POST") {
    if (!isPlat(me)) return err("forbidden", 403);
    const text = clip(b.text, 500); if (!text) return err("text");
    await NT.setJSON("all:" + String(Date.now()).padStart(13, "0") + ":" + rid(), { k: "news", text, ts: Date.now() });
    return json({ ok: true });
  }
  if (p[0] === "payimg" && m === "POST") {
    const buf = Buffer.from(String(b.data || ""), "base64");
    if (!buf.length || buf.length > 1024 * 1024) return err("size", 413);
    if (!(await upAllow(buf.length))) return err("quota", 429);
    const id = rid(); await M.set("qb/" + id, buf); await M.setJSON("qm/" + id, { own: me.id, sid: null, ts: Date.now() });
    await upTrack(id, "pay");
    return json({ id });
  }
  if (p[0] === "startups") {
    if (!p[1]) {
      if (m === "GET") {
        // vw = сколько разных людей открывали проект (для сортировки «популярные»); у старых проектов считаем один раз по аналитике
        const all0 = await list(S, "");
        await Promise.all(all0.filter((x) => x.v.vwf !== 1).map(async (x) => { const n = (await keysOf(AN, "u:" + x.v.id + ":")).length; x.v.vw = n; x.v.vwf = 1; await patchS(x.v.id, (y) => { y.vw = n; y.vwf = 1; }); }));
        const mem1 = await memberSet(); return json({ startups: await withPC(all0.map((x) => viewS(x.v, mem1)).sort((a, b) => b.ts - a.ts)) });
      }
      if (m === "POST") {
        if (myLim) return limErr(myLim);
        const own = (await list(S, "")).filter((x) => x.v.own === me.id).length;
        // бесплатно: 1 проект + по 1 за каждого приглашённого друга; Pro — без ограничений
        if (own >= 1 && !hasPro(me) && own >= 1 + (me.refn || 0)) return err("pro_required", 402);
        const title = clip(b.title, 40), short = clip(b.short, 80);
        const look = (Array.isArray(b.look) ? b.look : []).slice(0, 8).map((x) => clip(x, 30)).filter(Boolean);
        if (!title || !short || !clip(b.full, 2000) || !look.length || !CATS.includes(b.cat)) return err("fields");
        const s = { id: rid(), title, short, full: clip(b.full, 2000), priv: !!b.priv, look, by: me.name, ph: me.thumb || null, own: me.id, members: 0, promo: null, ts: Date.now(), cat: b.cat, city: clip(b.city, 40), links: (Array.isArray(b.links) ? b.links : []).slice(0, 10).map(cleanUrl).filter(Boolean).slice(0, linkCap(me)), media: [], chat: defChat(),
          pay: [] };
        s.pay = await cleanPay(b.pay, s.id, []);
        await S.setJSON(s.id, s);
        return json({ startup: s });
      }
    }
    const sid = p[1], s = await S.get(sid, { type: "json" });
    if (!s) return err("notfound", 404);
    if (p[2] === "report" && m === "POST") {
      if (s.own === me.id) return err("own");
      const cat = String(b.cat || ""), sub1 = String(b.sub || "");
      if (!Object.prototype.hasOwnProperty.call(SREPORTS, cat)) return err("cat");
      if (SREPORTS[cat].length && sub1 && !SREPORTS[cat].includes(sub1)) return err("sub");
      if (!isPlat(me) && (await dayCap("rep", 10))) return err("wait", 429);
      await RP.setJSON("r:" + String(Date.now()).padStart(13, "0") + ":" + rid(), { by: me.id, target: s.own, sid: s.id, stitle: s.title, cat, sub: sub1, comment: clip(b.comment, 500), ts: Date.now() });
      return json({ ok: true });
    }
    if (!p[2] && m === "DELETE") { if (s.own !== me.id && !isPlat(me)) return err("forbidden", 403); await delStartup(sid); return json({ ok: true }); }
    if (!p[2] && m === "PUT") {
      if (s.own !== me.id) return err("forbidden", 403);
      if (b.links !== undefined) s.links = (Array.isArray(b.links) ? b.links : []).slice(0, 10).map(cleanUrl).filter(Boolean).slice(0, Math.max(linkCap(me), (s.links || []).length)); // уже добавленные раньше ссылки не отнимаем
      // реквизиты для инвестиций можно добавить или изменить после публикации
      if (b.pay !== undefined) s.pay = await cleanPay(b.pay, sid, s.pay || []);
      // редактирование проекта после публикации
      if (b.title !== undefined) { const v = clip(b.title, 40); if (!v) return err("fields"); s.title = v; }
      if (b.short !== undefined) { const v = clip(b.short, 80); if (!v) return err("fields"); s.short = v; }
      if (b.full !== undefined) { const v = clip(b.full, 2000); if (!v) return err("fields"); s.full = v; }
      if (b.look !== undefined) { const v = (Array.isArray(b.look) ? b.look : []).slice(0, 8).map((x) => clip(x, 30)).filter(Boolean); if (!v.length) return err("fields"); s.look = v; }
      if (b.cat !== undefined) { if (!CATS.includes(b.cat)) return err("fields"); s.cat = b.cat; }
      if (b.city !== undefined) s.city = clip(b.city, 40);
      if (b.priv !== undefined) s.priv = !!b.priv;
      if (b.logo !== undefined) { const lg = String(b.logo || ""); s.logo = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(lg) && lg.length < 40000 ? lg : null; }
      await S.setJSON(sid, s);
      return json({ startup: s });
    }
    if (p[2] === "payimg" && p[3] && m === "GET") {
      const ok = s.own === me.id || ((await J.get("u:" + me.id + ":" + sid, { type: "json" })) || {}).st === "ok";
      if (!ok || !(s.pay || []).some((x) => x.img === p[3])) return err("forbidden", 403);
      const data = await M.get("qb/" + p[3], { type: "arrayBuffer" });
      if (!data) return err("notfound", 404);
      return new Response(data, { headers: { "content-type": "image/jpeg", "content-disposition": "inline", "x-content-type-options": "nosniff", "cache-control": "private, max-age=86400" } });
    }
    if (p[2] === "invite" && m === "POST") {
      if (s.own !== me.id) return err("forbidden", 403);
      const token = crypto.randomBytes(12).toString("base64url"), exp = Date.now() + 24 * 3600 * 1000;
      await INV.setJSON(token, { sid, exp, by: me.id, uses: 0 });
      return json({ token, exp });
    }
    if (p[2] === "investments") {
      if (m === "POST" && !p[3]) {
        if (s.own !== me.id) return err("forbidden", 403);
        const un = String(b.uname || "").trim().replace(/^@/, "").toLowerCase(), uid2 = un && (await UN.get(un));
        if (!uid2) return err("investor", 404);
        if (uid2 === me.id) return err("own");
        const iu = await U.get(uid2, { type: "json" });
        const amount = Number(b.amount), cur = ["сом", "USD", "RUB", "KZT", "EUR"].includes(b.cur) ? b.cur : null;
        if (!iu || !(amount > 0 && amount <= 1e12) || !cur) return err("amount");
        if ((s.invs || []).length >= 100) return err("limit");
        // не больше 20 записей о вложениях в сутки от одного человека (каждая шлёт письмо — защита от спама и лимита Gmail)
        { const dk = "invd:" + me.id + ":" + new Date().toISOString().slice(0, 10), dn = Number(await K.get(dk)) || 0; if (dn >= 20) return err("wait", 429); await K.set(dk, String(dn + 1)); }
        const e = { id: rid(), uid: iu.id, name: iu.name, uname: iu.uname || null, amount: Math.round(amount * 100) / 100, cur, note: clip(b.note, 200), st: "pending", ts: Date.now() };
        s.invs = [...(s.invs || []), e]; await patchS(sid, (x) => { x.invs = [...(x.invs || []), e]; });
        await notify(iu.id, "inv", { n: me.name, t: s.title, a: e.amount + " " + cur, sid }, me.name + " отметил(а), что вы вложили " + e.amount + " " + cur + " в проект «" + s.title + "». Подтвердите или отклоните запись в приложении: Мои стартапы → Подтвердить вложения.");
        return json({ invs: s.invs });
      }
      if (m === "POST" && p[3] && (p[4] === "confirm" || p[4] === "reject")) {
        const e = (s.invs || []).find((x) => x.id === p[3]);
        if (!e) return err("notfound", 404);
        if (e.uid !== me.id) return err("forbidden", 403);
        // ответить можно один раз (повторное нажатие не шлёт создателю второе уведомление)
        if (e.st !== "pending") return json({ ok: true, st: e.st });
        e.st = p[4] === "confirm" ? "confirmed" : "rejected";
        // свежая копия проекта: не затираем правки создателя, сделанные в это же время
        await patchS(sid, (x) => { const y = (x.invs || []).find((z) => z.id === e.id); if (y) y.st = e.st; });
        await notify(s.own, e.st === "confirmed" ? "invok" : "invno", { n: me.name, t: s.title, a: e.amount + " " + e.cur, sid });
        return json({ ok: true });
      }
      if (m === "DELETE" && p[3]) {
        if (s.own !== me.id) return err("forbidden", 403);
        s.invs = (s.invs || []).filter((x) => x.id !== p[3]); await patchS(sid, (x) => { x.invs = (x.invs || []).filter((y) => y.id !== p[3]); });
        return json({ invs: s.invs });
      }
    }
    if (p[2] === "media") {
      if (m === "POST" && !p[3]) {
        if (s.own !== me.id) return err("forbidden", 403);
        if ((s.media || []).length >= 8) return err("limit", 400);
        const type = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"].includes(b.type) ? b.type : null;
        if (!type) return err("type", 400);
        const buf = Buffer.from(String(b.data || ""), "base64");
        if (!buf.length || buf.length > 4 * 1024 * 1024) return err("size", 413);
        if (!(await upAllow(buf.length))) return err("quota", 429);
        const id = rid(), name = clip(b.name, 100) || "file";
        await M.set("pb/" + id, buf); await M.setJSON("pm/" + id, { sid, type, name });
        s.media = [...(s.media || []), { id, type, name }];
        await S.setJSON(sid, s);
        return json({ media: s.media });
      }
      if (m === "GET" && p[3]) {
        const meta = await M.get("pm/" + p[3], { type: "json" });
        if (!meta || meta.sid !== sid) return err("notfound", 404);
        const data = await M.get("pb/" + p[3], { type: "arrayBuffer" });
        if (!data) return err("notfound", 404);
        return new Response(data, { headers: { "content-type": meta.type, "content-disposition": "inline", "x-content-type-options": "nosniff", "cache-control": "private, max-age=86400" } });
      }
      // изменить фото: {first:true} — сделать главным (первым); {data,type,name} — заменить файл (новый id на том же месте)
      if (m === "PUT" && p[3]) {
        if (s.own !== me.id) return err("forbidden", 403);
        const list = s.media || [], i = list.findIndex((x) => x.id === p[3]);
        if (i < 0) return err("notfound", 404);
        if (b.first) { const [x] = list.splice(i, 1); list.unshift(x); s.media = list; await S.setJSON(sid, s); return json({ media: s.media }); }
        const type = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"].includes(b.type) ? b.type : null;
        if (!type) return err("type", 400);
        const buf = Buffer.from(String(b.data || ""), "base64");
        if (!buf.length || buf.length > 4 * 1024 * 1024) return err("size", 413);
        if (!(await upAllow(buf.length))) return err("quota", 429);
        const id = rid(), name = clip(b.name, 100) || list[i].name || "file";
        await M.set("pb/" + id, buf); await M.setJSON("pm/" + id, { sid, type, name });
        list[i] = { id, type, name }; s.media = list;
        await S.setJSON(sid, s);
        await M.delete("pb/" + p[3]); await M.delete("pm/" + p[3]);
        return json({ media: s.media, id });
      }
      if (m === "DELETE" && p[3]) {
        if (s.own !== me.id) return err("forbidden", 403);
        // удалять можно только файл СВОЕГО проекта (иначе владелец одного проекта мог стереть фото чужого)
        if (!(s.media || []).some((x) => x.id === p[3])) return err("notfound", 404);
        s.media = (s.media || []).filter((x) => x.id !== p[3]);
        await M.delete("pb/" + p[3]); await M.delete("pm/" + p[3]);
        await S.setJSON(sid, s);
        return json({ media: s.media });
      }
    }
    if (p[2] === "join" && m === "POST") {
      if (s.own === me.id) return err("own");
      if (await blockedEither(s.own, me.id)) return err("blocked", 403);
      const rec = await J.get("u:" + me.id + ":" + sid, { type: "json" });
      if (!rec) { const v = { st: "pending", ts: Date.now() }; await J.setJSON("u:" + me.id + ":" + sid, v); await J.setJSON("s:" + sid + ":" + me.id, v); await notify(s.own, "req", { n: me.name, t: s.title, sid }); }
      return json({ status: rec ? rec.st : "pending" });
    }
    if (p[2] === "join" && m === "DELETE") {
      const rec = await J.get("u:" + me.id + ":" + sid, { type: "json" });
      if (rec && rec.st !== "no") await leave(sid, me.id);
      return json({ ok: true });
    }
    if (p[2] === "requests" && p[3] && (p[4] === "accept" || p[4] === "reject") && m === "POST") {
      if (s.own !== me.id) return err("forbidden", 403);
      const rec = await J.get("s:" + sid + ":" + p[3], { type: "json" });
      if (!rec || rec.st !== "pending") return err("notfound", 404);
      const v = { ...rec, st: p[4] === "accept" ? "ok" : "no" };
      await J.setJSON("s:" + sid + ":" + p[3], v); await J.setJSON("u:" + p[3] + ":" + sid, v);
      if (v.st === "ok") { const x = await patchS(sid, (y) => { y.members = (y.members || 0) + 1; }); if (x) s.members = x.members; }
      await notify(p[3], v.st === "ok" ? "reqok" : "reqno", { t: s.title, sid }, v.st === "ok" ? "Вас приняли в проект «" + s.title + "». Теперь вам доступен чат проекта." : null);
      return json({ ok: true, startup: s });
    }
    if (p[2] === "promo" && p[3] === "reset" && m === "POST") {
      if (s.own !== me.id) return err("forbidden", 403);
      await AN.delete("pc:" + sid);
      if (s.promo) await patchS(sid, (x) => { if (x.promo) { x.promo.views = 0; x.promo.clicks = 0; } });
      return json({ ok: true });
    }
    if (p[2] === "analytics" && m === "GET") {
      if (s.own !== me.id) return err("forbidden", 403);
      if (!hasPro(me)) return err("pro_required", 402);
      // один раз пересчитываем старые просмотры (до правила «один человек = один просмотр в сутки»):
      // точных данных «кто в какой день» не было, поэтому: за день не больше, чем всего разных зрителей; у зрителя — не больше, чем дней с просмотрами
      if (!(await AN.get("fix1:" + sid))) {
        const vl = await list(AN, "u:" + sid + ":"), dl = await list(AN, "v:" + sid + ":"), uq = vl.length, nd = dl.length;
        for (const { key, v } of dl) {
          if (!(v.n > uq)) continue;
          const k2 = uq / v.n, r = {};
          for (const [rk, rv] of Object.entries(v.r || {})) r[rk] = Math.round(rv * k2);
          let sum = Object.values(r).reduce((a, x) => a + x, 0);
          const ks = Object.keys(r).sort((a, b) => (v.r[b] || 0) - (v.r[a] || 0));
          for (let j = 0; sum !== uq && ks.length && j < 100; j++) { const rk = ks[j % ks.length]; if (sum < uq) { r[rk]++; sum++; } else if (r[rk] > 0) { r[rk]--; sum--; } }
          await AN.setJSON(key, { ...v, n: uq, r });
        }
        for (const { key, v } of vl) if (v.n > nd) await AN.setJSON(key, { ...v, n: Math.max(1, nd) });
        await AN.set("fix1:" + sid, "1");
      }
      const days = (await list(AN, "v:" + sid + ":")).map((x) => ({ d: x.key.split(":")[2], n: x.v.n, r: x.v.r }));
      const vrows = (await list(AN, "u:" + sid + ":")).map((x) => ({ id: x.key.split(":")[2], n: x.v.n, last: x.v.last })).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 100);
      const viewers = [];
      for (const v of vrows) { const u = await U.get(v.id, { type: "json" }); if (u) viewers.push({ ...lite(u), n: v.n, last: v.last }); }
      return json({ days: days.sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-400), viewers });
    }
    if (p[2] === "event" && m === "POST") {
      if (b.type === "open") {
        if (s.own !== me.id) {
          // честная аналитика: один человек = один просмотр проекта в сутки (повторные открытия только обновляют «последний визит»)
          const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
          const vk = "u:" + sid + ":" + me.id, vr = (await AN.get(vk, { type: "json" })) || { n: 0, last: 0 };
          if (vr.d !== day) {
            const key = "v:" + sid + ":" + day, rec = (await AN.get(key, { type: "json" })) || { n: 0, r: {} };
            const std = ["Инвестор", "Бизнесмен", "Стартапер", "Сотрудник", "Студент"], rb = std.includes(me.role) ? me.role : "Другое";
            rec.n++; rec.r[rb] = (rec.r[rb] || 0) + 1; await AN.setJSON(key, rec);
            if (!vr.n && s.vwf === 1) await patchS(sid, (x) => { x.vw = (x.vw || 0) + 1; }); // новый зритель — +1 к популярности
            vr.n++; vr.d = day;
          }
          vr.last = Date.now(); await AN.setJSON(vk, vr);
        }
        return json({ ok: true });
      }
      if (s.own !== me.id && s.promo && s.promo.until > Date.now() && ["view", "click"].includes(b.type)) {
        const dk = "pe:" + sid + ":" + me.id + ":" + b.type + ":" + new Date().toISOString().slice(0, 10);
        if (!(await K.get(dk))) {
          await K.set(dk, "1");
          const pk = "pc:" + sid, pc = (await AN.get(pk, { type: "json" })) || { views: 0, clicks: 0 };
          pc[b.type === "view" ? "views" : "clicks"]++; await AN.setJSON(pk, pc);
        }
      }
      return json({ ok: true });
    }
  }

  const gAccess = async (sid) => {
    const s = await S.get(sid || "x", { type: "json" });
    if (!s) return null;
    const rec = await J.get("u:" + me.id + ":" + sid, { type: "json" });
    const owner = s.own === me.id;
    if (!owner && !(rec && rec.st === "ok")) return null;
    s.chat = { ...defChat(), ...(s.chat || {}), perm: { ...defChat().perm, ...((s.chat || {}).perm || {}) } };
    return { s, owner };
  };
  // последние n сообщений группы: читаем только их, а не всю историю
  const gMsgsLast = async (sid, n) => (await getMany(C, (await keysOf(C, "g:" + sid + ":")).slice(-n))).map((x) => ({ ...x.v, k: x.key }));
  const gMsgs = async (sid) => (await list(C, "g:" + sid + ":")).sort((a, b) => (a.key < b.key ? -1 : 1)).map((x) => ({ ...x.v, k: x.key }));

  if (p[0] === "gchat" && p[1]) {
    const sid = p[1], acc = await gAccess(sid);
    if (!acc) return err("forbidden", 403);
    const { s, owner } = acc, ch = s.chat, sub = p[2], admin = owner || (ch.admins || []).includes(me.id);
    if (!sub && m === "GET") {
      const msgs = (await gMsgsLast(sid, 200)).map((x) => (x.poll ? { ...x, poll: pollView(x.poll, me.id) } : x));
      const ids = [s.own, ...(await list(J, "s:" + sid + ":")).filter((x) => x.v.st === "ok").map((x) => x.key.split(":")[2])];
      const members = [];
      for (const id of ids) { const u = await U.get(id, { type: "json" }); if (u) members.push({ ...lite(u), owner: id === s.own, admin: (ch.admins || []).includes(id), _h: !!u.hideLs }); }
      const pins = (ch.pins || []).filter((k) => pinAlive(ch.pinBy, k)).map((k) => msgs.find((x) => x.k === k)).filter(Boolean);
      // «прочитано» в группе: самое позднее время, когда кто-то из ДРУГИХ участников открывал чат
      const rdAll = await Promise.all(ids.filter((id) => id !== me.id).map((id) => K.get("seen:" + id + ":" + sid)));
      const peerRd = Math.max(0, ...rdAll.map((v) => Number(v) || 0));
      const lsAll = await Promise.all(members.map((x) => K.get("ls:" + x.id)));
      members.forEach((x, i) => { x.ls = lsOut({ hideLs: x._h }, lsAll[i]); delete x._h; });
      const pinBy = {}; pins.forEach((x) => { if (ch.pinBy && ch.pinBy[x.k]) pinBy[x.k] = ch.pinBy[x.k]; });
      return json({ peerRd, pinBy, title: s.title, meta: { desc: ch.desc, photo: okImg(ch.photo), logo: okImg(s.logo), perm: ch.perm, slow: ch.slow }, members, messages: msgs, pins, owner, admin, mute: !!(await K.get("mute:" + me.id + ":" + sid)) });
    }
    if (sub === "messages" && m === "POST") {
      if (myLim) return limErr(myLim);
      const text = clip(b.text, 1000);
      let att = null;
      if (b.att && b.att.id) {
        const meta = await M.get("m/" + b.att.id, { type: "json" });
        if (!meta || meta.sid !== sid) return err("att");
        // прикрепить можно только СВОЙ ещё не отправленный файл (иначе можно было «присвоить» чужое вложение и удалить его)
        if (meta.used || (meta.up && meta.up !== me.id)) return err("att");
        if (!(await partsOk(b.att.id, meta))) return err("parts");
        att = { id: b.att.id, name: meta.name, type: meta.type, size: meta.size, ...(meta.parts > 1 ? { parts: meta.parts } : {}) };
        await M.setJSON("m/" + b.att.id, { ...meta, used: 1 });
      }
      let poll = null;
      if (b.poll) {
        const q = clip(b.poll.q, 200), opts = (Array.isArray(b.poll.opts) ? b.poll.opts : []).map((x) => clip(x, 100)).filter(Boolean).slice(0, 10);
        if (!q || opts.length < 2) return err("poll");
        poll = { q, opts, anon: b.poll.anon !== false, multi: !!b.poll.multi, votes: {}, end: pollEnd(b.poll.h) };
      }
      if (!text && !att && !poll) return err("text");
      if (!owner) {
        if (att && !ch.perm.media) return err("media_off", 403);
        if (ch.slow > 0) {
          const last = Number(await K.get("ls:" + sid + ":" + me.id)) || 0, wait = Math.ceil((last + ch.slow * 1000 - Date.now()) / 1000);
          if (wait > 0) return json({ error: "slow", wait }, 429);
        }
      }
      const ts = Date.now();
      await K.set("ls:" + sid + ":" + me.id, String(ts));
      const mn = [];
      for (const mt of new Set((text.match(/@([a-zA-Z0-9_]{3,20})/g) || []).map((x) => x.slice(1).toLowerCase()))) {
        const uid2 = await UN.get(mt);
        if (uid2 && uid2 !== me.id && (uid2 === s.own || (await J.get("u:" + uid2 + ":" + sid, { type: "json" }))?.st === "ok")) mn.push(uid2);
      }
      let re = null;
      if (b.re && String(b.re).startsWith("g:" + sid + ":")) { const rm = await C.get(String(b.re), { type: "json" }); if (rm) re = { k: String(b.re), name: rm.name || "", text: String(rm.text || (rm.att ? rm.att.name : "")).slice(0, 80) }; }
      await C.setJSON("g:" + sid + ":" + String(ts).padStart(13, "0") + ":" + rid(), { from: me.id, name: me.name, text, ts, att, mn, re, poll });
      return json({ ok: true });
    }
    if (sub === "upload" && m === "POST") {
      if (myLim) return limErr(myLim);
      if (!owner && !ch.perm.media) return err("media_off", 403);
      return chatUpload(sid);
    }
    if (sub === "media" && p[3] && m === "GET") {
      const meta = await M.get("m/" + p[3], { type: "json" });
      if (!meta || meta.sid !== sid) return err("notfound", 404);
      return sendPart(p[3], meta);
    }
    if (sub === "info" && m === "PUT") {
      if (!owner && !ch.perm.info) return err("forbidden", 403);
      if (b.desc !== undefined) ch.desc = clip(b.desc, 300);
      if (b.photo !== undefined) ch.photo = okImg(b.photo, 20000);
      if (owner && b.perm) ch.perm = { info: !!b.perm.info, pin: !!b.perm.pin, media: b.perm.media !== false };
      if (owner && b.slow !== undefined) ch.slow = Math.max(0, Math.min(86400, Math.floor(Number(b.slow) || 0)));
      await patchS(sid, (x) => { x.chat = { ...(x.chat || {}), desc: ch.desc, photo: ch.photo, perm: ch.perm, slow: ch.slow }; });
      return json({ ok: true });
    }
    if (sub === "pin" && m === "POST") {
      if (!admin) return err("forbidden", 403);
      const k = String(b.k || "");
      if (!k.startsWith("g:" + sid + ":")) return err("key");
      ch.pinBy = ch.pinBy || {};
      ch.pins = (ch.pins || []).filter((x) => x !== k && pinAlive(ch.pinBy, x));
      Object.keys(ch.pinBy).forEach((x) => { if (!ch.pins.includes(x)) delete ch.pinBy[x]; });
      if (b.pin) {
        ch.pins = [...ch.pins, k].slice(-5);
        ch.pinBy[k] = { n: me.name, id: me.id, at: Date.now(), until: pinUntil(b.h) };
        const ts2 = Date.now();
        await C.setJSON("g:" + sid + ":" + String(ts2).padStart(13, "0") + ":" + rid(), { from: "sys", sys: true, pin: 1, pn: me.name, name: "", text: me.name + " закрепил(а) сообщение", ts: ts2, att: null, mn: [], re: null });
      }
      s.chat = ch; await S.setJSON(sid, s);
      return json({ ok: true });
    }
    if (sub === "mute" && m === "POST") { if (b.mute) await K.set("mute:" + me.id + ":" + sid, "1"); else await K.delete("mute:" + me.id + ":" + sid); return json({ ok: true }); }
    if (sub === "seen" && m === "POST") {
      const now = Date.now(), t = Number(b.t) || 0;
      await K.set("seen:" + me.id + ":" + sid, String(now));
      // история прочтений (для «Кто прочитал»): новая отметка, только если появились сообщения новее прошлой
      if (t) {
        const h = (await K.get("seenh:" + me.id + ":" + sid, { type: "json" })) || [];
        if (!h.length || h[h.length - 1] < t) await K.setJSON("seenh:" + me.id + ":" + sid, [...h, now].slice(-60));
      }
      return json({ ok: true });
    }
    // «Кто прочитал» своё сообщение (как в Telegram): участники и время прочтения
    if (sub === "reads" && m === "GET") {
      const k = String(new URL(req.url).searchParams.get("k") || "");
      if (!k.startsWith("g:" + sid + ":")) return err("bad", 400);
      const msg = await C.get(k, { type: "json" });
      if (!msg) return err("notfound", 404);
      if (msg.from !== me.id) return err("forbidden", 403);
      const ids = [s.own, ...(await list(J, "s:" + sid + ":")).filter((x) => x.v.st === "ok").map((x) => x.key.split(":")[2])].filter((id) => id !== me.id);
      const rows = await Promise.all(ids.map(async (id) => {
        const [u, sv, h] = await Promise.all([U.get(id, { type: "json" }), K.get("seen:" + id + ":" + sid), K.get("seenh:" + id + ":" + sid, { type: "json" })]);
        if (!u || (Number(sv) || 0) < msg.ts) return u ? { id, name: u.name, thumb: okImg(u.thumb), at: -1 } : null;
        const at = (h || []).find((x) => x >= msg.ts) || 0;
        return { id, name: u.name, thumb: okImg(u.thumb), at };
      }));
      const all = rows.filter(Boolean);
      return json({ read: all.filter((x) => x.at >= 0).sort((a, b2) => (b2.at || 0) - (a.at || 0)), unread: all.filter((x) => x.at < 0).length });
    }
    if (sub === "admin" && m === "POST") {
      if (!owner) return err("forbidden", 403);
      const t = String(b.uid || "");
      if (t === s.own) return err("own");
      const rec = await J.get("s:" + sid + ":" + t, { type: "json" });
      if (!rec || rec.st !== "ok") return err("notfound", 404);
      ch.admins = (ch.admins || []).filter((x) => x !== t);
      if (b.admin) ch.admins.push(t);
      s.chat = ch; await S.setJSON(sid, s);
      return json({ ok: true });
    }
    if (sub === "polltime" && m === "POST") {
      const k = String(b.k || "");
      if (!k.startsWith("g:" + sid + ":")) return err("key");
      const msg = await C.get(k, { type: "json" });
      if (!msg || !msg.poll) return err("notfound", 404);
      if (msg.from !== me.id && !admin) return err("forbidden", 403);
      msg.poll.end = Number(b.h) === -1 ? Date.now() : pollEnd(b.h);
      await C.setJSON(k, msg);
      return json({ ok: true });
    }
    if (sub === "vote" && m === "POST") {
      const k = String(b.k || "");
      if (!k.startsWith("g:" + sid + ":")) return err("key");
      const msg = await C.get(k, { type: "json" });
      if (!msg || !msg.poll) return err("notfound", 404);
      let sel = [...new Set((Array.isArray(b.sel) ? b.sel : []).map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x < msg.poll.opts.length))];
      if (msg.poll.end && Date.now() >= msg.poll.end) return err("closed", 403);
      if (!msg.poll.multi) sel = sel.slice(0, 1);
      msg.poll.votes = msg.poll.votes || {};
      if (sel.length) msg.poll.votes[me.id] = { s: sel, n: me.name }; else delete msg.poll.votes[me.id];
      await C.setJSON(k, msg);
      return json({ ok: true, poll: pollView(msg.poll, me.id) });
    }
    if (sub === "kick" && m === "POST") {
      if (!admin) return err("forbidden", 403);
      const t = String(b.uid || "");
      if (t === s.own) return err("own");
      if (!owner && (ch.admins || []).includes(t)) return err("forbidden", 403);
      const rec = await J.get("s:" + sid + ":" + t, { type: "json" });
      if (!rec || rec.st !== "ok") return err("notfound", 404);
      const v = { ...rec, st: "no", kick: true };
      await J.setJSON("s:" + sid + ":" + t, v); await J.setJSON("u:" + t + ":" + sid, v);
      await patchS(sid, (x) => { x.members = Math.max(0, (x.members || 1) - 1); x.chat = { ...(x.chat || {}), admins: ((x.chat || {}).admins || []).filter((y) => y !== t) }; });
      return json({ ok: true });
    }
  }

  // доступ к личному чату / чату по заявке: только два собеседника
  const dmAccess = async (cid) => {
    const d0 = await dmAccess0(cid);
    if (d0 && d0.other) return d0;
    // собеседник удалил аккаунт или проект удалён: переписка остаётся только для чтения у того, у кого она есть в списке
    const mine = await I.get(me.id + ":" + cid, { type: "json" });
    return mine ? { other: null, title: d0 ? d0.title : mine.title || null, gone: true } : null;
  };
  // чат поддержки "sup_<uid>": пишет пользователь, отвечает любой админ платформы (ADMIN_CONTACTS); пользователь видит собеседника как «Поддержка Kurulush»
  const SUPU = { id: "support", name: "Поддержка Kurulush" };
  const adminUsers = async () => (await Promise.all(String(process.env.ADMIN_CONTACTS || "").split(",").map((x) => x.trim()).filter(Boolean).map(byContact))).filter(Boolean);
  const dmAccess0 = async (cid) => {
    if (String(cid).startsWith("sup_")) {
      const uid = String(cid).slice(4);
      if (!uid) return null;
      if (me.id === uid) return { other: SUPU, title: SUPU.name, sup: uid };
      if (!isPlat(me)) return null;
      const u = await U.get(uid, { type: "json" });
      return u ? { other: u, title: null, sup: uid } : null;
    }
    if (String(cid).startsWith("dm_")) {
      const [, a1, b1] = String(cid).split("_");
      if (!a1 || !b1 || a1 === b1 || (me.id !== a1 && me.id !== b1)) return null;
      const other = await U.get(me.id === a1 ? b1 : a1, { type: "json" });
      return other ? { other, title: null } : null;
    }
    const [sid0, asker] = String(cid).split("_");
    const s0 = await S.get(sid0 || "x", { type: "json" });
    if (!s0 || !asker || asker === s0.own || (me.id !== asker && me.id !== s0.own)) return null;
    return { other: await U.get(me.id === asker ? s0.own : asker, { type: "json" }), title: s0.title };
  };
  const dmPost = async (cid, d, msg) => {
    const ts = msg.ts;
    await C.setJSON(cid + ":" + String(ts).padStart(13, "0") + ":" + rid(), msg);
    const last = (msg.text || (msg.att ? "📎 " + msg.att.name : msg.poll ? "📊 " + msg.poll.q : "")).slice(0, 60);
    if (d.sup) {
      const uid = d.sup, fromUser = me.id === uid, u = fromUser ? me : d.other;
      const pu = await I.get(uid + ":" + cid, { type: "json" });
      await I.setJSON(uid + ":" + cid, { cid, title: SUPU.name, with: SUPU.name, wid: null, sup: 1, last, ts, unread: fromUser ? 0 : ((pu && pu.unread) || 0) + 1, rd: fromUser ? ts : (pu && pu.rd) || 0, rdh: (pu && pu.rdh) || [] });
      for (const a of await adminUsers()) {
        if (a.id === uid) continue;
        const pa = await I.get(a.id + ":" + cid, { type: "json" });
        await I.setJSON(a.id + ":" + cid, { cid, title: (u && u.name) || "Пользователь", with: SUPU.name, wid: uid, sup: 1, last, ts, unread: fromUser ? ((pa && pa.unread) || 0) + 1 : 0, rd: fromUser ? (pa && pa.rd) || 0 : ts, rdh: (pa && pa.rdh) || [] });
      }
      return;
    }
    const entry = (partner) => ({ cid, title: d.title || (partner ? partner.name : "Пользователь"), with: d.title ? (partner ? partner.name : "Пользователь") : "Личные сообщения", wid: partner ? partner.id : null, last, ts });
    // rd (когда человек последний раз читал чат) не стираем: отправитель прочитал всё до своего сообщения, у получателя остаётся прежнее
    // rdh — история прочтений (для «Прочитано в …»); ответил на непрочитанное = прочитал сейчас
    const pm = await I.get(me.id + ":" + cid, { type: "json" });
    let rdh = (pm && pm.rdh) || [];
    if (pm && pm.unread) rdh = [...rdh, ts].slice(-60);
    await I.setJSON(me.id + ":" + cid, { ...entry(d.other), unread: 0, rd: ts, rdh });
    if (d.other) { const prev = await I.get(d.other.id + ":" + cid, { type: "json" }); await I.setJSON(d.other.id + ":" + cid, { ...entry(me), unread: ((prev && prev.unread) || 0) + 1, rd: (prev && prev.rd) || 0, rdh: (prev && prev.rdh) || [] }); }
  };
  const copyAtt = async (att, owner) => {
    if (!att) return null;
    const meta = await M.get("m/" + att.id, { type: "json" });
    if (!meta) return null;
    // пересылка копирует файл — считаем его в суточный лимит загрузок (иначе можно было бесконечно размножать видео)
    if (!(await upAllow(meta.size || 0))) return "quota";
    const data = await M.get("b/" + att.id, { type: "arrayBuffer" });
    if (!data) return null;
    const id = rid(), n = meta.parts || 1; await M.set("b/" + id, data);
    for (let i = 1; i < n; i++) { const d2 = await M.get("b/" + att.id + "." + i, { type: "arrayBuffer" }); if (d2) await M.set("b/" + id + "." + i, d2); }
    await M.setJSON("m/" + id, { ...meta, sid: owner, used: 1 });
    return { id, name: meta.name, type: meta.type, size: meta.size, ...(n > 1 ? { parts: n } : {}) };
  };
  const REACT = ["👍", "❤️", "😂", "😮", "😢", "🔥", "👏", "🙏", "🎉", "💯", "🤝", "💪", "😍", "🤔", "😎", "🥰", "🤩", "😁", "👀", "✅", "👎", "😡"];

  // действия с сообщением: реакция, редактирование, удаление, пересылка (и в группах, и в личных чатах)
  if (p[0] === "msg" && m === "POST") {
    const k = String(b.k || "");
    let ctx = null;
    if (k.startsWith("g:")) {
      const sid = k.split(":")[1], acc = await gAccess(sid);
      if (acc) ctx = { g: true, sid, acc, admin: acc.owner || (acc.s.chat.admins || []).includes(me.id) };
    } else if (k.includes(":")) {
      const cid = k.split(":")[0], d = await dmAccess(cid);
      if (d) ctx = { g: false, cid, d };
    }
    if (!ctx) return err("forbidden", 403);
    const msg = await C.get(k, { type: "json" });
    if (!msg || msg.sys) return err("notfound", 404);
    if (b.op === "react") {
      const e = String(b.e || "");
      if (!REACT.includes(e)) return err("emoji");
      const rx = msg.rx || {};
      for (const key of Object.keys(rx)) if (key !== e) rx[key] = rx[key].filter((u) => u !== me.id);
      const cur = rx[e] || [];
      rx[e] = cur.includes(me.id) ? cur.filter((u) => u !== me.id) : [...cur, me.id];
      for (const key of Object.keys(rx)) if (!rx[key].length) delete rx[key];
      msg.rx = rx; await C.setJSON(k, msg);
      return json({ ok: true, rx });
    }
    if ((b.op === "edit" || b.op === "fwd") && myLim) return limErr(myLim);
    if (b.op === "edit") {
      if (msg.from !== me.id || msg.poll) return err("forbidden", 403);
      const text = clip(b.text, ctx.g ? 1000 : 500);
      if (!text && !msg.att) return err("text");
      msg.text = text; msg.ed = Date.now(); await C.setJSON(k, msg);
      return json({ ok: true });
    }
    if (b.op === "del") {
      if (msg.from !== me.id && !(ctx.g && ctx.admin)) return err("forbidden", 403);
      await C.delete(k);
      if (msg.att) await delFile(msg.att.id, msg.att);
      if (ctx.g) { const s = ctx.acc.s; s.chat.pins = (s.chat.pins || []).filter((x) => x !== k); await S.setJSON(s.id, s); }
      else { const pk = (await K.get("dmpins:" + ctx.cid, { type: "json" })) || []; if (pk.includes(k)) await K.setJSON("dmpins:" + ctx.cid, pk.filter((x) => x !== k)); }
      return json({ ok: true });
    }
    if (b.op === "fwd") {
      if (msg.poll) return err("poll");
      const to = b.to || {}, ts = Date.now();
      const author = msg.from === me.id ? me.name : msg.name || ((await U.get(msg.from, { type: "json" })) || {}).name || "Пользователь";
      if (to.g) {
        const acc2 = await gAccess(String(to.g));
        if (!acc2) return err("forbidden", 403);
        if (msg.att && !acc2.owner && !acc2.s.chat.perm.media) return err("media_off", 403);
        if (!acc2.owner && acc2.s.chat.slow > 0) {
          // пересылка нескольких сообщений за раз: медленный режим проверяется по первому, остальные (до 20, в течение 2 мин) идут следом
          const bk = "fwb:" + acc2.s.id + ":" + me.id, bid = String(b.bid || "").slice(0, 40), bi = Number(b.bi) || 0;
          const bt = bi > 0 && bid ? await K.get(bk, { type: "json" }) : null;
          const inBatch = bt && bt.id === bid && bt.n < 20 && Date.now() - bt.at < 120000;
          if (!inBatch) {
            const last = Number(await K.get("ls:" + acc2.s.id + ":" + me.id)) || 0, wait = Math.ceil((last + acc2.s.chat.slow * 1000 - Date.now()) / 1000);
            if (wait > 0) return json({ error: "slow", wait }, 429);
          }
          if (bid) await K.setJSON(bk, { id: bid, n: inBatch ? bt.n + 1 : 1, at: inBatch ? bt.at : Date.now() });
        }
        const att = await copyAtt(msg.att, acc2.s.id);
        if (att === "quota") return err("quota", 429);
        await K.set("ls:" + acc2.s.id + ":" + me.id, String(ts));
        await C.setJSON("g:" + acc2.s.id + ":" + String(ts).padStart(13, "0") + ":" + rid(), { from: me.id, name: me.name, text: msg.text || "", ts, att, mn: [], re: null, fw: { name: author } });
        return json({ ok: true });
      }
      if (to.c) {
        const cid2 = String(to.c), d2 = await dmAccess(cid2);
        if (!d2) return err("forbidden", 403);
        if (d2.gone) return err("gone", 410);
        if (d2.other && (await blockedEither(me.id, d2.other.id))) return err("blocked", 403);
        const att = await copyAtt(msg.att, cid2);
        if (att === "quota") return err("quota", 429);
        await dmPost(cid2, d2, { from: me.id, text: msg.text || "", ts, att, fw: { name: author } });
        return json({ ok: true });
      }
      return err("to");
    }
    return err("op");
  }

  if (p[0] === "chats") {
    if (!p[1] && m === "GET") {
      const rows = (await list(I, me.id + ":")).map((x) => x.v).sort((a, b) => b.ts - a.ts);
      const mem2 = await memberSet();
      // группы считаем параллельно; читаем только новые (после «прочитано») и последнее сообщение, а не всю историю
      const groups = (await Promise.all((await list(S, "")).map(async ({ v: s0 }) => {
        if (s0.own !== me.id && !mem2.has(s0.id)) return null;
        const [keys, seenV, muteV] = await Promise.all([keysOf(C, "g:" + s0.id + ":"), K.get("seen:" + me.id + ":" + s0.id), K.get("mute:" + me.id + ":" + s0.id)]);
        const seen = Number(seenV) || 0, muted = !!muteV, lastK = keys[keys.length - 1];
        const newK = keys.filter((k) => keyTs(k) > seen).slice(-99);
        const got = await getMany(C, [...new Set([...newK, ...(lastK ? [lastK] : [])])]);
        const fresh = got.filter((x) => keyTs(x.key) > seen && x.v.from !== me.id && !x.v.sys).map((x) => x.v), lv = got.find((x) => x.key === lastK), last = lv && lv.v;
        return { sid: s0.id, title: s0.title, photo: okImg(s0.chat && s0.chat.photo) || okImg(s0.logo), last: last ? (last.text || (last.att ? last.att.name : last.poll ? "📊 " + last.poll.q : "")).slice(0, 60) : "", ts: last ? last.ts : s0.ts, unread: muted ? 0 : fresh.length, mention: fresh.filter((x) => (x.mn || []).includes(me.id)).length, muted };
      }))).filter(Boolean);
      // фото и актуальное имя собеседника в личных чатах
      await Promise.all(rows.map(async (r) => { if (!r.wid) return; const [pu, lsv] = await Promise.all([U.get(r.wid, { type: "json" }), K.get("ls:" + r.wid)]); if (pu) { r.wph = okImg(pu.thumb); r.ls = lsOut(pu, lsv); if (String(r.cid).startsWith("dm_")) r.title = pu.name; } else r.gone = true; }));
      return json({ chats: rows, groups: groups.sort((a, b) => b.ts - a.ts) });
    }
    const cid = p[1];
    const dA = await dmAccess(cid);
    if (!dA) return err("forbidden", 403);
    const { other } = dA;
    if (m === "POST" && dA.gone && p[2] !== "vote") return err("gone", 410);
    if (m === "POST" && other && (await blockedEither(me.id, other.id))) return err("blocked", 403);
    if (p[2] === "upload" && m === "POST") {
      if (myLim && !dA.sup) return limErr(myLim);
      return chatUpload(cid);
    }
    if (p[2] === "media" && p[3] && m === "GET") {
      const meta = await M.get("m/" + p[3], { type: "json" });
      if (!meta || meta.sid !== cid) return err("notfound", 404);
      return sendPart(p[3], meta);
    }
    // закрепы личного чата: общие для обоих собеседников
    if (p[2] === "pin" && m === "POST") {
      const k = String(b.k || "");
      if (!k.startsWith(cid + ":") || !(await C.get(k, { type: "json" }))) return err("key");
      const pb = (await K.get("dmpinby:" + cid, { type: "json" })) || {}, pb2 = {};
      const pins = ((await K.get("dmpins:" + cid, { type: "json" })) || []).filter((x) => x !== k && pinAlive(pb, x));
      if (b.pin) pins.push(k);
      await K.setJSON("dmpins:" + cid, pins.slice(-5));
      // кто, когда и до какого времени закрепил (только для текущих закрепов)
      pins.slice(-5).forEach((x) => { if (pb[x]) pb2[x] = pb[x]; });
      if (b.pin) pb2[k] = { n: me.name, id: me.id, at: Date.now(), until: pinUntil(b.h) };
      await K.setJSON("dmpinby:" + cid, pb2);
      // в переписке появляется строка «Имя закрепил(а) сообщение» (как в группах)
      if (b.pin) { const ts2 = Date.now(); await C.setJSON(cid + ":" + String(ts2).padStart(13, "0") + ":" + rid(), { from: "sys", sys: true, pin: 1, pn: me.name, text: me.name + " закрепил(а) сообщение", ts: ts2 }); }
      return json({ ok: true });
    }
    if (p[2] === "polltime" && m === "POST") {
      const k = String(b.k || "");
      if (!k.startsWith(cid + ":")) return err("key");
      const msg = await C.get(k, { type: "json" });
      if (!msg || !msg.poll) return err("notfound", 404);
      if (msg.from !== me.id) return err("forbidden", 403);
      msg.poll.end = Number(b.h) === -1 ? Date.now() : pollEnd(b.h);
      await C.setJSON(k, msg);
      return json({ ok: true });
    }
    if (p[2] === "vote" && m === "POST") {
      const k = String(b.k || "");
      if (!k.startsWith(cid + ":")) return err("key");
      const msg = await C.get(k, { type: "json" });
      if (!msg || !msg.poll) return err("notfound", 404);
      let sel = [...new Set((Array.isArray(b.sel) ? b.sel : []).map(Number).filter((x) => Number.isInteger(x) && x >= 0 && x < msg.poll.opts.length))];
      if (msg.poll.end && Date.now() >= msg.poll.end) return err("closed", 403);
      if (!msg.poll.multi) sel = sel.slice(0, 1);
      msg.poll.votes = msg.poll.votes || {};
      if (sel.length) msg.poll.votes[me.id] = { s: sel, n: me.name }; else delete msg.poll.votes[me.id];
      await C.setJSON(k, msg);
      return json({ ok: true });
    }
    if (p[2] === "messages" && m === "GET") {
      const rows = (await getMany(C, (await keysOf(C, cid + ":")).slice(-300))).map((x) => ({ ...x.v, k: x.key, poll: x.v.poll ? pollView(x.v.poll, me.id) : undefined }));
      const pk = (await K.get("dmpins:" + cid, { type: "json" })) || [];
      const pinBy = pk.length ? (await K.get("dmpinby:" + cid, { type: "json" })) || {} : {};
      const pins = pk.filter((k) => pinAlive(pinBy, k)).map((k) => rows.find((x) => x.k === k)).filter(Boolean);
      // открыл чат — всё прочитано
      const mine = await I.get(me.id + ":" + cid, { type: "json" });
      // «прочитано»: время, до которого я прочитал (пишем только если появились новые сообщения — экономим запись)
      const lastTs = rows.length ? rows[rows.length - 1].ts || 0 : 0;
      if (mine && (mine.unread || (mine.rd || 0) < lastTs)) { mine.unread = 0; mine.rd = Date.now(); mine.rdh = [...(mine.rdh || []), mine.rd].slice(-60); await I.setJSON(me.id + ":" + cid, mine); }
      let peer = dA.other ? await I.get(dA.other.id + ":" + cid, { type: "json" }) : null;
      if (dA.sup && me.id === dA.sup) peer = (await Promise.all((await adminUsers()).map((a) => I.get(a.id + ":" + cid, { type: "json" })))).filter(Boolean).sort((x, y) => (y.rd || 0) - (x.rd || 0))[0] || null;
      const peerLs = dA.other ? lsOut(dA.other, await K.get("ls:" + dA.other.id)) : 0;
      return json({ messages: rows, pins, pinBy, gone: !!dA.gone, peerRd: (peer && peer.rd) || 0, peerRdh: (peer && peer.rdh) || [], peerLs });
    }
    if (p[2] === "messages" && m === "POST") {
      if (myLim && !dA.sup) return limErr(myLim); // в поддержку можно писать и с ограничением
      const text = clip(b.text, 500);
      let att = null;
      if (b.att && b.att.id) {
        const meta = await M.get("m/" + b.att.id, { type: "json" });
        if (!meta || meta.sid !== cid) return err("att");
        // прикрепить можно только СВОЙ ещё не отправленный файл (иначе можно было «присвоить» чужое вложение и удалить его)
        if (meta.used || (meta.up && meta.up !== me.id)) return err("att");
        if (!(await partsOk(b.att.id, meta))) return err("parts");
        att = { id: b.att.id, name: meta.name, type: meta.type, size: meta.size, ...(meta.parts > 1 ? { parts: meta.parts } : {}) };
        await M.setJSON("m/" + b.att.id, { ...meta, used: 1 });
      }
      let poll = null;
      if (b.poll) {
        const q = clip(b.poll.q, 200), opts = (Array.isArray(b.poll.opts) ? b.poll.opts : []).map((x) => clip(x, 100)).filter(Boolean).slice(0, 10);
        if (!q || opts.length < 2) return err("poll");
        poll = { q, opts, anon: b.poll.anon !== false, multi: !!b.poll.multi, votes: {}, end: pollEnd(b.poll.h) };
      }
      let re = null;
      if (b.re && String(b.re).startsWith(cid + ":")) { const rm = await C.get(String(b.re), { type: "json" }); if (rm) { const rn = rm.from === me.id ? me.name : dA.sup && me.id === dA.sup ? SUPU.name : (other && rm.from === other.id ? other.name : ""); re = { k: String(b.re), name: rn, text: String(rm.text || (rm.att ? rm.att.name : rm.poll ? rm.poll.q : "")).slice(0, 80) }; } }
      if (!text && !att && !poll) return err("text");
      await dmPost(cid, dA, { from: me.id, text, ts: Date.now(), att, re, poll });
      return json({ ok: true });
    }
  }
  return err("notfound", 404);
}
