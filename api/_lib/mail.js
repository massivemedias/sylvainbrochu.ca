// Accès à la boîte Gmail où arrivent les courriels de info@sylvainbrochu.ca (IMAP pour lire, SMTP pour envoyer).
// Le code ne lit que les courriels envoyés à info@ ou depuis info@, et les messages du formulaire du site.
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { simpleParser } from "mailparser";
import { readFile } from "node:fs/promises";
import { cmd, lireJSON } from "./kv.js";
import { REGLAGES, CVS_DEPART } from "./defauts.js";

const UTILISATEUR = process.env.MAIL_USER || "sylvain@cartel.ca";
// Un mot de passe d'application Gmail fait 16 lettres. Si la valeur collée est plus longue
// (collée plusieurs fois, ou avec du texte autour), on essaie chaque bloc de 16 lettres.
const BRUT = (process.env.MAIL_APP_PASSWORD || "").replace(/\s+/g, "");
const CANDIDATS = [...new Set([
  ...(BRUT.length > 16 ? (BRUT.match(/[a-z]{16}/gi) || []) : []),
  BRUT,
])].filter(Boolean);
let MOT_DE_PASSE = CANDIDATS[0] || "";
let motVerifie = CANDIDATS.length <= 1;
// Envoi par Resend (API HTTP, aucune dependance) : le compte Gmail de Sylvain n'autorise pas
// l'envoi au nom de info@sylvainbrochu.ca, son domaine Workspace bloque le SMTP externe.
const RESEND = (process.env.RESEND_API_KEY || "").trim();
export const envoiResendPret = () => Boolean(RESEND);
export const courrielPret = () => Boolean(MOT_DE_PASSE || RESEND);
const INFO = "info@sylvainbrochu.ca";

async function connecter() {
  let essais = motVerifie ? [MOT_DE_PASSE] : CANDIDATS;
  if (!motVerifie) {
    // Le bon bloc est mémorisé pour que les nouvelles instances ne refassent pas tous les essais.
    const i = Number(await cmd("GET", "sb:mail:bloc").catch(() => null));
    if (Number.isInteger(i) && CANDIDATS[i]) essais = [CANDIDATS[i], ...CANDIDATS.filter((_, k) => k !== i)];
  }
  let derniere;
  for (const pass of essais) {
    for (let tentative = 0; tentative < 2; tentative++) {
      const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: UTILISATEUR, pass }, logger: false });
      try {
        await client.connect();
        if (!motVerifie) await cmd("SET", "sb:mail:bloc", String(CANDIDATS.indexOf(pass))).catch(() => null);
        MOT_DE_PASSE = pass; motVerifie = true;
        return client;
      } catch (e) {
        derniere = e;
        if (e.authenticationFailed) break;
        if (tentative === 0) { await new Promise((r) => setTimeout(r, 800)); continue; }
        throw e;
      }
    }
  }
  throw derniere;
}

export const FILTRES = {
  recus: `(to:${INFO} OR cc:${INFO} OR deliveredto:${INFO} OR (from:submissions@formsubmit.co sylvainbrochu) OR subject:"Sylvain Brochu") -from:${INFO} -from:${UTILISATEUR} -label:sylvain-alertes -in:drafts -in:spam -in:trash`,
  envoyes: `from:${INFO} -in:drafts -in:trash -subject:"attend ma réponse" -subject:"attendent ma réponse" -subject:"attend ta réponse" -subject:"attendent ta réponse"`,
  brouillons: `from:${INFO}`,
};

async function reglages() {
  return { ...REGLAGES, ...(await lireJSON("sb:reglages", {})) };
}

export async function avecImap(fn) {
  if (!MOT_DE_PASSE) throw new Error("COURRIEL_ABSENT");
  for (let essai = 0; ; essai++) {
    const client = await connecter();
    try { return await fn(client); }
    catch (e) {
      // Gmail renvoie parfois « Command failed » au premier échange d'une connexion neuve : on refait une fois.
      if (essai === 0 && !e.authenticationFailed && /Command failed/i.test(String(e.message))) { console.error("IMAP, nouvel essai :", e.message, e.responseText || ""); continue; }
      throw e;
    }
    finally { try { await client.logout(); } catch { /* déjà fermé */ } }
  }
}

async function chemins(client) {
  const l = await client.list();
  const trouver = (u, defaut) => (l.find((b) => b.specialUse === u) || {}).path || defaut;
  return { tous: trouver("\\All", "[Gmail]/All Mail"), envoyes: trouver("\\Sent", "[Gmail]/Sent Mail"), brouillons: trouver("\\Drafts", "[Gmail]/Drafts"), corbeille: trouver("\\Trash", "[Gmail]/Trash") };
}

const adresses = (a) => (a || []).map((x) => ({ nom: x.name || "", courriel: (x.address || "").toLowerCase() }));
const resume = (m) => ({
  uid: m.uid, fil: m.threadId ? String(m.threadId) : "", date: (m.internalDate || m.envelope?.date || new Date()).toISOString(),
  sujet: m.envelope?.subject || "(sans objet)", de: adresses(m.envelope?.from), a: adresses(m.envelope?.to), cc: adresses(m.envelope?.cc),
  idMessage: m.envelope?.messageId || "", lu: m.flags ? m.flags.has("\\Seen") : true, taille: m.size || 0,
});

async function chercher(client, chemin, gmraw, max) {
  const lock = await client.getMailboxLock(chemin);
  try {
    const uids = (await client.search({ gmraw }, { uid: true })) || [];
    const choix = uids.sort((a, b) => b - a).slice(0, max);
    if (!choix.length) return [];
    const out = [];
    for await (const m of client.fetch(choix, { uid: true, envelope: true, flags: true, internalDate: true, threadId: true, size: true }, { uid: true })) out.push(resume(m));
    return out.sort((a, b) => b.date.localeCompare(a.date));
  } finally { lock.release(); }
}

export async function liste(dossier, q = "", max = 60) {
  return avecImap(async (client) => {
    const c = await chemins(client);
    const filtre = FILTRES[dossier] || FILTRES.recus;
    const gmraw = q ? `${filtre} ${q}` : filtre;
    return chercher(client, dossier === "brouillons" ? c.brouillons : c.tous, gmraw, max);
  });
}

// Alertes d'emploi des grands sites (reçues sur info@) : lues pour l'onglet Offres.
// Celles qui contiennent des offres reçoivent le libellé sylvain-alertes et ne s'affichent plus dans Reçus.
const SITES_ALERTE = ["indeed.com", "linkedin.com", "glassdoor.com", "glassdoor.ca", "jobboom.com", "jobillico.com", "talent.com", "eluta.ca", "jobbank.gc.ca", "guichetemplois.gc.ca", "monster.ca", "workopolis.com", "ziprecruiter.com", "simplyhired.com", "careerjet.ca"];
export async function alertesEmploi(analyser, { jours = 21, max = 30 } = {}) {
  return avecImap(async (client) => {
    const c = await chemins(client);
    const gmraw = `(to:${INFO} OR cc:${INFO} OR deliveredto:${INFO} OR label:sylvain-alertes) from:(${SITES_ALERTE.join(" OR ")}) newer_than:${jours}d -in:spam -in:trash`;
    const lock = await client.getMailboxLock(c.tous);
    try {
      const uids = ((await client.search({ gmraw }, { uid: true })) || []).sort((a, b) => b - a).slice(0, max);
      if (!uids.length) return { offres: [], lus: 0 };
      const bruts = [];
      for await (const m of client.fetch(uids, { uid: true, source: true, internalDate: true, labels: true }, { uid: true })) bruts.push(m);
      const offres = []; const aRanger = [];
      for (const m of bruts) {
        let p; try { p = await simpleParser(m.source); } catch { continue; }
        const msg = { uid: m.uid, de: (p.from?.value?.[0]?.address || "").toLowerCase(), sujet: p.subject || "", date: (m.internalDate || p.date || new Date()).toISOString(), html: p.html || p.textAsHtml || "" };
        const l = analyser(msg) || [];
        if (l.length) { offres.push(...l); if (!(m.labels && m.labels.has("sylvain-alertes"))) aRanger.push(m.uid); }
      }
      if (aRanger.length) {
        try { await client.messageFlagsAdd(aRanger, ["sylvain-alertes"], { uid: true, useLabels: true }); }
        catch (e) { console.error("Libellé sylvain-alertes :", e.message); }
      }
      return { offres, lus: uids.length };
    } finally { lock.release(); }
  });
}

async function source(client, chemin, uid) {
  const lock = await client.getMailboxLock(chemin);
  try {
    const m = await client.fetchOne(String(uid), { uid: true, source: true, flags: true, threadId: true, envelope: true }, { uid: true });
    if (!m) throw new Error("Courriel introuvable");
    return m;
  } finally { lock.release(); }
}

// Vérifie qu'un message relève bien de info@ avant de l'ouvrir.
function autorise(p) {
  const tout = [p.from, p.to, p.cc, p.bcc].flatMap((x) => (x ? x.value : [])).map((x) => (x.address || "").toLowerCase());
  const formulaire = tout.includes("submissions@formsubmit.co") && /sylvainbrochu/i.test(p.subject || "");
  const viaInfo = /info@sylvainbrochu\.ca/i.test(String(p.headers.get("delivered-to") || "")) || /info@sylvainbrochu\.ca/i.test(String(p.headers.get("x-forwarded-to") || ""));
  // Les accusés de réception automatiques partent parfois vers la boîte Gmail au lieu de info@ : on les reconnaît à l'objet.
  const sujetCandidature = /Sylvain Brochu/i.test(p.subject || "");
  return tout.includes(INFO) || formulaire || viaInfo || sujetCandidature;
}

export async function lire(dossier, uid) {
  return avecImap(async (client) => {
    const c = await chemins(client);
    const chemin = dossier === "brouillons" ? c.brouillons : c.tous;
    const m = await source(client, chemin, uid);
    const p = await simpleParser(m.source);
    if (!autorise(p)) throw new Error("Ce courriel ne concerne pas info@sylvainbrochu.ca");
    if (dossier === "recus" && !(m.flags && m.flags.has("\\Seen"))) {
      const lock = await client.getMailboxLock(chemin);
      try { await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }); } finally { lock.release(); }
    }
    const x = (v) => (v ? v.value.map((a) => ({ nom: a.name || "", courriel: (a.address || "").toLowerCase() })) : []);
    return {
      uid: m.uid, fil: m.threadId ? String(m.threadId) : "", sujet: p.subject || "(sans objet)", date: (p.date || new Date()).toISOString(),
      de: x(p.from), a: x(p.to), cc: x(p.cc), cci: x(p.bcc), idMessage: p.messageId || "", references: [].concat(p.references || []),
      texte: p.text || "", html: p.html || "",
      pieces: (p.attachments || []).filter((a) => a.contentDisposition !== "inline" || !a.cid).map((a, i) => ({ index: i, nom: a.filename || `piece-${i + 1}`, type: a.contentType, taille: a.size })),
    };
  });
}

export async function piece(dossier, uid, index) {
  return avecImap(async (client) => {
    const c = await chemins(client);
    const m = await source(client, dossier === "brouillons" ? c.brouillons : c.tous, uid);
    const p = await simpleParser(m.source);
    if (!autorise(p)) throw new Error("Accès refusé");
    const a = (p.attachments || []).filter((x) => x.contentDisposition !== "inline" || !x.cid)[Number(index)];
    if (!a) throw new Error("Pièce introuvable");
    return { nom: a.filename || "piece", type: a.contentType || "application/octet-stream", contenu: a.content };
  });
}

// ---------- CV en pièce jointe ----------
// Les versions de CV sont celles que Sylvain a créées dans l'admin : le nom du fichier vient
// de la liste enregistrée, pas d'une liste figée dans le code.
export async function pdfCV(version) {
  let liste = CVS_DEPART;
  try { const l = await lireJSON("sb:cvs", null); if (Array.isArray(l) && l.length) liste = l; } catch { /* sans Redis */ }
  const v = /^[a-z0-9][a-z0-9-]{1,23}$/.test(String(version)) && liste.some((x) => x.v === version) ? version : "carriere";
  const nom = (liste.find((x) => x.v === v) || {}).fichier || `Sylvain-Brochu-CV-${v}.pdf`;
  const b64 = await cmd("GET", `sb:cvpdf:${v}`);
  if (b64) return { nom, contenu: Buffer.from(b64, "base64") };
  return { nom, contenu: await readFile(new URL(`../_fichiers/cv-${v}.pdf`, import.meta.url)) };
}

// Texte simple vers HTML : paragraphes, liens web, courriels et téléphone cliquables.
const echapper = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function lier(s) {
  return s
    .replace(/\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)])/gi, (u) => `<a href="${/^www\./i.test(u) ? "https://" + u : u}">${u}</a>`)
    .replace(/(^|[\s(>])([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi, (_, a, e) => `${a}<a href="mailto:${e}">${e}</a>`)
    .replace(/(^|[\s(>])(\d{3}-\d{3}-\d{4})\b/g, (_, a, t) => `${a}<a href="tel:+1${t.replace(/-/g, "")}">${t}</a>`);
}
export function versHtml(texte) {
  const blocs = String(texte || "").replace(/\r/g, "").trim().split(/\n{2,}/);
  return `<div dir="ltr">${blocs.map((b) => `<p>${lier(echapper(b)).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;
}

// Un brouillon doit garder la Cci, que MailComposer retire par défaut.
async function brutBrouillon(msg) {
  const noeud = new MailComposer(msg).compile();
  noeud.keepBcc = true;
  return noeud.build();
}

async function composer(m) {
  const r = await reglages();
  const pieces = [];
  if (["carriere", "barman", "service"].includes(m.piece)) {
    const f = await pdfCV(m.piece);
    pieces.push({ filename: f.nom, content: f.contenu, contentType: "application/pdf" });
  }
  (m.piecesJointes || []).forEach((p) => pieces.push({ filename: p.nom, content: Buffer.from(p.contenu, "base64"), contentType: p.type || "application/octet-stream" }));
  const liste = (v) => (Array.isArray(v) ? v : String(v || "").split(/[,;]/)).map((x) => x.trim()).filter(Boolean);
  return {
    from: { name: r.expediteurNom || "Sylvain Brochu", address: r.expediteur || INFO },
    to: liste(m.a), cc: liste(m.cc), bcc: liste(m.cci),
    subject: m.sujet || "", text: m.texte || "",
    html: m.html || (m.texte ? versHtml(m.texte) : undefined),
    inReplyTo: m.enReponseA || undefined,
    references: m.references && m.references.length ? m.references : (m.enReponseA ? [m.enReponseA] : undefined),
    attachments: pieces,
  };
}

// Envoi par l'API Resend. Le domaine sylvainbrochu.ca y est verifie (DKIM + return-path),
// donc le courriel part vraiment de info@sylvainbrochu.ca et les reponses reviennent a Sylvain.
async function envoiResend(msg) {
  const ad = (x) => (typeof x === "string" ? x : x && x.address ? x.address : "");
  const expAdresse = /@sylvainbrochu\.ca$/i.test(ad(msg.from)) ? ad(msg.from) : INFO;
  const expNom = (msg.from && msg.from.name) || "Sylvain Brochu";
  const corps = {
    from: `${expNom} <${expAdresse}>`,
    to: (msg.to || []).map(ad).filter(Boolean),
    subject: msg.subject || "",
    reply_to: expAdresse,
  };
  if ((msg.cc || []).length) corps.cc = msg.cc.map(ad).filter(Boolean);
  if ((msg.bcc || []).length) corps.bcc = msg.bcc.map(ad).filter(Boolean);
  if (msg.text) corps.text = msg.text;
  if (msg.html) corps.html = msg.html;
  const entetes = { ...(msg.headers || {}) };
  if (msg.inReplyTo) entetes["In-Reply-To"] = msg.inReplyTo;
  if (msg.references && msg.references.length) entetes.References = [].concat(msg.references).join(" ");
  if (Object.keys(entetes).length) corps.headers = entetes;
  if ((msg.attachments || []).length) {
    corps.attachments = msg.attachments.map((a) => ({
      filename: a.filename,
      content: Buffer.isBuffer(a.content) ? a.content.toString("base64") : Buffer.from(a.content).toString("base64"),
    }));
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify(corps),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend (${r.status}) : ${j.message || j.name || "envoi refuse"}`);
  return { idMessage: j.id ? `<${j.id}@resend>` : "", acceptes: corps.to };
}

function transport() {
  if (!MOT_DE_PASSE) throw new Error("COURRIEL_ABSENT");
  return nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: UTILISATEUR, pass: MOT_DE_PASSE } });
}

export async function envoyer(m) {
  const msg = await composer(m);
  if (!msg.to.length) throw new Error("Aucun destinataire");
  if (RESEND) return envoiResend(msg);
  if (!motVerifie) await avecImap(async () => null);
  const info = await transport().sendMail(msg);
  return { idMessage: info.messageId, acceptes: info.accepted };
}

export async function brouillon(m) {
  const msg = await composer(m);
  const brut = await brutBrouillon(msg);
  return avecImap(async (client) => {
    const c = await chemins(client);
    const r = await client.append(c.brouillons, brut, ["\\Draft", "\\Seen"]);
    return { uid: r && r.uid ? r.uid : null };
  });
}

export async function envoyerBrouillon(uid) {
  return avecImap(async (client) => {
    const c = await chemins(client);
    const m = await source(client, c.brouillons, uid);
    const p = await simpleParser(m.source);
    if (!autorise(p)) throw new Error("Ce brouillon n'est pas un courriel de info@sylvainbrochu.ca");
    const x = (v) => (v ? v.value.map((a) => a.address).filter(Boolean) : []);
    const r = await reglages();
    const info = await transport().sendMail({
      from: { name: r.expediteurNom || "Sylvain Brochu", address: INFO },
      to: x(p.to), cc: x(p.cc), bcc: x(p.bcc), subject: p.subject || "", text: p.text || "", html: p.html || undefined,
      inReplyTo: p.inReplyTo || undefined, references: p.references || undefined,
      attachments: (p.attachments || []).map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, cid: a.cid })),
    });
    const lock = await client.getMailboxLock(c.brouillons);
    try { await client.messageDelete(String(uid), { uid: true }); } finally { lock.release(); }
    return { idMessage: info.messageId, a: x(p.to) };
  });
}

export async function supprimerBrouillon(uid) {
  return avecImap(async (client) => {
    const c = await chemins(client);
    const m = await source(client, c.brouillons, uid);
    const p = await simpleParser(m.source);
    if (!autorise(p)) throw new Error("Accès refusé");
    const lock = await client.getMailboxLock(c.brouillons);
    try { await client.messageDelete(String(uid), { uid: true }); } finally { lock.release(); }
    return { ok: true };
  });
}

// Pour chaque adresse de candidature : dernier envoi depuis info@, dernière réponse reçue, brouillon en attente.
export async function synchroniser(liste) {
  const propres = [...new Set((liste || []).map((x) => String(x).trim().toLowerCase()).filter((x) => /@/.test(x)))].slice(0, 60);
  return avecImap(async (client) => {
    const c = await chemins(client);
    const out = {};
    const lockTous = await client.getMailboxLock(c.tous);
    try {
      for (const ad of propres) {
        const r = { envois: [], reponses: [], brouillons: 0 };
        const env = (await client.search({ gmraw: `from:${INFO} to:${ad} -in:drafts` }, { uid: true })) || [];
        if (env.length) for await (const m of client.fetch(env.slice(-10), { uid: true, envelope: true, internalDate: true }, { uid: true })) r.envois.push({ date: m.internalDate.toISOString(), sujet: m.envelope.subject, idMessage: m.envelope.messageId, uid: m.uid });
        const rep = (await client.search({ gmraw: `from:${ad} -in:drafts` }, { uid: true })) || [];
        if (rep.length) for await (const m of client.fetch(rep.slice(-10), { uid: true, envelope: true, internalDate: true }, { uid: true })) r.reponses.push({ date: m.internalDate.toISOString(), sujet: m.envelope.subject, uid: m.uid });
        r.envois.sort((a, b) => a.date.localeCompare(b.date)); r.reponses.sort((a, b) => a.date.localeCompare(b.date));
        out[ad] = r;
      }
    } finally { lockTous.release(); }
    const lockB = await client.getMailboxLock(c.brouillons);
    try {
      for (const ad of propres) {
        const b = (await client.search({ gmraw: `to:${ad}` }, { uid: true })) || [];
        out[ad].brouillons = b.length;
        out[ad].brouillonUids = b;
      }
    } finally { lockB.release(); }
    return out;
  });
}

// Crée dans Gmail les brouillons des candidatures « Brouillon prêt » qui n'en ont pas encore.
export async function recreerBrouillons(candidatures, remplacer = false) {
  const r = await reglages();
  const sig = r.signature || "";
  const liste = (candidatures || []).filter((c) => c && c.statut === "brouillon" && /@/.test(c.courriel || "") && c.texte);
  const out = { crees: [], deja: [] };
  if (!liste.length) return out;
  await avecImap(async (client) => {
    const ch = await chemins(client);
    const lock = await client.getMailboxLock(ch.brouillons);
    try {
      for (const c of liste) {
        const ad = c.courriel.trim().toLowerCase();
        const existe = (await client.search({ gmraw: `to:${ad} from:${INFO}` }, { uid: true })) || [];
        if (existe.length && !remplacer) { out.deja.push(ad); continue; }
        if (existe.length) await client.messageDelete(existe, { uid: true });
        const texte = sig && !c.texte.includes(sig.split("\n")[0] + "\n") ? `${c.texte.trimEnd()}\n\n${sig}` : c.texte;
        const msg = await composer({ a: ad, cci: r.cci || "", sujet: c.objet || "", texte, piece: c.cv || "carriere" });
        const brut = await brutBrouillon(msg);
        await client.append(ch.brouillons, brut, ["\\Draft", "\\Seen"]);
        out.crees.push(ad);
      }
    } finally { lock.release(); }
  });
  return out;
}

// ---------- Courriels qui attendent ma réponse ----------
// Important : l'expéditeur est lié à une candidature (même adresse ou même domaine d'entreprise),
// ou info@ lui a déjà écrit (c'est une réponse), ou c'est un message du formulaire du site.
// Répondu : info@ a écrit à cette adresse après la réception. Les accusés de réception automatiques sont ignorés.
const AUTO = /(no-?reply|do-?not-?reply|ne-?pas-?repondre|nepasrepondre|notification|mailer-daemon|postmaster|bounce|newsletter|jobalert|alerts?@|calendar)/i;
const ACCUSE = /(accus[ée] de r[ée]ception|nous avons (bien )?re[çc]u|we (have )?received your|thank you for (your )?appl|thanks for (your )?appl|merci (pour|de) (votre|ta) (candidature|int[ée]r[êe]t)|confirmation de (votre )?candidature|application (received|confirmation)|candidature (bien )?re[çc]ue|out of office|absence du bureau|r[ée]ponse automatique|automatic reply)/i;
const WEBMAIL = /^(gmail|hotmail|outlook|live|yahoo|icloud|me|videotron|bell|sympatico|msn|aol|proton|protonmail)\./i;
export async function aRepondre(candidatures = [], options = {}) {
  return avecImap((client) => aRepondreAvec(client, candidatures, options));
}
export async function aRepondreAvec(client, candidatures = [], { jours = 7 } = {}) {
  {
    const c = await chemins(client);
    const lock = await client.getMailboxLock(c.tous);
    try {
      const uids = ((await client.search({ gmraw: `${FILTRES.recus} newer_than:${jours}d` }, { uid: true })) || []).sort((a, b) => b - a).slice(0, 40);
      if (!uids.length) return [];
      const msgs = [];
      for await (const m of client.fetch(uids, { uid: true, envelope: true, internalDate: true, flags: true }, { uid: true })) msgs.push(m);
      msgs.sort((a, b) => b.internalDate - a.internalDate);
      const cands = (candidatures || []).filter((x) => x && /@/.test(x.courriel || ""));
      const trouver = async (gmraw) => ((await client.search({ gmraw }, { uid: true })) || []).length > 0;
      const out = []; const vus = new Set();
      for (const m of msgs) {
        const de = (m.envelope?.from || [])[0] || {};
        const deAd = String(de.address || "").toLowerCase();
        const formulaire = deAd === "submissions@formsubmit.co";
        const corr = formulaire ? (m.envelope?.replyTo || [])[0] || {} : de;
        const ad = String(corr.address || "").toLowerCase();
        const sujet = m.envelope?.subject || "(sans objet)";
        if (!ad || ad === INFO || ad === UTILISATEUR.toLowerCase() || AUTO.test(ad) || ACCUSE.test(sujet)) continue;
        if (vus.has(ad)) continue; // seul le dernier message de chaque personne compte
        vus.add(ad);
        const dom = ad.split("@")[1] || "";
        const cand = cands.find((x) => x.courriel.trim().toLowerCase() === ad) || (dom && !WEBMAIL.test(dom) ? cands.find((x) => x.courriel.trim().toLowerCase().endsWith("@" + dom)) : null);
        const recu = m.internalDate instanceof Date ? m.internalDate : new Date(m.internalDate || Date.now());
        if (cand && ["refus", "ferme"].includes(cand.statut)) continue; // dossier clos : ne pas réclamer de réponse
        if (await trouver(`from:${INFO} to:${ad} after:${Math.floor(recu.getTime() / 1000)} -in:drafts`)) continue; // déjà répondu
        const important = Boolean(cand) || formulaire || (await trouver(`from:${INFO} to:${ad} -in:drafts`)) || (dom && !WEBMAIL.test(dom) && (await trouver(`from:${INFO} to:${dom} -in:drafts`)));
        if (!important) continue;
        out.push({ uid: m.uid, idMessage: m.envelope?.messageId || String(m.uid), date: recu.toISOString(), sujet, de: { nom: corr.name || de.name || "", courriel: ad }, entreprise: cand ? cand.entreprise : "", candidatureId: cand ? cand.id : "", formulaire, lu: m.flags ? m.flags.has("\\Seen") : true });
      }
      return out;
    } finally { lock.release(); }
  }
}

// Courriel de rappel à Sylvain (et aux adresses choisies dans Réglages), avec un lien direct vers chaque courriel.
export function texteRappel(liste, maintenant = Date.now()) {
  const qui = (x) => (x.de.nom ? `${x.de.nom}${x.entreprise ? ` (${x.entreprise.split(" (")[0]})` : ""}` : x.entreprise ? x.entreprise.split(" (")[0] : x.de.courriel);
  const age = (iso) => { const h = Math.max(1, Math.round((maintenant - Date.parse(iso)) / 3600e3)); return h < 24 ? `${h} h` : `${Math.round(h / 24)} jour${Math.round(h / 24) > 1 ? "s" : ""}`; };
  const lien = (x) => `https://www.sylvainbrochu.ca/admin/#courriels/recus:${x.uid}`;
  const sujet = liste.length === 1 ? `Rappel : ${qui(liste[0])} attend ta réponse` : `Rappel : ${liste.length} courriels attendent ta réponse`;
  const intro = liste.length === 1 ? "Bonjour Sylvain, ce courriel attend ta réponse :" : "Bonjour Sylvain, ces courriels attendent ta réponse :";
  const lignes = liste.map((x) => `- ${qui(x)}, « ${x.sujet} », reçu il y a ${age(x.date)}${x.formulaire ? " (formulaire de ton site)" : ""}\n  Lire et répondre : ${lien(x)}`);
  const text = `${intro}\n\n${lignes.join("\n\n")}\n\nRépondre vite fait bonne impression. Réponds depuis ton espace : la réponse part de info@sylvainbrochu.ca.\n\n--\nRappel automatique de ton espace sylvainbrochu.ca/admin (réglable dans Réglages).`;
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#1d1a20;max-width:560px">
<p style="margin:0 0 14px">${echapper(intro)}</p>
${liste.map((x) => `<div style="border:1px solid #e3ddd3;border-left:4px solid #c8a26b;border-radius:8px;padding:12px 14px;margin:0 0 10px">
<b>${echapper(qui(x))}</b><br><span style="color:#6b635b">« ${echapper(x.sujet)} », reçu il y a ${age(x.date)}${x.formulaire ? " (formulaire de ton site)" : ""}</span><br>
<a href="${lien(x)}" style="display:inline-block;margin-top:10px;background:#c8a26b;color:#17151a;text-decoration:none;font-weight:600;padding:9px 16px;border-radius:6px">Lire et répondre</a></div>`).join("")}
<p style="margin:14px 0 0;color:#6b635b">Répondre vite fait bonne impression. Réponds depuis ton espace : la réponse part de info@sylvainbrochu.ca.</p>
<p style="margin:18px 0 0;font-size:12px;color:#9a9187">Rappel automatique de ton espace sylvainbrochu.ca/admin (réglable dans Réglages).</p></div>`;
  return { sujet, text, html };
}
export async function envoyerRappel(destinataires, liste) {
  const { sujet, text, html } = texteRappel(liste);
  const msg = { from: { name: "Rappel sylvainbrochu.ca", address: INFO }, to: [].concat(destinataires), subject: sujet, text, html, headers: { "X-SB-Rappel": "1" } };
  if (RESEND) return envoiResend(msg);
  if (!motVerifie) await avecImap(async () => null);
  const info = await transport().sendMail(msg);
  return { idMessage: info.messageId, acceptes: info.accepted };
}

export async function etat() {
  if (!MOT_DE_PASSE) return { pret: false, envoi: RESEND ? "resend" : null, raison: RESEND ? "Lecture de la boite non branchee (MAIL_APP_PASSWORD absent). L'envoi depuis info@sylvainbrochu.ca fonctionne." : "MAIL_APP_PASSWORD absent", boite: UTILISATEUR };
  try {
    const n = await avecImap(async (client) => { const c = await chemins(client); return c; });
    return { pret: true, boite: UTILISATEUR, dossiers: n };
  } catch (e) {
    console.error("IMAP etat :", e.message, e.responseText || "", e.serverResponseCode || "", e.code || "");
    const detail = [e.responseText, e.serverResponseCode, e.code].filter(Boolean).join(" | ");
    const raison = e.authenticationFailed ? `Gmail refuse le mot de passe d'application (${detail || e.message})` : (detail ? `${e.message} : ${detail}` : e.message);
    return { pret: false, raison, boite: UTILISATEUR, longueurMotDePasse: BRUT.length, essais: CANDIDATS.length };
  }
}
