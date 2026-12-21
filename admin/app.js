// Admin de sylvainbrochu.ca : recherche d'emploi de Sylvain Brochu.
import { genererPDF } from "./cvpdf.js";
import { creerBoutique } from "./boutique.js";
import { creerSite } from "./site.js";

// ---------- Outils ----------
const E = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const jour = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(d);
const ajouterJours = (iso, n) => { const d = new Date(iso.slice(0, 10) + "T12:00:00"); d.setDate(d.getDate() + n); return jour(d); };
const ecart = (a, b) => Math.round((new Date(b.slice(0, 10) + "T12:00:00") - new Date(a.slice(0, 10) + "T12:00:00")) / 86400e3);
function dateCourte(iso) { if (!iso) return ""; const d = new Date(iso.length <= 10 ? iso + "T12:00:00" : iso); return `${d.getDate()} ${MOIS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? " " + d.getFullYear() : ""}`; }
function dateHeure(iso) {
  if (!iso) return ""; const d = new Date(iso); const auj = jour() === jour(d);
  return auj ? d.toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) : dateCourte(iso);
}
function ilYa(t) { const s = Math.round((Date.now() - t) / 1000); if (s < 60) return "à l'instant"; if (s < 3600) return `il y a ${Math.round(s / 60)} min`; if (s < 86400) return `il y a ${Math.round(s / 3600)} h`; return dateCourte(new Date(t).toISOString()); }
const uid = () => Math.random().toString(36).slice(2, 10);
const domaine = (courriel) => (String(courriel || "").split("@")[1] || "").toLowerCase();

const STATUTS = [["a_preparer", "À envoyer"], ["brouillon", "Courriel prêt"], ["envoye", "Envoyée"], ["relance", "Relancée"], ["entrevue", "Entrevue"], ["offre", "Offre reçue"], ["refus", "Refus"], ["ferme", "Fermée"]];
const NOM_STATUT = Object.fromEntries(STATUTS);
const ACTIFS = ["envoye", "relance", "entrevue", "offre"];

const etat = {
  u: null, clientId: "", d: null, page: "tableau",
  stats: null, statsJours: 30, statsT: 0, offres: null, mail: null,
  boite: { dossier: "recus", listes: {}, ouvert: null, q: "" },
  cvOnglet: "carriere", filtre: "actifs", rech: "", profilOffres: "tous", rechOffres: "", journal: null,
  offresMaj: "", // "" | "en-cours" | "erreur" : mise à jour des offres en arrière-plan
  aRepondre: [], aRepondreT: 0, // courriels importants qui attendent ma réponse (api/rappels.js)
};

// Offres déjà vues dans ce navigateur : celles qui n'y sont pas sont marquées « Nouvelle » pendant toute la visite.
const VUES = (() => { try { const v = JSON.parse(localStorage.getItem("sb-offres-vues") || "null"); return v && Array.isArray(v.ids) ? { ids: new Set(v.ids), premiere: false } : { ids: new Set(), premiere: true }; } catch { return { ids: new Set(), premiere: true }; } })();
function estNouvelle(o) {
  if (o.sauvee) return false;
  if (VUES.premiere) return o.date ? Date.now() - Date.parse(o.date) < 3 * 86400e3 : false;
  return !VUES.ids.has(o.id);
}
// ---------- Classement des offres : poste, milieu, salaire, fraîcheur ----------
// Les offres carrière sous 60 000 $ par an (salaire connu) sont classées à part, en bas.
const SEUIL_SALAIRE = 60000;
const ROLE_FORT = /(directeur|directrice|direction|gestionnaire|chef de projets?|charg[ée]?\S*\s+de projets?|producteur|productrice|responsable des op[ée]rations|production manager|project manager|operations manager|head of production)/i;
const ROLE_MOYEN = /(coordonnat|responsable|superviseur|r[ée]gisseu|chef d.[ée]quipe|chef de d[ée]partement|chef\.fe)/i;
const ROLE_FAIBLE = /(adjoint|assistant|agent\b|agente|stagiaire|technicien|commis|pr[ée]pos[ée]|aide-|aide )/i;
const MILIEU = /(événement|evenement|évènement|event|spectacle|scène|scene|tournée|tournee|festival|exposition|musée|musee|muséal|scénograph|scenograph|théâtre|theatre|cirque|immersi|divertissement|entertainment|décor|decor|accessoir|sur mesure|fabrication|production audiovisuelle)/i;
const MILIEU_FAIBLE = /(cultur|arts?\b|diffusion|studio|atelier|installation|programmation)/i;
const HORS_MILIEU = /(alimentaire|usine|manufactur|construction|civil|g[ée]nie|financ|banque|bancaire|fiscal|comptab|informatique|logiciel|\bTI\b|pharma|chimique|plastique|m[ée]tal|entrep[ôo]t|transport routier|immobili|assurance)/i;
const TEMPO_FORT = /(barman|barmaid|bartender|mixolog|banquet|ma[îi]tre d.h[ôo]tel|sommelier)/i;
const sous60 = (o) => o.profil !== "temporaire" && o.sal && o.sal.max && o.sal.max < SEUIL_SALAIRE;
const joursDepuis = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 864e5 : null);
function pertinence(o) {
  const titre = `${o.titre || ""}`, ent = `${o.entreprise || ""}`, tout = `${titre} ${ent} ${o.resume || ""}`;
  let s = 0;
  const j = joursDepuis(o.date);
  if (j !== null && !Number.isNaN(j)) s += j <= 3 ? 2 : j <= 7 ? 1 : j > 30 ? -1 : 0;
  if (estNouvelle(o)) s += 1;
  if (o.echeance && o.echeance < jour()) s -= 6;
  if (o.methode === "courriel") s += 0.5;
  if (o.profil === "temporaire") return s + (TEMPO_FORT.test(titre) ? 2 : /serveu/i.test(titre) ? 1 : 0) - 1;
  s += ROLE_FORT.test(titre) ? 4 : ROLE_MOYEN.test(titre) ? 2 : 0;
  if (ROLE_FAIBLE.test(titre)) s -= 2;
  s += MILIEU.test(`${titre} ${ent}`) ? 3 : MILIEU_FAIBLE.test(`${titre} ${ent}`) || MILIEU.test(o.resume || "") ? 1 : 0;
  if (HORS_MILIEU.test(tout) && !MILIEU.test(`${titre} ${ent}`)) s -= 4;
  if (o.sal && o.sal.max) s += o.sal.max >= 90000 ? 3 : o.sal.max >= 75000 ? 2 : o.sal.max >= SEUIL_SALAIRE ? 1 : -6;
  return s;
}
const niveau = (o, s = pertinence(o)) => (o.profil === "temporaire" ? "" : s >= 8 && ROLE_FORT.test(o.titre || "") ? "Très intéressante" : s >= 5 ? "Intéressante" : "");
const fmtArgent = (n) => `${Math.round(n / 1000)} k$`;
function salaireCourt(o) {
  if (!o.sal) return /[1-9]/.test(o.salaire || "") ? o.salaire : "";
  const { min, max, unite } = o.sal;
  if (unite === "heure" && o.profil === "temporaire") return o.salaire;
  return `${min !== max ? fmtArgent(min) + " à " : ""}${fmtArgent(max)} par an${unite !== "an" ? " (estimé)" : ""}`;
}
function trierOffres(l) {
  const sc = new Map(l.map((o) => [o.id, pertinence(o)]));
  return l.slice().sort((a, b) => sc.get(b.id) - sc.get(a.id) || String(b.date || "").localeCompare(String(a.date || "")));
}
function noterVues(offres) {
  try {
    const avant = JSON.parse(localStorage.getItem("sb-offres-vues") || "null");
    const ids = new Set(avant && Array.isArray(avant.ids) ? avant.ids : []);
    offres.forEach((o) => ids.add(o.id));
    localStorage.setItem("sb-offres-vues", JSON.stringify({ ids: [...ids].slice(-3000), t: Date.now() }));
  } catch { /* stockage indisponible : pas de marque « Nouvelle » */ }
}

// ---------- API ----------
async function api(url, opts = {}) {
  const init = { credentials: "same-origin", method: opts.method || "GET", headers: {} };
  if (opts.body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
  const r = await fetch(url, init);
  if (r.status === 401) { etat.u = null; afficherConnexion(); throw new Error("Session expirée, reconnecte-toi."); }
  const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.message || j.erreur || r.statusText); e.code = j.erreur; throw e; }
  return j;
}
const minuteurs = {};
function sauver(cle, delai = 0) {
  clearTimeout(minuteurs[cle]);
  const go = async () => { try { await api(`/api/donnees/?cle=${cle}`, { method: "PUT", body: etat.d[cle] }); } catch (e) { toast("Pas enregistré : " + e.message, true); } };
  if (delai) minuteurs[cle] = setTimeout(go, delai); else return go();
}
function toast(msg, erreur = false) {
  const t = document.createElement("div"); t.className = "toast" + (erreur ? " erreur" : ""); t.textContent = msg;
  $("#toasts").appendChild(t); setTimeout(() => t.remove(), erreur ? 6000 : 3200);
}

// ---------- Icônes ----------
const I = {
  tableau: '<path d="M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z"/>',
  candidatures: '<path d="M4 7h16v12H4zM9 7V5h6v2M4 12h16"/>',
  courriels: '<path d="M3 5h18v14H3z"/><path d="m3 6 9 7 9-7"/>',
  offres: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  cv: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  modeles: '<path d="M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z"/>',
  boutique: '<path d="M12 6.5a2 2 0 1 1 2-2"/><path d="M12 6.5v1.2L3 15.5h18l-9-7.8"/><path d="M5 15.5v4h14v-4"/>',
  site: '<path d="M3 5h18v14H3z"/><path d="M3 9h18M7 13h6M7 16h4"/><path d="m15.5 16.5 3-3"/>',
  reglages: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
};
const ico = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || ""}</svg>`;
// Pages principales, puis outils (plus discrets dans le menu).
const PAGES = [["tableau", "Aujourd'hui"], ["offres", "Offres d'emploi"], ["candidatures", "Mes candidatures"], ["courriels", "Mes courriels"], ["cv", "Mon CV"], ["boutique", "Ma boutique"], ["site", "Mon site"], ["stats", "Visites du site"], ["modeles", "Modèles de courriels"], ["reglages", "Réglages"]];
const OUTILS = ["stats", "modeles", "reglages"];

// ---------- Calculs sur les candidatures ----------
const R = () => Number(etat.d?.reglages?.relanceJours) || 7;
function relance(c) {
  if (!["envoye", "relance"].includes(c.statut) || c.reponseLe) return null;
  const base = c.relanceFaiteLe || c.envoyeLe; if (!base) return null;
  const due = ajouterJours(base, R());
  return { due, enRetard: due <= jour(), jours: ecart(jour(), due) };
}
const nomCourt = (c) => String(c.entreprise || "").split(" (")[0];
const methode = (c) => (c.courriel ? "courriel" : c.formulaire || c.lien ? "site" : "");
// Ce que j'ai à faire pour chaque candidature, avec un seul bouton.
const quiCourriel = (x) => (x.de.nom ? `${x.de.nom}${x.entreprise ? ` (${x.entreprise.split(" (")[0]})` : ""}` : x.entreprise ? x.entreprise.split(" (")[0] : x.de.courriel);
const depuis = (iso) => { const h = Math.floor((Date.now() - Date.parse(iso)) / 3600e3); return h < 1 ? "il y a moins d'une heure" : h < 24 ? `il y a ${h} h` : `il y a ${Math.floor(h / 24)} jour${Math.floor(h / 24) > 1 ? "s" : ""}`; };
function aFaire() {
  const out = boutique().taches(); const auj = jour();
  (etat.aRepondre || []).forEach((x) => {
    const c = x.candidatureId ? (etat.d.candidatures || []).find((y) => y.id === x.candidatureId) : null;
    if (c && ["refus", "ferme"].includes(c.statut)) return; // dossier clos : pas de tâche « Répondre »
    out.push({ type: "repondre", c, x, tri: x.date, texte: `Répondre à ${quiCourriel(x)}`, detail: `« ${x.sujet} », reçu ${depuis(x.date)}${x.formulaire ? " par le formulaire de ton site" : ""}. Répondre vite fait bonne impression.`, bouton: "Lire et répondre" });
  });
  (etat.d.candidatures || []).forEach((c) => {
    const r = relance(c); const ent = nomCourt(c);
    if (c.entrevueLe && c.entrevueLe.slice(0, 10) >= auj) out.push({ type: "entrevue", c, tri: c.entrevueLe, texte: `Entrevue chez ${ent}`, detail: `Le ${dateCourte(c.entrevueLe)}${c.entrevueLe.length > 10 ? " à " + c.entrevueLe.slice(11, 16) : ""}. Relis l'offre et ta lettre avant.`, bouton: "Ouvrir" });
    if (c.reponseLe && !c.reponseTraitee && ACTIFS.includes(c.statut)) out.push({ type: "reponse", c, tri: c.reponseLe, texte: `${ent} t'a répondu`, detail: `Le ${dateCourte(c.reponseLe)}. La réponse est dans tes courriels.`, bouton: "Lire la réponse" });
    if (r && r.enRetard) out.push({ type: "relance", c, tri: r.due, texte: `Relancer ${ent}`, detail: `Tu as postulé le ${dateCourte(c.envoyeLe)}, sans réponse. Ton courriel de relance est prêt.`, bouton: "Préparer la relance" });
    if (c.statut === "a_preparer") {
      const m = methode(c);
      out.push({ type: "postuler", c, tri: (c.echeance && c.echeance >= auj ? c.echeance : "9999") + (c.priorite || 3), texte: `Postuler chez ${ent}`, detail: `${c.poste ? posteCourt(c.poste) + ". " : ""}${m === "courriel" ? "Par courriel." : m === "site" ? "Sur le site de l'employeur." : ""}${c.echeance && c.echeance >= auj ? ` Date limite : ${dateCourte(c.echeance)}` : ""}`, bouton: "Postuler" });
    }
    if (c.statut === "brouillon") out.push({ type: "brouillon", c, tri: "9" + (c.priorite || 3), texte: `Envoyer ta candidature chez ${ent}`, detail: "Ton courriel est déjà prêt avec ton CV joint. Relis-le et envoie-le.", bouton: "Relire et envoyer" });
  });
  const ordre = { reservation: -1, repondre: -1, entrevue: 0, reponse: 1, relance: 2, postuler: 3, brouillon: 4 };
  return out.sort((a, b) => ordre[a.type] - ordre[b.type] || String(a.tri).localeCompare(String(b.tri)));
}
const posteCourt = (p) => { const s = String(p || "").replace(/\s+/g, " ").trim(); return s.length > 70 ? s.slice(0, 68).replace(/\s+\S*$/, "") + "..." : s; };
function noter(c, texte) { (c.historique = c.historique || []).unshift({ date: jour(), texte }); }
const candParCourriel = (adresse) => { const a = String(adresse || "").toLowerCase(); const d = domaine(a); return (etat.d.candidatures || []).find((c) => c.courriel && (c.courriel.toLowerCase() === a || (d && !/gmail|hotmail|outlook|yahoo|videotron|icloud/.test(d) && domaine(c.courriel) === d))); };

// ---------- Boutique Onomiko (admin/boutique.js) ----------
let modBoutique = null;
function boutique() {
  return modBoutique || (modBoutique = creerBoutique({ etat, E, $, api, toast, ouvrirModale, fermerModale, entete, ouvrirComposeur, dateHeure, rafraichirCompteurs: () => majCompteurs() }));
}

// ---------- Mon site (admin/site.js) ----------
let modSite = null;
function site() {
  return modSite || (modSite = creerSite({ etat, E, $, api, toast, ouvrirModale, fermerModale, entete }));
}

// ---------- Démarrage ----------
// Courriels factices lus par erreur sur certaines pages d'offres (ex. serviceomp@test957.com) : on les retire.
function nettoyer() {
  const FAUX = /@(test\d*\.|example\.|exemple\.|domain\.)/i; let n = 0;
  (etat.d.candidatures || []).forEach((c) => { if (c.courriel && FAUX.test(c.courriel) && !c.envoyeLe) { c.courriel = ""; if (!c.formulaire && c.lien) c.formulaire = c.lien; n++; } });
  const jwCand = (etat.d.candidatures || []).find((c) => c.id === "jackworld" || /jack\s*world/i.test(c.entreprise || ""));
  if (jwCand && jwCand.statut === "offre") {
    jwCand.statut = "refus";
    jwCand.reponseLe = "2026-11-05";
    jwCand.reponseTraitee = true;
    noter(jwCand, "Refus reçu le 5 nov. d'Isabelle Forget : sélectionné un autre candidat (conseil : mieux structurer la planification de projet et le suivi client).");
    n++;
  }
  if (n) sauver("candidatures");
}
async function demarrer() {
  try {
    const s = await api("/api/auth/");
    etat.clientId = s.clientId;
    if (!s.stockage) return afficherConnexion("Le stockage n'est pas encore branché. L'admin sera prête dès que Redis sera ajouté au projet Vercel.");
    if (!s.connecte) return afficherConnexion();
    etat.u = s.utilisateur;
    const r = await api("/api/donnees/?cle=tout");
    etat.d = r.donnees;
    nettoyer();
    rendreCoque();
    window.addEventListener("hashchange", allerA);
    // Quand on revient sur l'onglet, on recharge les données pour ne jamais travailler sur une copie périmée.
    let dernierRafraichissement = Date.now();
    const rafraichir = async () => {
      if (document.hidden || !$("#modale").hidden || Date.now() - dernierRafraichissement < 15000) return;
      const enCours = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if (enCours) return;
      dernierRafraichissement = Date.now();
      try { const n = await api("/api/donnees/?cle=tout"); etat.d = n.donnees; if (["tableau", "candidatures"].includes(etat.page)) rendrePage(); } catch { /* hors ligne */ }
      if (etat.mail?.pret && Date.now() - etat.aRepondreT > 5 * 60e3) chargerARepondre();
      boutique().charger().then((change) => { if (change && ["tableau", "boutique"].includes(etat.page) && $("#modale").hidden) rendrePage(); });
    };
    document.addEventListener("visibilitychange", rafraichir);
    window.addEventListener("focus", rafraichir);
    setInterval(rafraichir, 60000);
    allerA();
    boutique().charger().then((change) => { if (change && ["tableau", "boutique"].includes(etat.page) && $("#modale").hidden) rendrePage(); });
    const etatBoite = () => api("/api/courriels/?action=etat").then((m) => (m.pret ? m : new Promise((ok) => setTimeout(ok, 1500)).then(() => api("/api/courriels/?action=etat"))));
    etatBoite().then(async (m) => {
      etat.mail = m;
      if (m.pret) {
        chargerARepondre();
        await synchroniserBoite(false);
      }
      if (m.import && m.import.crees.length) toast(`${m.import.crees.length} brouillon${m.import.crees.length > 1 ? "s" : ""} de candidature recréé${m.import.crees.length > 1 ? "s" : ""} dans ${m.boite}.`);
      if (["courriels", "tableau"].includes(etat.page)) rendrePage();
    }).catch(() => { etat.mail = { pret: false, raison: "Erreur" }; });
  } catch (e) {
    $("#app").innerHTML = `<div class="connexion"><div class="boite"><div class="sb">SB</div><h1>Admin</h1><p class="alerte">${E(e.message)}</p></div></div>`;
  }
}

function afficherConnexion(message = "") {
  const pasConfig = !etat.clientId || etat.clientId.startsWith("__");
  $("#app").innerHTML = `<div class="connexion"><div class="boite">
    <div class="sb">SB</div>
    <h1>Recherche<br>d'emploi</h1>
    <p>Tes offres, tes candidatures, tes courriels de info@sylvainbrochu.ca et ton CV, au même endroit.</p>
    ${message ? `<p class="alerte">${E(message)}</p>` : ""}
    ${pasConfig ? `<p class="alerte">La connexion Google n'est pas encore configurée.</p>` : `<div id="g-btn"></div>`}
    <p class="note">Espace privé de Sylvain Brochu.</p>
    <p class="alerte" id="refus" hidden></p>
  </div></div>`;
  if (pasConfig) return;
  const go = () => {
    if (!window.google?.accounts?.id) return setTimeout(go, 200);
    google.accounts.id.initialize({ client_id: etat.clientId, callback: connecter, ux_mode: "popup", auto_select: false });
    google.accounts.id.renderButton($("#g-btn"), { theme: "filled_black", size: "large", text: "signin_with", shape: "rectangular", locale: "fr-CA", width: 300 });
  };
  go();
}

async function connecter(rep) {
  try {
    const r = await fetch("/api/auth/", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential: rep.credential }) });
    const j = await r.json();
    if (r.status === 403) { const el = $("#refus"); el.hidden = false; el.textContent = `L'adresse ${j.email} n'a pas accès à cette admin.`; return; }
    if (!r.ok) throw new Error(j.message || j.erreur || "Connexion impossible");
    location.reload();
  } catch (e) { const el = $("#refus"); if (el) { el.hidden = false; el.textContent = e.message; } }
}

async function deconnecter() {
  await fetch("/api/auth/", { method: "DELETE", credentials: "same-origin" });
  try { google.accounts.id.disableAutoSelect(); } catch { /* */ }
  location.reload();
}

// ---------- Coque ----------
function rendreCoque() {
  const u = etat.u;
  $("#app").innerHTML = `<div class="coque">
    <aside class="cote">
      <a class="marque" href="#tableau"><span class="sb">SB</span><span><b>Mon espace</b><small>Recherche d'emploi</small></span></a>
      <nav class="onglets" aria-label="Sections">${PAGES.map(([id, nom]) => `${id === OUTILS[0] ? '<span class="groupe-nav">Outils</span>' : ""}<a href="#${id}" data-p="${id}" class="${OUTILS.includes(id) ? "outil" : ""}">${ico(id)}<span>${nom}</span><i class="compte" data-c="${id}" hidden></i></a>`).join("")}</nav>
      <div class="qui">${u.photo ? `<img src="${E(u.photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar">${E((u.nom || u.email)[0])}</span>`}<span title="${E(u.email)}">${E(u.nom || u.email)}</span><button type="button" id="deco">Sortir</button></div>
    </aside>
    <main class="principal" id="page"></main>
  </div>`;
  $("#deco").onclick = deconnecter;
}
function majCompteurs() {
  const n = aFaire().length;
  const el = $('[data-c="tableau"]'); if (el) { el.hidden = !n; el.textContent = n; }
  const nl = (etat.boite.listes.recus || []).filter((m) => !m.lu).length;
  const em = $('[data-c="courriels"]'); if (em) { em.hidden = !nl; em.textContent = nl; }
  const no = etat.offres ? etat.offres.offres.filter((o) => estNouvelle(o) && !sous60(o) && !(etat.d["offres-masquees"] || []).includes(o.id)).length : 0;
  const nb = boutique().compte(); const eb = $('[data-c="boutique"]'); if (eb) { eb.hidden = !nb; eb.textContent = nb; eb.title = `${nb} demande${nb > 1 ? "s" : ""} de réservation`; }
  const eo = $('[data-c="offres"]'); if (eo) { eo.hidden = !no; eo.textContent = no; eo.title = `${no} nouvelle${no > 1 ? "s" : ""} offre${no > 1 ? "s" : ""}`; }
}
function allerA() {
  const [p, suite] = (location.hash || "#tableau").slice(1).split("/");
  const lien = p === "courriels" && /^(recus|envoyes|brouillons):\d+$/.test(suite || "") ? suite.split(":") : null;
  if (lien) { etat.boite.dossier = lien[0]; etat.boite.q = ""; etat.boite.ouvert = { dossier: lien[0], uid: Number(lien[1]) }; history.replaceState(null, "", "#courriels"); }
  etat.page = PAGES.some(([id]) => id === p) ? p : "tableau";
  $$(".onglets a").forEach((a) => a.setAttribute("aria-current", a.dataset.p === etat.page ? "page" : "false"));
  rendrePage();
  window.scrollTo(0, 0);
}
function rendrePage() {
  const f = { tableau: pTableau, candidatures: pCandidatures, courriels: pCourriels, offres: pOffres, cv: pCV, boutique: () => boutique().page(), site: () => site().page(), stats: pStats, modeles: pModeles, reglages: pReglages }[etat.page];
  f();
  majCompteurs();
}
const entete = (titre, sous, actions = "") => `<div class="entete"><div><h1>${titre}</h1>${sous ? `<p>${sous}</p>` : ""}</div><div class="actions">${actions}</div></div>`;

// ---------- Données distantes ----------
async function chargerStats(jours = etat.statsJours, force = false) {
  if (!force && etat.stats && etat.stats.jours === jours && Date.now() - etat.statsT < 60e3) return etat.stats;
  etat.stats = await api(`/api/stats/?jours=${jours}`); etat.statsT = Date.now(); etat.statsJours = jours;
  return etat.stats;
}
async function chargerBoite(dossier, force = false) {
  if (!force && etat.boite.listes[dossier] && !etat.boite.q) return etat.boite.listes[dossier];
  const r = await api(`/api/courriels/?action=liste&dossier=${dossier}&q=${encodeURIComponent(etat.boite.q)}`);
  etat.boite.listes[dossier] = r.messages; majCompteurs();
  return r.messages;
}
// Les offres gardées s'affichent tout de suite ; si elles ont plus d'une heure, une mise à jour part en arrière-plan.
// Courriels importants qui attendent ma réponse : en tête de l'accueil (et rappel par courriel, voir api/rappels.js).
async function chargerARepondre() {
  etat.aRepondreT = Date.now();
  try {
    const r = await api("/api/rappels/?action=liste");
    const avant = JSON.stringify((etat.aRepondre || []).map((x) => x.uid));
    etat.aRepondre = r.courriels || [];
    majCompteurs();
    const ecrit = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (avant !== JSON.stringify(etat.aRepondre.map((x) => x.uid)) && !ecrit && $("#modale").hidden && ["tableau", "candidatures"].includes(etat.page)) rendrePage();
  } catch { /* on réessaiera au prochain rafraîchissement */ }
}
async function chargerOffres(force = false) {
  if (!force && etat.offres) return etat.offres;
  if (force) { await mettreAJourOffres(true); return etat.offres; }
  etat.offres = await api("/api/offres/");
  if (Date.now() - Date.parse(etat.offres.maj) > 3600e3) mettreAJourOffres(); else if (etat.offres.aLire > 0) enrichirOffres();
  return etat.offres;
}
let majOffresEnCours = null;
function mettreAJourOffres(attendre = false) {
  if (!majOffresEnCours) {
    etat.offresMaj = "en-cours"; afficherEtatOffres();
    majOffresEnCours = api("/api/offres/?rafraichir=1").then((r) => {
      const avant = new Set((etat.offres?.offres || []).map((o) => o.id));
      const neuves = r.offres.filter((o) => !avant.has(o.id) && !sous60(o)).length;
      etat.offres = r; etat.offresMaj = "";
      if (r.aLire > 0) enrichirOffres();
      if (avant.size && neuves) toast(`${neuves} nouvelle${neuves > 1 ? "s" : ""} offre${neuves > 1 ? "s" : ""} pour toi.`);
      if (etat.page === "offres") listerOffres(); else if (etat.page === "tableau") offresAccueil();
      majCompteurs();
    }).catch(() => { etat.offresMaj = "erreur"; afficherEtatOffres(); }).finally(() => { majOffresEnCours = null; });
  }
  return attendre ? majOffresEnCours : null;
}
function afficherEtatOffres() {
  const el = $("#etat-off"); if (!el || !etat.offres && etat.offresMaj !== "en-cours") return;
  const o = etat.offres;
  el.innerHTML = etat.offresMaj === "en-cours" ? `<span class="tourne"></span> Recherche des nouvelles offres...`
    : etat.offresMaj === "erreur" ? `Mise à jour impossible pour l'instant. Offres du ${o ? dateHeure(o.maj) : ""}.`
    : enrichissementEnCours && o?.aLire ? `<span class="tourne"></span> Lecture des offres une à une : salaire et façon de postuler (${o.aLire} restantes)...`
    : o ? `Mises à jour ${ilYa(Date.parse(o.maj))}, ${o.etat.filter((x) => x.ok).length} recherches sur ${o.etat.length} réussies.` : "";
}
// Lecture des offres une à une côté serveur (salaire, date limite, courriel ou site), par lots, en arrière-plan.
let enrichissementEnCours = false;
async function enrichirOffres() {
  if (enrichissementEnCours) return; enrichissementEnCours = true; afficherEtatOffres();
  try {
    for (let i = 0; i < 8 && etat.offres?.aLire > 0; i++) {
      const avant = etat.offres.aLire;
      const r = await api("/api/offres/?enrichir=1");
      etat.offres = { ...r, offres: r.offres.map((o) => ({ ...o, geo: o.geo || (etat.offres.offres.find((x) => x.id === o.id) || {}).geo })) };
      afficherEtatOffres();
      if (r.aLire >= avant) break; // plus rien ne se lit pour l'instant
    }
  } catch { /* on réessaiera à la prochaine visite */ } finally {
    enrichissementEnCours = false; afficherEtatOffres();
    const lecture = $$(".detail-offre").some((d) => !d.hidden);
    if (etat.page === "offres" && !lecture) listerOffres(); else if (etat.page === "tableau") offresAccueil();
    majCompteurs();
  }
}

// ---------- Graphique ----------
// Graphique par jour : dessiné à la largeur réelle de son cadre (texte jamais étiré), redessiné si le cadre change.
const SERIES = new Map(); let obsGraph = null;
function graphique(serie) {
  const id = "g" + uid(); SERIES.set(id, serie || []);
  requestAnimationFrame(() => tracerGraphique(id));
  return `<div class="graph-boite" id="${id}"></div>
  <p class="aide legende-graph"><span class="lg-barre"></span> Pages vues <span class="lg-ligne"></span> Visiteurs</p>`;
}
function tracerGraphique(id) {
  const el = document.getElementById(id); if (!el) { SERIES.delete(id); return; }
  const cs = getComputedStyle(el);
  el._w = el.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0); el.innerHTML = svgGraphique(SERIES.get(id), el._w || 700);
  if (!obsGraph && "ResizeObserver" in window) obsGraph = new ResizeObserver((l) => l.forEach((e) => {
    const s2 = SERIES.get(e.target.id); const w = e.contentRect.width;
    if (!e.target.isConnected) { obsGraph.unobserve(e.target); SERIES.delete(e.target.id); return; }
    if (s2 && Math.abs((e.target._w || 0) - w) > 4) { e.target._w = w; e.target.innerHTML = svgGraphique(s2, w); }
  }));
  if (obsGraph) obsGraph.observe(el);
}
function svgGraphique(serie, largeur) {
  const w = Math.max(280, Math.round(largeur)), h = 210, g = 38, droite = 8, bas = 28, haut = 12, n = serie.length || 1;
  const brut = Math.max(4, ...serie.map((x) => Math.max(x.vues || 0, x.visiteurs || 0)));
  const p10 = 10 ** Math.floor(Math.log10(brut));
  const max = [1, 2, 2.5, 5, 10].map((k) => k * p10).find((v) => v >= brut);
  const bw = (w - g - droite) / n;
  const y = (v) => h - bas - (v / max) * (h - bas - haut);
  const cx = (i) => g + i * bw + bw / 2;
  const larg = Math.max(2, Math.min(26, bw * 0.68));
  const grille = [0, 0.5, 1].map((t) => `<line x1="${g}" x2="${w - droite}" y1="${y(max * t)}" y2="${y(max * t)}" stroke="rgba(23,21,26,${t ? 0.07 : 0.18})"/><text x="${g - 8}" y="${y(max * t) + 4}" font-size="11" text-anchor="end" fill="#9a9187">${Math.round(max * t)}</text>`).join("");
  const barres = serie.map((x, i) => (x.vues ? `<rect x="${cx(i) - larg / 2}" y="${y(x.vues)}" width="${larg}" height="${Math.max(1, h - bas - y(x.vues))}" rx="2" fill="#c8a26b"><title>${dateCourte(x.date)} : ${x.vues} pages vues, ${x.visiteurs} visiteurs</title></rect>` : "")).join("");
  const ligne = `<polyline points="${serie.map((x, i) => `${cx(i)},${y(x.visiteurs || 0)}`).join(" ")}" fill="none" stroke="#17151a" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`;
  const points = serie.map((x, i) => (x.visiteurs ? `<circle cx="${cx(i)}" cy="${y(x.visiteurs)}" r="2.6" fill="#17151a"><title>${dateCourte(x.date)} : ${x.visiteurs} visiteurs</title></circle>` : "")).join("");
  const nbEtiq = Math.max(2, Math.floor((w - g) / 84));
  const pas = Math.max(1, Math.ceil(n / nbEtiq));
  const etiq = serie.map((x, i) => {
    if ((n - 1 - i) % pas !== 0) return ""; // on part de la fin pour que le dernier jour soit toujours affiché
    const demi = 24; // demi-largeur approximative d'une date
    const [xx, ancre] = cx(i) + demi > w - droite ? [w - droite, "end"] : cx(i) - demi < g ? [g, "start"] : [cx(i), "middle"];
    return `<text x="${xx}" y="${h - 8}" font-size="11" text-anchor="${ancre}" fill="#6b635b">${dateCourte(x.date)}</text>`;
  }).join("");
  return `<svg class="graph" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Pages vues et visiteurs par jour">${grille}${barres}${ligne}${points}${etiq}</svg>`;
}
const barres = (liste, vide = "Aucune donnée pour cette période.") => {
  if (!liste || !liste.length) return `<p class="vide">${vide}</p>`;
  const max = liste[0][1] || 1;
  return `<div class="barres">${liste.slice(0, 10).map(([k, v]) => `<div><span title="${E(k)}">${E(k)}</span><b>${v}</b><i><b style="width:${(v / max) * 100}%"></b></i></div>`).join("")}</div>`;
};

// L'envoi depuis info@sylvainbrochu.ca passe par Resend : il marche meme si la lecture
// de la boite (IMAP) n'est pas branchee.
const peutEnvoyer = () => Boolean(etat.mail && (etat.mail.pret || etat.mail.envoi));

// ======================================================================
// TABLEAU DE BORD
// ======================================================================
async function synchroniserBoite(manuel = false) {
  if (!etat.mail?.pret) {
    if (manuel) toast("Boîte courriel non connectée.");
    return;
  }
  try {
    const [recus, envoyes] = await Promise.all([
      chargerBoite("recus", true),
      chargerBoite("envoyes", true),
    ]);
    let modifs = 0;
    const cands = etat.d.candidatures || [];
    const tCad = String.fromCharCode(0x2014);
    const tDemi = String.fromCharCode(0x2013);

    // 1. Analyse des courriels envoyés
    (envoyes || []).forEach((m) => {
      const dest = ((m.a || [])[0]?.courriel || "").toLowerCase();
      const dateIso = m.date ? m.date.slice(0, 10) : jour();

      if (dest === "pascale@tribu.co") {
        let c = cands.find((x) => x.id === "tribu" || /tribu/i.test(x.entreprise || ""));
        if (!c) {
          c = { id: "tribu", entreprise: "Tribu Expérientiel", poste: "Coordonnateur de production événementielle", ville: "Montréal", contrat: "Temps plein", type: "offre", priorite: 1, courriel: "pascale@tribu.co", cv: "carriere", statut: "envoye", envoyeLe: dateIso, historique: [{ date: dateIso, texte: "Candidature envoyée par courriel à pascale@tribu.co" }] };
          cands.push(c);
          modifs++;
        } else if (c.statut !== "envoye" || c.envoyeLe !== dateIso) {
          c.statut = "envoye"; c.envoyeLe = dateIso;
          noter(c, `Candidature confirmée envoyée le ${dateCourte(dateIso)}`);
          modifs++;
        }
      }

      if (dest.includes("marriott.com")) {
        let c = cands.find((x) => x.id === "sheraton" || /sheraton/i.test(x.entreprise || ""));
        if (c && c.statut !== "envoye") {
          c.statut = "envoye"; c.envoyeLe = dateIso;
          noter(c, `Candidature confirmée envoyée le ${dateCourte(dateIso)}`);
          modifs++;
        }
      }

      if (dest === "rh@vdmt.ca") {
        let c = cands.find((x) => x.id === "ville-mont-tremblant" || /ville de mont-tremblant/i.test(x.entreprise || ""));
        if (!c) {
          c = { id: "ville-mont-tremblant", entreprise: "Ville de Mont-Tremblant", poste: "Gestion de production, opérations et événements", ville: "Mont-Tremblant", type: "temporaire", priorite: 2, courriel: "rh@vdmt.ca", cv: "carriere", statut: "envoye", envoyeLe: dateIso, historique: [{ date: dateIso, texte: "Candidature spontanée envoyée par courriel à rh@vdmt.ca" }] };
          cands.push(c);
          modifs++;
        }
      }

      if (dest.includes("les7doigts.com")) {
        let c = cands.find((x) => /7 doigts/i.test(x.entreprise || ""));
        if (c && c.statut !== "envoye") {
          c.statut = "envoye"; c.envoyeLe = dateIso;
          noter(c, `Candidature transmise par courriel le ${dateCourte(dateIso)}`);
          modifs++;
        }
      }
    });

    // 2. Analyse des accusés de réception et réponses
    (recus || []).forEach((m) => {
      const exp = ((m.de || [])[0]?.courriel || "").toLowerCase();
      const sujet = String(m.sujet || "");
      const dateIso = m.date ? m.date.slice(0, 10) : jour();

      // Station Mont Tremblant (Alterra / Workday)
      if (exp.includes("workday.com") || /station mont tremblant/i.test(sujet)) {
        const parts = sujet.split(":");
        const poste = (parts.length > 1 ? parts[1].trim() : "Poste événementiel / services").replace(new RegExp("[" + tCad + tDemi + "]", "g"), "-");
        const idTremblant = "tremblant-" + poste.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30);
        let c = cands.find((x) => x.id === idTremblant || (/mont tremblant/i.test(x.entreprise || "") && x.poste?.toLowerCase() === poste.toLowerCase()));
        if (!c) {
          c = { id: idTremblant, entreprise: "Station Mont Tremblant", poste, ville: "Mont-Tremblant", type: "temporaire", priorite: 2, courriel: exp, cv: "barman", statut: "envoye", envoyeLe: dateIso, historique: [{ date: dateIso, texte: "Candidature soumise via Workday" }] };
          cands.push(c);
          modifs++;
        }
      }

      // Scandinave Spa (Dayforce)
      if (exp.includes("dayforce.com") || /scandinave spa/i.test(sujet)) {
        const normSujet = sujet.replace(new RegExp("[" + tCad + tDemi + "]", "g"), "-");
        let poste = "Opérations / Service";
        const mCand = normSujet.match(/candidature\s*-\s*([^-]+?)(?:\s*-\s*Scandinave Spa|$)/i);
        if (mCand) poste = mCand[1].trim();
        const idSpa = "scandinave-" + poste.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30);
        let c = cands.find((x) => x.id === idSpa || (/scandinave/i.test(x.entreprise || "") && x.poste?.toLowerCase() === poste.toLowerCase()));
        if (!c) {
          c = { id: idSpa, entreprise: "Scandinave Spa", poste, ville: "Mont-Tremblant", type: "temporaire", priorite: 2, courriel: exp, cv: "barman", statut: "envoye", envoyeLe: dateIso, historique: [{ date: dateIso, texte: "Candidature soumise via Dayforce" }] };
          cands.push(c);
          modifs++;
        }
      }

      // Jack World (Isabelle Forget)
      if (exp.includes("jackworldinc.com")) {
        const c = cands.find((x) => x.id === "jackworld" || /jack\s*world/i.test(x.entreprise || ""));
        if (c) {
          if (!c.reponseLe) { c.reponseLe = dateIso; modifs++; }
          if (m.uid === 2958 || dateIso >= "2026-11-05") {
            if (c.statut !== "refus") {
              c.statut = "refus";
              c.reponseLe = dateIso;
              c.reponseTraitee = true;
              noter(c, "Refus reçu le 5 nov. d'Isabelle Forget : sélectionné un autre candidat (conseil : mieux structurer la planification de projet et le suivi client).");
              modifs++;
            }
          }
        }
      }

      // Show Canada (Sandrine Guérard)
      if (exp.includes("show-canada.ca")) {
        const c = cands.find((x) => /show canada/i.test(x.entreprise || ""));
        if (c && !c.reponseLe) {
          c.reponseLe = dateIso;
          noter(c, `Accusé de réception reçu le ${dateCourte(dateIso)} de Sandrine Guérard`);
          modifs++;
        }
      }
    });

    if (modifs > 0) {
      sauver("candidatures");
      majCompteurs();
      if (["tableau", "candidatures"].includes(etat.page)) rendrePage();
      if (manuel) toast(`${modifs} dossier${modifs > 1 ? "s" : ""} synchronisé${modifs > 1 ? "s" : ""} depuis tes courriels.`);
    } else if (manuel) {
      toast("Tout est déjà parfaitement à jour avec ta boîte courriel.");
    }
  } catch (err) {
    if (manuel) toast("Erreur de synchronisation : " + err.message, true);
  }
}

function derniersEchangesAccueil(recus) {
  const el = $("#d-derniers-echanges");
  if (!el || etat.page !== "tableau") return;
  const envoyes = etat.boite.listes.envoyes || [];
  const tous = [
    ...(recus || []).map((m) => ({ ...m, sens: "recu" })),
    ...(envoyes || []).map((m) => ({ ...m, sens: "envoye" })),
  ].filter((m) => {
    const s = String(m.sujet || "").toLowerCase();
    const exp = String(((m.de || [])[0]?.courriel) || "").toLowerCase();
    const dest = String(((m.a || [])[0]?.courriel) || "").toLowerCase();
    return /candidature|emploi|poste|jack|tremblant|scandinave|cirque|moment|paradoxe|tribu|marriott|7doigts|show-canada/i.test(s + " " + exp + " " + dest);
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 5);

  if (!tous.length) {
    el.innerHTML = `<p class="vide">Aucun échange d'employeur détecté récemment.</p>`;
    return;
  }
  el.innerHTML = `<ul class="liste echanges">${tous.map((m) => {
    const qui = m.sens === "envoye" ? `À : ${E((m.a || [])[0]?.courriel || "")}` : E((m.de || [])[0]?.nom || (m.de || [])[0]?.courriel || "");
    const dateStr = dateHeure(m.date);
    const badge = m.sens === "envoye" ? `<span class="tag-sens envoye">Envoyé</span>` : `<span class="tag-sens recu">Reçu</span>`;
    return `<li>
      <div class="t">
        <div style="display:flex; align-items:center; gap:8px;">
          ${badge} <b>${qui}</b> <small style="margin-left:auto; color:var(--doux);">${dateStr}</small>
        </div>
        <small style="color:var(--texte); margin-top:2px; display:block;">${E(m.sujet)}</small>
      </div>
      <div class="actions">
        <button class="btn petit" data-act="ouvrir-courriel" data-uid="${m.uid}">Lire</button>
      </div>
    </li>`;
  }).join("")}</ul>`;
}

function pTableau() {
  const c = etat.d.candidatures || [];
  const envoyees = c.filter((x) => x.envoyeLe).length;
  const reponses = c.filter((x) => x.reponseLe).length;
  const entrevues = c.filter((x) => x.entrevueLe || ["entrevue", "offre"].includes(x.statut)).length;
  const relancesEnRetard = c.filter((x) => { const r = relance(x); return r && r.enRetard; }).length;
  const taches = aFaire();
  const prenom = (etat.u.nom || "").split(" ")[0];
  const t0 = taches[0];
  const notes = typeof etat.d.notes === "string" ? etat.d.notes : "";
  const date = new Date().toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long" });

  const scandinaveCount = c.filter((x) => /scandinave/i.test(x.entreprise || "")).length;

  let bannerHtml = "";
  if (scandinaveCount > 1) {
    bannerHtml += `<div class="bandeau-alerte">
      <b>Attention Scandinave Spa (${scandinaveCount} candidatures actives) :</b> Le système Dayforce n'accepte qu'une seule candidature active par candidat à la fois.
    </div>`;
  }

  $("#page").innerHTML = entete(
    `Bonjour ${E(prenom)}`,
    `${date[0].toUpperCase() + date.slice(1)}. ${taches.length ? `Tu as ${taches.length} chose${taches.length > 1 ? "s" : ""} à faire.` : "Tout est à jour."}`,
    `<button class="btn laiton" data-act="sync-tout"><span class="ico-sync">↻</span> Actualiser et synchroniser</button><a class="btn" href="/" target="_blank" rel="noopener">Voir le site</a>`
  ) + `
  ${bannerHtml}
  <div id="d-mails"></div>
  <section class="prochaine">
    <span class="etiquette">Ta prochaine étape</span>
    ${t0 ? `<h2>${E(t0.texte)}</h2><p>${E(t0.detail)}</p><div class="actions">${boutonTache(t0, true)}</div>`
      : `<h2>Choisis une offre qui te plaît</h2><p>De nouvelles offres sont cherchées pour toi chaque jour. Clique « Postuler » sur celle qui t'intéresse : ta lettre et ton CV sont prêts.</p><div class="actions"><a class="btn laiton grand" href="#offres">Voir les offres</a></div>`}
  </section>
  <div class="grille g2">
    <section class="carte">
      <header>
        <h2>Derniers échanges avec les employeurs</h2>
        <a class="btn petit" href="#courriels">Tous les courriels</a>
      </header>
      <div id="d-derniers-echanges"><p class="vide">Chargement des courriels...</p></div>
    </section>
    <section class="carte">
      <header>
        <h2>Suivis et relances prioritaires</h2>
        <a class="btn petit" href="#candidatures">Mes candidatures</a>
      </header>
      ${taches.length > 1 ? `<ul class="liste taches">${taches.slice(1, 6).map((t) => `<li><div class="t"><b>${E(t.texte)}</b><small>${E(t.detail)}</small></div><div class="actions">${boutonTache(t)}</div></li>`).join("")}</ul>${taches.length > 6 ? `<p class="aide plus">Et ${taches.length - 6} autre${taches.length - 6 > 1 ? "s" : ""} dans <a href="#candidatures">Mes candidatures</a>.</p>` : ""}` : `<p class="vide">Rien d'autre pour l'instant.</p>`}
    </section>
  </div>
  ${laMethode()}
  ${commentPostuler()}
  <div class="chiffres">
    <div><b>${envoyees}</b><span>candidature${envoyees > 1 ? "s" : ""} envoyée${envoyees > 1 ? "s" : ""}</span></div>
    <div><b>${relancesEnRetard}</b><span>relance${relancesEnRetard > 1 ? "s" : ""} à faire</span></div>
    <div><b>${reponses}</b><span>réponse${reponses > 1 ? "s" : ""} reçue${reponses > 1 ? "s" : ""}</span></div>
    <div><b id="k-vis">-</b><span>visiteurs sur ton site, 30 jours</span></div>
    <div><b id="k-cv">-</b><span>CV téléchargés, 30 jours</span></div>
  </div>
  <details class="carte notes-carte" ${notes.trim() ? "open" : ""}><summary><h2>Notes</h2><span class="aide">Enregistrées automatiquement</span></summary>
    <textarea class="notes-libres" id="notes" placeholder="Contacts à appeler, idées, suivis...">${E(notes)}</textarea></details>`;

  $("#notes").oninput = (e) => { etat.d.notes = e.target.value; sauver("notes", 900); };
  const me = $(".mode-emploi"); if (me) me.ontoggle = () => { try { localStorage.setItem("sb-mode-emploi", me.open ? "ouvert" : "ferme"); } catch { /* */ } };
  const md = $(".methode"); if (md) md.ontoggle = () => { try { localStorage.setItem("sb-methode", md.open ? "ouvert" : "ferme"); } catch { /* */ } };
  chargerStats(30).then((s) => {
    if (etat.page !== "tableau") return;
    $("#k-vis").textContent = s.totaux.visiteurs; $("#k-cv").textContent = s.totaux.cv;
  }).catch(() => {});
  if (etat.mail?.pret) {
    chargerBoite("recus").then((l) => {
      courrielsAccueil(l);
      derniersEchangesAccueil(l);
    }).catch(() => {});
    chargerBoite("envoyes").then(() => {
      if (etat.page === "tableau") derniersEchangesAccueil(etat.boite.listes.recus);
    }).catch(() => {});
  }
}
function courrielsAccueil(l) {
  const el = $("#d-mails"); if (!el || etat.page !== "tableau") return;
  const nl = (l || []).filter((m) => !m.lu);
  el.innerHTML = nl.length ? `<div class="bandeau-info"><span><b>Tu as ${nl.length} nouveau${nl.length > 1 ? "x" : ""} courriel${nl.length > 1 ? "s" : ""}</b> sur info@sylvainbrochu.ca${nl[0] ? ` : ${E(nl[0].de[0]?.nom || nl[0].de[0]?.courriel || "")}, « ${E(nl[0].sujet)} »` : ""}${nl.length > 1 ? "..." : ""}</span><a class="btn petit plein" href="#courriels">Lire les courriels</a></div>` : "";
}
function offresAccueil() {
  const el = $("#d-offres"); if (!el || etat.page !== "tableau" || !etat.offres) return;
  const masq = new Set(etat.d["offres-masquees"] || []);
  const liees = new Set((etat.d.candidatures || []).map((c) => c.lien).filter(Boolean));
  const dispo = etat.offres.offres.filter((x) => !masq.has(x.id) && !liees.has(x.url));
  const neuves = trierOffres(dispo.filter((x) => estNouvelle(x) && !sous60(x)));
  const l = (neuves.length ? neuves : trierOffres(dispo.filter((x) => !sous60(x)))).slice(0, 5);
  el.innerHTML = (neuves.length ? `<p class="aide">${neuves.length} nouvelle${neuves.length > 1 ? "s" : ""} depuis ta dernière visite.</p>` : `<p class="aide">Pas de nouvelle offre depuis ta dernière visite. Les plus intéressantes :</p>`)
    + (l.length ? `<ul class="liste">${l.map((x) => `<li><div class="t"><b>${E(x.titre)}</b><small>${E(x.entreprise || "")}${x.lieu ? " | " + E(x.lieu) : ""} | ${x.profil === "temporaire" ? "Bar et service" : salaireCourt(x) || "Carrière"}</small></div><div class="actions"><button class="btn petit laiton" data-act="offre-vers-cand" data-oid="${x.id}">Postuler</button></div></li>`).join("")}</ul>` : `<p class="vide">Aucune offre pour l'instant.</p>`);
}
function laMethode() {
  let ferme = false; try { ferme = localStorage.getItem("sb-methode") === "ferme"; } catch { /* stockage indisponible */ }
  return `<details class="carte methode" ${ferme ? "" : "open"}>
    <summary><h2>La méthode : postuler en masse</h2><span class="aide">Le volume paie, pas la perle rare</span></summary>
    <p class="methode-intro">Un refus n'est jamais contre toi. Ça joue sur le salaire, le timing, mille raisons qui ne te regardent pas. La seule règle : postuler partout où tu veux vivre et travailler, beaucoup, sans attendre. Ça finit toujours par accrocher.</p>
    <ol class="methode-liste">
      <li><b>Vise 15 à 20 candidatures par semaine.</b> Ouvre <a href="#offres">Offres d'emploi</a> et clique « Postuler » sur tout ce qui te parle. Ta lettre et ton CV sont déjà prêts.</li>
      <li><b>Relance, puis appelle.</b> Dans <a href="#candidatures">Mes candidatures</a>, « Relancer » apparaît tout seul après quelques jours. Appelle aussi pour confirmer qu'ils ont bien reçu ton dossier.</li>
      <li><b>Présente-toi en personne.</b> Pour un endroit qui te tient à coeur : CV imprimé sur beau papier, ton plus beau look, demande les ressources humaines et laisse ton CV à la réception. Il finira entre leurs mains.</li>
    </ol>
    <p class="aide methode-mail">Ton courriel info@sylvainbrochu.ca est réparé : les réponses arrivent bien.</p>
  </details>`;
}
function commentPostuler() {
  let ferme = false; try { ferme = localStorage.getItem("sb-mode-emploi") === "ferme"; } catch { /* stockage indisponible */ }
  return `<details class="carte mode-emploi" ${ferme ? "" : "open"}>
    <summary><h2>Comment postuler</h2><span class="aide">3 étapes, tout est préparé pour toi</span></summary>
    <ol class="trois">
      <li><b>Choisis une offre</b><span>Dans <a href="#offres">Offres d'emploi</a>, clique « Postuler » sur celle qui t'intéresse.</span></li>
      <li><b>Suis le guide</b><span><b class="m-courriel">Par courriel</b> : ton courriel est prêt avec ton CV joint, tu le relis et tu l'envoies.<br><b class="m-site">Sur le site de l'employeur</b> : tu copies ta lettre, tu télécharges ton CV, tu ouvres le formulaire et tu y mets les deux.</span></li>
      <li><b>C'est envoyé</b><span>Pour un site, clique « Marquer comme envoyée ». Sans réponse après ${R()} jours, « Relancer » apparaît ici avec le courriel déjà écrit.</span></li>
    </ol></details>`;
}
function boutonTache(t, grand = false) {
  const g = grand ? " grand" : " petit";
  if (t.type === "reservation") return `<a class="btn laiton${g}" href="#boutique">${t.bouton}</a>`;
  if (t.type === "repondre") return `<button class="btn laiton${g}" data-act="ouvrir-courriel" data-uid="${t.x.uid}">${t.bouton}</button>`;
  if (t.type === "relance") return `<button class="btn laiton${g}" data-act="relancer" data-id="${t.c.id}">${t.bouton}</button>`;
  if (t.type === "reponse") return `<button class="btn laiton${g}" data-act="lire-reponse" data-id="${t.c.id}">${t.bouton}</button>`;
  if (t.type === "brouillon") return `<button class="btn laiton${g}" data-act="voir-brouillon" data-id="${t.c.id}">${t.bouton}</button>`;
  if (t.type === "postuler") return `<button class="btn laiton${g}" data-act="fiche" data-id="${t.c.id}">${t.bouton}</button>`;
  return `<button class="btn${g}" data-act="fiche" data-id="${t.c.id}">${t.bouton || "Ouvrir"}</button>`;
}

// ======================================================================
// CANDIDATURES
// ======================================================================
function pCandidatures() {
  const toutes = etat.d.candidatures || [];
  const parC = new Map(); aFaire().forEach((t) => { if (t.c && !parC.has(t.c.id)) parC.set(t.c.id, t); });
  const compte = (f) => toutes.filter(f).length;
  const FILTRES = [
    ["actifs", "En cours", (c) => !["refus", "ferme"].includes(c.statut)],
    ["a_faire", "À faire maintenant", (c) => parC.has(c.id)],
    ["a_envoyer", "À envoyer", (c) => ["a_preparer", "brouillon"].includes(c.statut)],
    ["envoyees", "Envoyées", (c) => ["envoye", "relance"].includes(c.statut)],
    ["entrevues", "Entrevues et offres", (c) => ["entrevue", "offre"].includes(c.statut)],
    ["terminees", "Terminées", (c) => ["refus", "ferme"].includes(c.statut)],
    ["tout", "Tout", () => true]];
  const f = FILTRES.find((x) => x[0] === etat.filtre) || FILTRES[0];
  const q = etat.rech.toLowerCase();
  const ordre = { repondre: -1, entrevue: 0, reponse: 1, relance: 2, postuler: 3, brouillon: 4 };
  const liste = toutes.filter(f[2]).filter((c) => !q || `${c.entreprise} ${c.poste} ${c.ville} ${c.courriel}`.toLowerCase().includes(q))
    .sort((a, b) => (parC.has(a.id) ? ordre[parC.get(a.id).type] : 9) - (parC.has(b.id) ? ordre[parC.get(b.id).type] : 9) || (a.priorite || 3) - (b.priorite || 3) || String(b.envoyeLe || "").localeCompare(String(a.envoyeLe || "")));
  const suite = (c) => {
    const t = parC.get(c.id);
    if (t) return `<div class="suite"><span>${E(t.type === "repondre" ? "Répondre au courriel reçu" : t.type === "postuler" ? (methode(c) === "courriel" ? "Postuler par courriel" : methode(c) === "site" ? "Postuler sur le site" : "Postuler") : t.type === "brouillon" ? "Courriel prêt à envoyer" : t.type === "relance" ? "Relancer, pas de réponse" : t.type === "reponse" ? "Lire la réponse" : "Entrevue " + dateCourte(c.entrevueLe))}</span>${boutonTache(t)}</div>`;
    const r = relance(c);
    if (r) return `<span class="aide">En attente de réponse. Relance le ${dateCourte(r.due)}.</span>`;
    if (c.statut === "offre") return `<span class="aide">Offre reçue.</span>`;
    if (["refus", "ferme"].includes(c.statut)) return `<span class="aide">Terminée.</span>`;
    return `<span class="aide">-</span>`;
  };
  $("#page").innerHTML = entete("Mes candidatures", "Toutes tes candidatures et la prochaine étape pour chacune.",
    `<button class="btn laiton" data-act="sync-tout"><span class="ico-sync">↻</span> Synchroniser depuis mes courriels</button><button class="btn" data-act="nouvelle">Ajouter une candidature</button>`) + `
  <div class="filtres">${FILTRES.map(([k, n, fn]) => `<button type="button" data-filtre="${k}" aria-pressed="${k === f[0]}">${n} <b>${compte(fn)}</b></button>`).join("")}</div>
  <div class="barre-outils"><input class="recherche" type="search" id="rech" placeholder="Chercher une entreprise, un poste..." value="${E(etat.rech)}"><span class="aide">${liste.length} candidature${liste.length > 1 ? "s" : ""}</span></div>
  <div class="tableau-wrap"><table class="tab tab-cand"><thead><tr><th>Entreprise et poste</th><th>Statut</th><th>Envoyée le</th><th>Prochaine étape</th><th></th></tr></thead><tbody>
  ${liste.map((c) => `<tr>
    <td class="ent"><b>${E(c.entreprise)}</b><small>${E(posteCourt(c.poste))}${c.ville ? " | " + E(c.ville) : ""}${c.echeance && c.echeance >= jour() ? ` | <span class="${ecart(jour(), c.echeance) <= 7 ? "ko-txt" : ""}">limite ${dateCourte(c.echeance)}</span>` : ""}</small></td>
    <td><select data-statut="${c.id}" aria-label="Statut">${STATUTS.map(([k, n]) => `<option value="${k}" ${k === c.statut ? "selected" : ""}>${n}</option>`).join("")}</select></td>
    <td>${c.envoyeLe ? dateCourte(c.envoyeLe) : '<span class="aide">-</span>'}</td>
    <td>${suite(c)}</td>
    <td><div class="actions" style="flex-wrap:nowrap;justify-content:flex-end"><button class="btn petit" data-act="fiche" data-id="${c.id}">Ouvrir</button><button class="btn petit lien danger" data-act="supprimer-cand" data-id="${c.id}" title="Supprimer cette candidature" aria-label="Supprimer la candidature ${E(c.entreprise)}">Supprimer</button></div></td></tr>`).join("") || `<tr><td colspan="5" class="vide" style="text-align:center;padding:30px">Aucune candidature ici.${f[0] === "actifs" ? ` <a href="#offres">Voir les offres</a>` : ""}</td></tr>`}
  </tbody></table></div>`;
  $("#rech").oninput = (e) => { etat.rech = e.target.value; const pos = e.target.selectionStart; pCandidatures(); const r = $("#rech"); r.focus(); r.setSelectionRange(pos, pos); };
}
function changerStatut(c, s) {
  if (c.statut === s) return;
  noter(c, `Statut : ${NOM_STATUT[c.statut] || c.statut} vers ${NOM_STATUT[s]}`);
  c.statut = s;
  if (s === "envoye" && !c.envoyeLe) c.envoyeLe = jour();
  if (s === "relance") c.relanceFaiteLe = jour();
  sauver("candidatures");
}

const detailsEssayes = new Set(); // une lecture automatique par fiche et par session
// Les versions de CV viennent des données (clé « cvs ») : Sylvain crée les siennes dans Mon CV.
const CVS_SECOURS = [
  { v: "carriere", nom: "carrière", court: "CV carrière", fichier: "Sylvain-Brochu-CV.pdf", surLeSite: true },
  { v: "barman", nom: "barman", court: "CV barman", fichier: "Sylvain-Brochu-CV-Bar.pdf" },
  { v: "service", nom: "accueil et service", court: "CV accueil et service", fichier: "Sylvain-Brochu-CV-Service.pdf" },
];
const listeCVS = () => (Array.isArray(etat.d && etat.d.cvs) && etat.d.cvs.length ? etat.d.cvs : CVS_SECOURS);
const infoCV = (v) => listeCVS().find((x) => x.v === v) || listeCVS()[0];
const existeCV = (v) => listeCVS().some((x) => x.v === v);
const cvDe = (c) => infoCV(c.cv);
const optionsCV = (val, aucun = "") => (aucun ? `<option value="">${aucun}</option>` : "") + listeCVS().map((x) => `<option value="${x.v}" ${val === x.v ? "selected" : ""}>${E(x.court)}</option>`).join("");
// Le guide en haut de la fiche : comment je postule à cette offre, étape par étape, avec les boutons au bon endroit.
function guidePostuler(c) {
  const cv = cvDe(c);
  const boutonCV = `<a class="btn petit" href="/api/cv/?v=${cv.v}" download="${cv.fichier}">Télécharger le CV</a>`;
  if (["envoye", "relance", "entrevue", "offre", "refus", "ferme"].includes(c.statut)) {
    const r = relance(c);
    const quoi = c.statut === "entrevue" ? `Tu as une entrevue${c.entrevueLe ? ` le ${dateCourte(c.entrevueLe)}${c.entrevueLe.length > 10 ? " à " + c.entrevueLe.slice(11, 16) : ""}` : ""}.` : c.statut === "offre" ? "Tu as reçu une offre." : ["refus", "ferme"].includes(c.statut) ? "Cette candidature est terminée." : c.reponseLe ? `${E(nomCourt(c))} t'a répondu le ${dateCourte(c.reponseLe)}.` : r ? `Sans réponse, la relance est prévue le ${dateCourte(r.due)}.` : "";
    return `<div class="guide fait"><b>${c.envoyeLe ? `Tu as postulé le ${dateCourte(c.envoyeLe)}.` : "Candidature envoyée."}</b> ${quoi}
      ${["envoye", "relance"].includes(c.statut) ? `<div class="actions">${c.courriel ? `<button type="button" class="btn petit${r && r.enRetard ? " laiton" : ""}" data-m="relancer">Relancer maintenant</button>` : ""}${!c.reponseLe ? `<button type="button" class="btn petit" data-m="reponse">Réponse reçue</button>` : ""}<button type="button" class="btn petit" data-m="entrevue">Entrevue prévue</button></div>` : ""}</div>`;
  }
  if (c.statut === "brouillon" && c.courriel) return `<div class="guide g-courriel"><span class="mode">Postuler par courriel</span>
    <p><b>Ton courriel est déjà prêt</b>, adressé à ${E(c.courriel)}, avec ton CV ${cv.nom} joint.</p>
    <ol class="pas"><li><span>Ouvre le courriel et relis-le.</span><button type="button" class="btn laiton" data-m="brouillon-voir">Ouvrir le courriel</button></li>
    <li><span>Clique « Envoyer ce brouillon ». C'est noté tout seul.</span></li></ol></div>`;
  if (c.courriel) return `<div class="guide g-courriel"><span class="mode">Postuler par courriel</span>
    <p>À <b>${E(c.courriel)}</b>, depuis info@sylvainbrochu.ca.</p>
    <ol class="pas"><li><span>Relis ta lettre, plus bas.</span></li>
    <li><span>Le courriel se prépare avec ta lettre et ton CV ${cv.nom} joint. Vérifie, puis envoie.</span><button type="button" class="btn laiton" data-m="courriel">Préparer le courriel</button></li></ol>
    <p class="aide">Déjà envoyé d'une autre façon ? <button type="button" class="btn lien" data-m="envoyee">Marquer comme envoyée</button></p></div>`;
  if (c.formulaire || c.lien) return `<div class="guide g-site"><span class="mode">Postuler sur le site de l'employeur</span>
    <ol class="pas">
      <li><span>Copie ta lettre.</span><button type="button" class="btn" data-m="copier">Copier la lettre</button></li>
      <li><span>Télécharge ton CV ${cv.nom}.</span>${boutonCV}</li>
      <li><span>Ouvre le formulaire, colle ta lettre (Cmd+V) et joins ton CV.</span><button type="button" class="btn laiton" data-m="site">Ouvrir le formulaire</button></li>
      <li><span>Quand c'est envoyé :</span><button type="button" class="btn plein" data-m="envoyee">Marquer comme envoyée</button></li>
    </ol></div>`;
  return `<div class="guide g-inconnu"><span class="mode">Comment postuler ?</span><p>L'offre ne dit pas encore comment postuler. Ouvre l'offre pour trouver le courriel ou le lien du formulaire, puis ajoute-le dans « Détails de la candidature », plus bas.</p></div>`;
}
const blocOffre = (c, ouvert = false) => (c.description ? `<details class="texte-offre" ${ouvert ? "open" : ""}><summary>Le texte de l'offre${c.contrat ? ` (${E(c.contrat)})` : ""}${c.salaire ? ` | ${E(c.salaire)}` : ""}</summary><div class="corps-offre">${E(c.description)}</div></details>` : "");
function ficheCandidature(c, nouvelle = false) {
  const v = (k) => E(c[k] || "");
  const aPostuler = ["a_preparer", "brouillon"].includes(c.statut);
  const lecture = !nouvelle && c.lien && !c.description && aPostuler && !detailsEssayes.has(c.id);
  const cv = cvDe(c);
  const lettreOuverte = nouvelle || c.statut === "a_preparer";
  ouvrirModale(nouvelle ? "Ajouter une candidature" : `${E(nomCourt(c))}${c.poste ? `<small>${E(posteCourt(c.poste))}</small>` : ""}`, `
    <div id="guide-post" data-cid="${E(c.id)}">${lecture ? `<div class="guide"><span class="mode"><span class="tourne"></span> Lecture de l'offre...</span><p>La fiche se remplit toute seule : texte de l'offre, ta lettre et la façon de postuler.</p></div>` : nouvelle ? "" : guidePostuler(c)}</div>
    ${lettreOuverte ? "" : `<details class="details-fiche"><summary>Ta lettre${c.statut === "brouillon" ? " (déjà dans ton courriel prêt)" : " (envoyée)"}</summary>`}
    <section class="lettre">${lettreOuverte ? "<h3>Ta lettre</h3>" : ""}
      <label class="champ"><span>Objet du courriel</span><input name="objet" value="${v("objet")}"></label>
      <label class="champ"><span>Texte</span><textarea name="texte" rows="12">${v("texte")}</textarea></label>
      <div class="actions">${c.lien && lettreOuverte ? `<button type="button" class="btn petit" data-m="refaire">Refaire la lettre à partir de l'offre</button>` : ""}<a class="btn petit" href="/api/cv/?v=${cv.v}" target="_blank" rel="noopener">Voir le CV ${cv.nom}</a></div>
    </section>${lettreOuverte ? "" : "</details>"}
    <div id="texte-offre">${blocOffre(c)}</div>
    <details class="details-fiche" data-details="infos" ${nouvelle ? "open" : ""}><summary>Détails de la candidature</summary>
    <div class="grille-form">
      <label class="champ"><span>Entreprise</span><input name="entreprise" value="${v("entreprise")}" required></label>
      <label class="champ"><span>Poste</span><input name="poste" value="${v("poste")}"></label>
      <label class="champ"><span>Ville</span><input name="ville" value="${v("ville")}"></label>
      <label class="champ"><span>Statut</span><select name="statut">${STATUTS.map(([k, n]) => `<option value="${k}" ${c.statut === k ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="champ large"><span>Courriel du recruteur (pour postuler par courriel)</span><input name="courriel" type="email" value="${v("courriel")}"></label>
      <label class="champ large"><span>Lien du formulaire (pour postuler sur le site)</span><input name="formulaire" type="url" value="${v("formulaire")}"></label>
      <label class="champ large"><span>Lien de l'offre</span><input name="lien" type="url" value="${v("lien")}"></label>
      <label class="champ"><span>Nom du contact</span><input name="contact" value="${v("contact")}" placeholder="Pour le « Bonjour »"></label>
      <label class="champ"><span>CV à joindre</span><select name="cv">${optionsCV(existeCV(c.cv) ? c.cv : "carriere")}</select></label>
      <label class="champ"><span>Type</span><select name="type">${[["offre", "Offre publiée"], ["spontanee", "Candidature spontanée"], ["temporaire", "Emploi temporaire"]].map(([k, n]) => `<option value="${k}" ${c.type === k ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="champ"><span>Priorité</span><select name="priorite">${[[1, "Haute"], [2, "Normale"], [3, "Basse"]].map(([p, n]) => `<option value="${p}" ${Number(c.priorite || 2) === p ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="champ"><span>Date limite</span><input name="echeance" type="date" value="${v("echeance")}"></label>
      <label class="champ"><span>Salaire</span><input name="salaire" value="${v("salaire")}"></label>
      <label class="champ"><span>Envoyée le</span><input name="envoyeLe" type="date" value="${E((c.envoyeLe || "").slice(0, 10))}"></label>
      <label class="champ"><span>Réponse reçue le</span><input name="reponseLe" type="date" value="${E((c.reponseLe || "").slice(0, 10))}"></label>
      <label class="champ"><span>Entrevue</span><input name="entrevueLe" type="datetime-local" value="${E((c.entrevueLe || "").slice(0, 16))}"></label>
      <label class="champ large"><span>Notes</span><textarea name="note" rows="3">${v("note")}</textarea></label>
    </div></details>
    ${c.historique?.length ? `<details class="details-fiche"><summary>Historique</summary><ul class="historique">${c.historique.slice(0, 12).map((h) => `<li><time>${dateCourte(h.date)}</time><span>${E(h.texte)}</span></li>`).join("")}</ul></details>` : ""}`,
  `<div class="actions">${!nouvelle ? `<button type="button" class="btn lien danger" data-m="supprimer">Supprimer</button>` : ""}${c.lien ? `<a class="btn" href="${E(c.lien)}" target="_blank" rel="noopener">Voir l'offre</a>` : ""}</div>
   <div class="actions"><button type="button" class="btn plein" data-m="enregistrer">${nouvelle ? "Ajouter" : "Enregistrer et fermer"}</button></div>`,
  (racine) => {
    const lire = () => { $$("[name]", racine).forEach((el) => { c[el.name] = el.name === "priorite" ? Number(el.value) : el.value.trim(); }); };
    let modifie = false;
    racine.addEventListener("input", (e) => {
      modifie = true;
      if (["courriel", "formulaire", "lien"].includes(e.target.name)) { const copie = { ...c }; $$("[name]", racine).forEach((el) => { copie[el.name] = el.value.trim(); }); $("#guide-post").innerHTML = copie.courriel || copie.formulaire || copie.lien ? guidePostuler(copie) : ""; }
    });
    const majFiche = () => { $("#guide-post").innerHTML = guidePostuler(c); };
    racine.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-m]"); if (!b) return;
      const m = b.dataset.m;
      if (m === "copier") { const t = $('[name="texte"]', racine).value; return toast(t ? ((await copier(avecSignature(t))) ? "Lettre copiée. Colle-la dans le formulaire (Cmd+V)." : "Copie impossible : sélectionne le texte à la main.") : "La lettre est vide.", !t); }
      if (m === "refaire") {
        lire(); b.disabled = true; b.textContent = "Lecture de l'offre...";
        try { if (!c.description) await remplirDepuisOffre(c); const l = lettrePour(c); $('[name="texte"]', racine).value = l.texte; $('[name="objet"]', racine).value = l.objet; toast("Lettre refaite à partir de l'offre. Relis-la avant d'envoyer."); }
        catch (err) { toast(err.message, true); }
        b.disabled = false; b.textContent = "Refaire la lettre à partir de l'offre"; return;
      }
      if (m === "site") { lire(); sauver("candidatures"); return postulerSite(c); }
      if (m === "envoyee") {
        if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "Confirmer : c'est envoyé"; return; }
        lire(); marquerEnvoyee(c); fermerModale(); return rendrePage();
      }
      if (m === "courriel") {
        lire(); sauver("candidatures");
        if (etat.mail && !peutEnvoyer()) return ouvrirMessagerie(c);
        fermerModale(); return preparerCandidature(c);
      }
      if (m === "brouillon-voir") { lire(); sauver("candidatures"); fermerModale(); return voirBrouillon(c); }
      if (m === "relancer") { fermerModale(); return preparerRelance(c); }
      if (m === "reponse") { c.reponseLe = jour(); c.reponseTraitee = true; noter(c, "Réponse reçue"); sauver("candidatures"); toast("C'est noté : réponse reçue."); return majFiche(); }
      if (m === "entrevue") {
        const d = $('[data-details="infos"]', racine); d.open = true;
        $('[name="statut"]', racine).value = "entrevue"; const ch = $('[name="entrevueLe"]', racine); ch.focus(); ch.scrollIntoView({ block: "center" });
        return toast("Indique la date de l'entrevue, puis « Enregistrer et fermer ».");
      }
      if (m === "enregistrer") {
        const ancien = (etat.d.candidatures.find((x) => x.id === c.id) || {}).statut;
        lire(); if (!c.entreprise) { $('[data-details="infos"]', racine).open = true; return toast("Indique au moins le nom de l'entreprise.", true); }
        if (nouvelle) { c.id = c.id || uid(); noter(c, "Fiche créée"); etat.d.candidatures.unshift(c); }
        else if (ancien && ancien !== c.statut) noter(c, `Statut : ${NOM_STATUT[ancien]} vers ${NOM_STATUT[c.statut]}`);
        if (c.statut === "envoye" && !c.envoyeLe) c.envoyeLe = jour();
        sauver("candidatures"); fermerModale(); rendrePage(); return toast(nouvelle ? "Candidature ajoutée." : "C'est enregistré.");
      }
      if (m === "supprimer") {
        if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "Oui, supprimer"; b.classList.add("plein-danger"); return; }
        etat.d.candidatures = etat.d.candidatures.filter((x) => x.id !== c.id); sauver("candidatures"); fermerModale(); rendrePage(); return toast("Candidature supprimée.");
      }
    });
    if (lecture) {
      detailsEssayes.add(c.id);
      const copie = { ...c };
      remplirDepuisOffre(copie).then(() => {
        Object.assign(c, Object.fromEntries(Object.entries(copie).filter(([k, val]) => val && !String(c[k] || "").trim())), { description: copie.description, methode: copie.methode, contrat: copie.contrat });
        sauver("candidatures");
        if ($("#guide-post")?.dataset.cid !== c.id) return; // fiche fermée entre-temps
        if (!modifie) return ficheCandidature(c);
        $$("[name]", racine).forEach((el) => { if (!el.value && copie[el.name]) el.value = copie[el.name]; });
        majFiche();
        $("#texte-offre").innerHTML = blocOffre(c);
      }).catch((err) => {
        const l = lettrePour(c); let n = 0;
        if (!c.texte) { c.texte = l.texte; n++; } if (!c.objet) { c.objet = l.objet; n++; }
        if (!c.courriel && !c.formulaire) { c.formulaire = c.lien; n++; }
        if (n) sauver("candidatures");
        if ($("#guide-post")?.dataset.cid !== c.id) return;
        $$("[name]", racine).forEach((el) => { if (!el.value && c[el.name]) el.value = c[el.name]; });
        $("#guide-post").innerHTML = `<p class="aide">L'offre n'a pas pu être lue automatiquement (${E(err.message)}). Les étapes restent les mêmes :</p>` + guidePostuler(c);
      });
    }
  });
}
// Boîte info@ pas branchée : ma propre messagerie s'ouvre avec le courriel déjà écrit.
function ouvrirMessagerie(c) {
  const texte = avecSignature(c.texte || lettrePour(c).texte);
  location.href = `mailto:${encodeURIComponent(c.courriel)}?subject=${encodeURIComponent(c.objet || lettrePour(c).objet)}&body=${encodeURIComponent(texte)}`;
  toast("Ta messagerie s'ouvre avec le courriel écrit. Joins-y ton CV (« Télécharger le CV »), envoie, puis clique « Marquer comme envoyée ».");
}
// Ouvre le brouillon de cette candidature dans Mes courriels.
async function voirBrouillon(c) {
  if (etat.mail && !etat.mail.pret) { toast("La boîte info@ n'est pas encore branchée : prépare le courriel depuis la fiche.", true); return ficheCandidature(c); }
  toast("Ouverture du courriel...");
  try {
    const l = await chargerBoite("brouillons", true);
    const a = String(c.courriel || "").toLowerCase();
    const m = l.find((x) => (x.a || []).some((y) => String(y.courriel || "").toLowerCase() === a));
    etat.boite.dossier = "brouillons"; etat.boite.q = ""; etat.boite.ouvert = m ? { dossier: "brouillons", uid: m.uid } : null;
    if (etat.page === "courriels") pCourriels(); else location.hash = "#courriels";
    if (!m) toast("Brouillon introuvable : prépare-le à nouveau depuis la fiche (« Préparer le courriel »).", true);
  } catch (err) { toast(err.message, true); }
}

const remplir = (t, c = {}) => String(t || "")
  .replaceAll("{entreprise}", c.entreprise || "votre entreprise").replaceAll("{poste}", c.poste || "votre poste")
  .replaceAll("{contact}", c.contact ? " " + c.contact : "").replaceAll("{envoyeLe}", c.envoyeLe ? dateCourte(c.envoyeLe) : "récemment")
  .replaceAll("{signature}", etat.d.reglages.signature || "");

// ---------- Lettre adaptée à chaque offre ----------
// Les phrases viennent des deux CV de Sylvain ; on garde celles qui répondent aux mots de l'offre.
const POINTS = {
  carriere: [
    [/(exposition|musée|musee|muséal|galerie|commissaire)/gi, "Chez Age of Union / Never Apart, j'ai planifié et livré plus de 35 expositions et projets culturels, jusqu'à 10 expositions simultanées dans une dizaine de salles."],
    [/(fabrication|atelier|décor|decor|scénograph|scenograph|accessoire|menuiserie|installation|prototyp)/gi, "Fondateur d'Even Even Design, j'ai dirigé pendant dix ans un réseau de sous-traitants (soudeurs, découpe CNC, souffleurs de verre, monteurs), de la conception à l'installation."],
    [/(budget|coûts|couts|achats|approvisionnement|fournisseur|négoci|negoci)/gi, "Je gère les budgets de production, les achats et les fournisseurs : pour les accessoires du spectacle du Grand Prix de Formule 1, j'ai négocié les prix et optimisé l'assemblage pour tenir le budget et l'échéancier."],
    [/(tournée|tournee|international|expédition|expedition|transport|douane|logistique)/gi, "Au Cirque du Soleil, j'ai géré fournisseurs, échéanciers et expéditions internationales (palettes, carnets ATA), et préparé les costumes en tournée internationale avec Varekai."],
    [/(spectacle|scène|scene|théâtre|theatre|cirque|arts vivants|diffusion)/gi, "J'ai travaillé huit ans au Cirque du Soleil, du siège social à la tournée Varekai, et sur les premières de LOVE à Las Vegas et de Corteo à New York."],
    [/(événement|evenement|évènement|festival|congrès|congres|corporatif)/gi, "En événementiel, j'ai organisé de grands événements culturels jusqu'à 1 000 invités : logistique, fournisseurs, licences, budget et calendrier."],
    [/(équipe|equipe|supervis|diriger|encadr|gestion du personnel)/gi, "J'ai dirigé de 2 à 3 employés à temps partiel et de 2 à 3 assistants monteurs selon les saisons, ainsi que des artisans et des sous-traitants."],
    [/(bâtiment|batiment|immeuble|entretien|maintenance|gestion des lieux)/gi, "J'ai aussi assuré la gestion opérationnelle d'un bâtiment et de son entretien."],
    [/(anglais|bilingue|english)/gi, "Je travaille en français et en anglais."],
    [/(\bsap\b|excel|suite office|google workspace)/gi, "J'utilise SAP, Excel et Google Workspace au quotidien."],
  ],
  temporaire: [
    [/(cocktail|mixolog|barman|barmaid|bartender|\bbar\b)/gi, "Barman principal au Parking pendant trois ans, je prépare des cocktails classiques et originaux et je tiens un service rapide en volume."],
    [/(haut de gamme|luxe|raffiné|raffine|gastronom|hôtel|hotel|prestige)/gi, "J'ai servi en salle et au bar dans un cadre hôtelier raffiné (Vauvert, Hôtel St-Paul) et lors de réceptions privées haut de gamme."],
    [/(vin\b|vins\b|œnolog|oenolog|sommelier|spiritueux)/gi, "Je soigne la présentation des plats et des vins, avec un service attentif et discret."],
    [/(banquet|buffet|réception|reception|traiteur|événement|evenement|congrès)/gi, "Chez Foran Événement, j'ai supervisé 175 serveurs et 10 superviseurs pour 1 500 invités au Marché Bonsecours, et je monte salles de banquet et buffets."],
    [/(caisse|paiement|point de vente|encaiss)/gi, "Je suis à l'aise avec la gestion des caisses et leur fermeture."],
    [/(superviseur|responsable|chef d'équipe|gérant|gerant|maître d'hôtel|maitre d'hotel)/gi, "J'ai l'habitude de diriger une équipe de service sur le plancher et de régler les imprévus."],
    [/(pression|rapide|volume|achalandé|rythme)/gi, "Je garde mon calme sous pression, même en grand volume."],
    [/(anglais|bilingue|english)/gi, "Je travaille en français et en anglais."],
  ],
};
const joli = (s) => { s = String(s || "").trim(); return s.length > 3 && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s; };
function posteNet(p) {
  let s = String(p || "")
    .replace(/\s*[,|]\s*(temps (plein|partiel)|part[- ]?time|full[- ]?time|contrat.*|permanent.*|saisonnier.*|sur appel.*|occasionnel.*)$/i, "")
    .replace(/\s+-\s+(.*)$/, (m, suite) => (/^(événements?|évènements?|evenements?|production|spectacles?|expositions?|festivals?|logistique|opérations|banquets?|service|salle|bar)\b/i.test(suite) ? " " + suite : ""))
    .replace(/\s*\((e|ée|euse|se|trice|rice|ère|s|h\/f|f\/h|m\/f|f\/m)\)/gi, "")
    .replace(/[·•](e|rice|trice|euse|se|ère|s)\b/gi, "")
    .replace(/([\p{L}-]+)\s*\/\s*[\p{L}-]+/gu, "$1")
    .replace(/\s+/g, " ").trim();
  if (s.length > 3 && s === s.toUpperCase()) s = s.toLowerCase();
  s = s.replace(/\b(Bar|Banquets?|Service|Salle|Restaurant|Production|Projets?|Événements?|Évènements?|Opérations|Logistique|Spectacles?|Exposition|Atelier|Fabrication|Technique|Gestionnaire|Directeur|Directrice|Coordonnateur|Coordonnatrice|Responsable|Chargé|Chargée)\b/gu, (m, w, i) => (i === 0 ? m : m.toLowerCase()));
  return /^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}
function lettrePour(c) {
  const temp = c.type === "temporaire" || c.cv === "barman" || c.cv === "service";
  const source = `${c.poste || ""} ${c.description || ""}`;
  const choix = POINTS[temp ? "temporaire" : "carriere"]
    .map(([re, phrase], i) => ({ i, phrase, n: (source.match(re) || []).length }))
    .filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 3).sort((a, b) => a.i - b.i).map((x) => x.phrase);
  const poste = posteNet(c.poste) || (temp ? "service" : "gestion de production");
  const chez = c.entreprise ? ` chez ${joli(c.entreprise.split(" (")[0])}` : "";
  const intro = temp
    ? "J'ai plus de 10 ans d'expérience au bar, en salle et en service événementiel à Montréal, du Parking au Club de Golf Métropolitain."
    : "Gestionnaire de production et de projets, j'ai plus de 25 ans d'expérience en événementiel, en arts vivants et en fabrication sur mesure, du Cirque du Soleil au Grand Prix de Formule 1.";
  const defaut = temp ? "J'ai supervisé des équipes de service lors d'événements jusqu'à 1 500 invités." : "J'ai dirigé pendant dix ans Even Even Design et son réseau de sous-traitants, puis géré les opérations du centre Never Apart, avec plus de 35 expositions livrées.";
  const points = choix.length ? choix : [defaut];
  const fin = temp ? "Je suis disponible rapidement. Mon CV est joint." : "Mon CV est joint, et mes projets sont présentés sur www.sylvainbrochu.ca. J'aimerais beaucoup en discuter avec vous.";
  const texte = `Bonjour${c.contact ? " " + c.contact : ""},\n\nJe vous propose ma candidature au poste de ${poste}${chez}${chez.endsWith(".") ? "" : "."}\n\n${intro} ${points.slice(0, 2).join(" ")}${points[2] ? "\n\n" + points[2] : ""}\n\n${fin}\n\nCordialement,\n\n${etat.d.reglages.signature || ""}`;
  return { objet: `Candidature, ${poste} - Sylvain Brochu`, texte };
}
// Lit l'offre (texte complet, courriel, date limite, lien pour postuler) et complète la fiche sans écraser ce qui est déjà rempli.
async function remplirDepuisOffre(c, forcerLettre = false) {
  if (!c.lien) return c;
  const d = await api(`/api/offres/?detail=${encodeURIComponent(c.lien)}&titre=${encodeURIComponent(c.poste || "")}`);
  if (typeof d.description !== "string") throw new Error("lecture des offres pas encore disponible");
  const vide = (k) => !String(c[k] || "").trim();
  if (vide("entreprise") && d.entreprise) c.entreprise = d.entreprise;
  if (vide("poste") && d.titre) c.poste = d.titre;
  if (vide("ville") && d.lieu) c.ville = d.lieu;
  if (vide("salaire") && d.salaire) c.salaire = d.salaire;
  if (vide("echeance") && d.echeance) c.echeance = d.echeance;
  if (vide("courriel") && d.courriel) c.courriel = d.courriel;
  if (vide("formulaire") && !c.courriel) c.formulaire = d.postuler || c.lien;
  c.description = d.description || c.description || "";
  c.contrat = c.contrat || d.contrat || "";
  c.methode = c.courriel ? "courriel" : "site";
  if (forcerLettre || vide("texte")) { const l = lettrePour(c); c.texte = l.texte; if (forcerLettre || vide("objet")) c.objet = l.objet; }
  if (vide("objet")) c.objet = lettrePour(c).objet;
  return c;
}
const avecSignature = (t) => { const sig = etat.d.reglages.signature || ""; return sig && t && !t.includes(sig.split("\n")[0] + "\n") ? `${t.trimEnd()}\n\n${sig}` : t; };
async function copier(t) { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } }
// Candidature par le site de l'employeur : la lettre est copiée, le site s'ouvre, puis on marque l'envoi.
async function postulerSite(c) {
  const lien = c.formulaire || c.lien; if (!lien) return toast("Ajoute le lien du formulaire dans la fiche.", true);
  const ok = c.texte ? await copier(avecSignature(c.texte)) : false;
  window.open(lien, "_blank", "noopener");
  if (!c.ouvertLe) { c.ouvertLe = jour(); noter(c, "Site de l'employeur ouvert pour postuler"); sauver("candidatures"); }
  toast(ok ? "Lettre copiée. Dans le formulaire : colle-la (Cmd+V), joins ton CV, envoie, puis reviens cliquer « Marquer comme envoyée »." : "Le formulaire s'ouvre. Mets-y ta lettre et ton CV, envoie, puis reviens cliquer « Marquer comme envoyée ».");
}
function marquerEnvoyee(c) {
  if (!c.envoyeLe) c.envoyeLe = jour();
  noter(c, c.courriel ? "Marquée envoyée" : "Envoyée sur le site de l'employeur");
  c.statut = "envoye"; sauver("candidatures"); toast(`C'est noté : tu as postulé chez ${nomCourt(c)}. Sans réponse dans ${R()} jours, « Relancer » apparaîtra.`);
}

function preparerCandidature(c) {
  if (!c.courriel && (c.formulaire || c.lien)) return postulerSite(c);
  const mod = (etat.d.modeles || []).find((m) => m.id === (c.type === "temporaire" ? "temporaire" : c.type === "spontanee" ? "spontanee" : "offre"));
  const sig = etat.d.reglages.signature || "";
  const texte = c.texte ? (sig && !c.texte.includes(sig.split("\n")[0] + "\n") ? `${c.texte.trimEnd()}\n\n${sig}` : c.texte) : remplir(mod?.corps, c);
  ouvrirComposeur({ a: c.courriel, sujet: c.objet || remplir(mod?.objet, c), texte, piece: c.cv || "carriere", candidatureId: c.id });
}
function preparerRelance(c) {
  const mod = (etat.d.modeles || []).find((m) => m.id === "relance");
  const d = c.dernierEnvoi || {};
  ouvrirComposeur({ a: c.courriel, sujet: d.sujet ? (/^re\s*:/i.test(d.sujet) ? d.sujet : "Re: " + d.sujet) : remplir(mod?.objet, c), texte: remplir(mod?.corps, c), piece: "", enReponseA: d.idMessage || "", candidatureId: c.id, relance: true });
}

async function synchroniser() {
  const cands = (etat.d.candidatures || []).filter((c) => c.courriel);
  if (!cands.length) return toast("Aucune candidature n'a d'adresse courriel.");
  toast("Vérification des envois et réponses dans Gmail...");
  try {
    const { resultats } = await api("/api/courriels/?action=synchroniser", { method: "POST", body: { adresses: cands.map((c) => c.courriel) } });
    let n = 0;
    cands.forEach((c) => {
      const r = resultats[c.courriel.toLowerCase()]; if (!r) return;
      const avant = JSON.stringify([c.statut, c.envoyeLe, c.reponseLe, c.relanceFaiteLe]);
      if (r.envois.length) {
        const premier = r.envois[0], dernier = r.envois[r.envois.length - 1];
        if (!c.envoyeLe) c.envoyeLe = premier.date.slice(0, 10);
        c.dernierEnvoi = { idMessage: dernier.idMessage, sujet: dernier.sujet, date: dernier.date };
        if (["a_preparer", "brouillon"].includes(c.statut)) { noter(c, `Envoi détecté dans Gmail (${dateCourte(premier.date)})`); c.statut = "envoye"; }
        if (r.envois.length > 1 && c.statut === "envoye") { c.statut = "relance"; c.relanceFaiteLe = dernier.date.slice(0, 10); noter(c, `Relance détectée (${dateCourte(dernier.date)})`); }
        const rep = r.reponses.filter((x) => x.date > premier.date);
        if (rep.length) { const der = rep[rep.length - 1].date.slice(0, 10); if (c.reponseLe !== der) { c.reponseLe = der; c.reponseTraitee = false; noter(c, `Réponse reçue (${dateCourte(der)})`); } }
      } else if (r.brouillons && c.statut === "a_preparer") { c.statut = "brouillon"; noter(c, "Brouillon détecté dans Gmail"); }
      if (avant !== JSON.stringify([c.statut, c.envoyeLe, c.reponseLe, c.relanceFaiteLe])) n++;
    });
    await sauver("candidatures"); rendrePage();
    toast(n ? `${n} candidature${n > 1 ? "s" : ""} mise${n > 1 ? "s" : ""} à jour.` : "Tout est déjà à jour.");
  } catch (e) { toast(e.code === "COURRIEL_ABSENT" ? "La connexion Gmail n'est pas encore configurée (voir Réglages)." : e.message, true); }
}

// ======================================================================
// COMPOSEUR
// ======================================================================
function ouvrirComposeur(o = {}) {
  const reg = etat.d.reglages;
  const mods = etat.d.modeles || [];
  const c = o.candidatureId ? etat.d.candidatures.find((x) => x.id === o.candidatureId) : null;
  ouvrirModale(o.enReponseA && !o.relance ? "Répondre" : o.relance ? "Relance" : "Nouveau courriel", `
    <p class="aide">Envoyé depuis <b>${E(reg.expediteurNom)} &lt;${E(reg.expediteur)}&gt;</b>${c ? ` | Candidature : <b>${E(nomCourt(c))}</b>` : ""}</p>
    <div class="grille-form">
      <label class="champ large"><span>À</span><input name="a" value="${E(o.a || "")}" placeholder="adresse@entreprise.com"></label>
      <label class="champ"><span>Cc</span><input name="cc" value="${E(o.cc || "")}"></label>
      <label class="champ"><span>Cci</span><input name="cci" value="${E(o.cci ?? reg.cci ?? "")}"></label>
      <label class="champ large"><span>Objet</span><input name="sujet" value="${E(o.sujet || "")}"></label>
      <label class="champ"><span>Modèle</span><select name="modele"><option value="">Choisir un modèle...</option>${mods.map((m) => `<option value="${m.id}">${E(m.nom)}</option>`).join("")}</select></label>
      <label class="champ"><span>CV en pièce jointe</span><select name="piece"><option value="">Aucun</option>${listeCVS().map((x) => `<option value="${x.v}" ${o.piece === x.v ? "selected" : ""}>${E(x.court)} (${E(x.fichier)})</option>`).join("")}</select></label>
      <label class="champ large"><span>Message</span><textarea name="texte" rows="14">${E(o.texte || "")}</textarea></label>
      <label class="champ large"><span>Autres pièces jointes</span><input type="file" name="fichiers" multiple></label>
    </div>`,
  `<span class="aide">Pas prêt ? « Garder en brouillon » : tu le retrouves dans Mes courriels, Brouillons.</span>
   <div class="actions">${etat.mail && etat.mail.pret ? `<button class="btn" data-m="brouillon">Garder en brouillon</button>` : ""}<button class="btn laiton" data-m="envoyer">${c && !o.relance ? "Envoyer la candidature" : o.relance ? "Envoyer la relance" : "Envoyer"}</button></div>`,
  (racine) => {
    // Filet de sécurité : le texte en cours est gardé dans le navigateur et redemandé à la réouverture.
    const cleCtx = `${o.candidatureId || ""}|${o.enReponseA || ""}|${o.relance ? 1 : 0}`;
    const noms = ["a", "cc", "cci", "sujet", "texte", "piece"];
    const lireChamps = () => { const r = {}; noms.forEach((n) => { const el = $(`[name="${n}"]`, racine); if (el) r[n] = el.value; }); return r; };
    const depart = JSON.stringify(lireChamps());
    const garde = lireBrouillonLocal(cleCtx);
    if (garde && (garde.sujet || "").trim() + (garde.texte || "").trim() && JSON.stringify(garde) !== depart) {
      noms.forEach((n) => { const el = $(`[name="${n}"]`, racine); if (el && garde[n] != null) el.value = garde[n]; });
      toast("Ton courriel en cours a été récupéré.");
    }
    let tSauv;
    racine.addEventListener("input", () => { clearTimeout(tSauv); tSauv = setTimeout(() => ecrireBrouillonLocal(cleCtx, lireChamps()), 400); });
    const modale = $("#modale");
    modale._avantFermeture = () => {
      clearTimeout(tSauv);
      const actuel = lireChamps();
      const vide = !(actuel.a || "").trim() && !(actuel.sujet || "").trim() && !(actuel.texte || "").trim();
      if (vide || JSON.stringify(actuel) === depart) { oublierBrouillonLocal(); return true; }
      ecrireBrouillonLocal(cleCtx, actuel);
      return confirm("Fermer ce courriel ? Ce que tu as écrit est gardé et te sera reproposé à la prochaine ouverture.");
    };
    const terminer = () => { clearTimeout(tSauv); oublierBrouillonLocal(); modale._avantFermeture = null; };
    $('[name="modele"]', racine).onchange = (e) => {
      const m = mods.find((x) => x.id === e.target.value); if (!m) return;
      if (m.objet) $('[name="sujet"]', racine).value = remplir(m.objet, c || {});
      $('[name="texte"]', racine).value = remplir(m.corps, c || {});
      if (m.cv) $('[name="piece"]', racine).value = m.cv;
    };
    const lireFichiers = async () => {
      const f = $('[name="fichiers"]', racine).files; const out = [];
      for (const x of f) {
        if (x.size > 8e6) throw new Error(`${x.name} dépasse 8 Mo`);
        const b = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.readAsDataURL(x); });
        out.push({ nom: x.name, type: x.type, contenu: b });
      }
      return out;
    };
    const message = async () => ({
      a: $('[name="a"]', racine).value, cc: $('[name="cc"]', racine).value, cci: $('[name="cci"]', racine).value,
      sujet: $('[name="sujet"]', racine).value, texte: $('[name="texte"]', racine).value, piece: $('[name="piece"]', racine).value,
      enReponseA: o.enReponseA || "", references: o.references || [], piecesJointes: await lireFichiers(),
    });
    const apres = (envoye) => {
      if (!c) return;
      if (envoye) {
        if (o.relance) { c.statut = "relance"; c.relanceFaiteLe = jour(); noter(c, "Relance envoyée depuis l'admin"); }
        if (o.enReponseA && c.reponseLe) c.reponseTraitee = true;
        else { if (!c.envoyeLe) c.envoyeLe = jour(); if (["a_preparer", "brouillon"].includes(c.statut)) c.statut = "envoye"; noter(c, "Courriel envoyé depuis l'admin"); }
      } else { if (c.statut === "a_preparer") c.statut = "brouillon"; noter(c, o.relance ? "Brouillon de relance préparé" : "Brouillon préparé"); }
      sauver("candidatures");
    };
    $('[data-m="brouillon"]', racine).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "Enregistrement...";
      try { await api("/api/courriels/?action=brouillon", { method: "POST", body: await message() }); apres(false); terminer(); fermerModale(); toast("Courriel gardé dans les brouillons."); delete etat.boite.listes.brouillons; rendrePage(); }
      catch (err) { b.disabled = false; b.textContent = "Garder en brouillon"; toast(err.code === "COURRIEL_ABSENT" ? "Connexion Gmail pas encore configurée (voir Réglages)." : err.message, true); }
    };
    $('[data-m="envoyer"]', racine).onclick = async (e) => {
      const b = e.currentTarget; const m = await message().catch((err) => { toast(err.message, true); return null; }); if (!m) return;
      if (!m.a.trim()) return toast("Indique à qui envoyer (champ « À »).", true);
      if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.classList.add("laiton"); b.textContent = `Oui, envoyer à ${m.a.split(/[,;]/)[0].trim()}`; return; }
      b.disabled = true; b.textContent = "Envoi...";
      try { await api("/api/courriels/?action=envoyer", { method: "POST", body: m }); apres(true); { const dest = m.a.toLowerCase(); etat.aRepondre = (etat.aRepondre || []).filter((x) => !dest.includes(x.de.courriel)); } terminer(); fermerModale(); toast(c ? `Candidature envoyée à ${nomCourt(c)}.` : "Courriel envoyé."); delete etat.boite.listes.envoyes; rendrePage(); }
      catch (err) { b.disabled = false; b.textContent = "Réessayer l'envoi"; delete b.dataset.ok; toast(err.message, true); }
    };
  });
}

// ======================================================================
// COURRIELS
// ======================================================================
function blocConfigCourriel(court = false) {
  if (etat.mail && etat.mail.envoi) return `<div class="config"><h3>Tes courriels envoyés ne s'affichent pas ici</h3>
    <p class="aide">Tu peux écrire et envoyer : tes courriels partent bien de <b>info@sylvainbrochu.ca</b>. Les réponses arrivent dans ta boîte ${E(etat.mail?.boite || "sylvain@cartel.ca")}, pas dans cette page.</p>
    ${court ? "" : `<p class="aide">Pour voir aussi tes courriels ici, Mika doit brancher la lecture de la boîte. En attendant, rien ne t'empêche d'écrire.</p>`}</div>`;
  return `<div class="config"><h3>La boîte info@ n'est pas encore branchée</h3>
  ${court ? `<p class="aide">En attendant, « Préparer le courriel » ouvre ta propre messagerie.</p>` : `<p class="aide">En attendant, « Préparer le courriel » ouvre ta propre messagerie avec le courriel déjà écrit. Pour la brancher :</p><ol>
    <li>Dans ton compte Google <b>${E(etat.mail?.boite || "sylvain@cartel.ca")}</b>, ouvrir <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">Mots de passe des applications</a> et en créer un nommé « Admin Sylvain ».</li>
    <li>Envoyer ce mot de passe de 16 lettres à Mika, qui l'ajoute dans Vercel (<code>MAIL_APP_PASSWORD</code>, Production) et redéploie.</li>
    <li>La boîte s'affiche ensuite ici.</li></ol>
  <p class="aide">${E(etat.mail?.raison || "")}</p>`}</div>`;
}
function pCourriels() {
  const b = etat.boite;
  if (etat.mail && !etat.mail.pret) {
    $("#page").innerHTML = entete("Mes courriels", "Ta boîte info@sylvainbrochu.ca.",
      peutEnvoyer() ? `<button class="btn laiton" data-act="nouveau-courriel">Nouveau courriel</button>` : "") + blocConfigCourriel();
    return;
  }
  $("#page").innerHTML = entete("Mes courriels", "Ce que tu reçois sur info@sylvainbrochu.ca, ce que tu as envoyé et tes courriels prêts à partir (brouillons).",
    `${b.dossier === "brouillons" ? `<button class="btn" data-act="recreer-brouillons" title="Crée dans Gmail les brouillons des candidatures « Brouillon prêt » qui n'en ont pas">Recréer les brouillons manquants</button>` : ""}<button class="btn" data-act="rafraichir-boite">Actualiser</button><button class="btn laiton" data-act="nouveau-courriel">Nouveau courriel</button>`) + `
  <div class="boite">
    <div class="colonne"><div class="tetecol">
      <div class="dossiers">${[["recus", "Reçus"], ["envoyes", "Envoyés"], ["brouillons", "Brouillons"]].map(([k, n]) => `<button type="button" data-dossier="${k}" aria-pressed="${k === b.dossier}">${n}</button>`).join("")}</div>
      <input class="recherche" style="width:100%" type="search" id="rech-mail" placeholder="Chercher dans ce dossier" value="${E(b.q)}"></div>
      <ul class="messages" id="msgs"><li class="vide" style="padding:14px">Chargement...</li></ul></div>
    <div class="colonne lecteur" id="lecteur"><p class="vide">Choisis un courriel à gauche.</p></div>
  </div>`;
  $("#rech-mail").onkeydown = (e) => { if (e.key === "Enter") { b.q = e.target.value.trim(); chargerListe(true); } };
  chargerListe();
  if (b.ouvert) ouvrirCourriel(b.ouvert.dossier, b.ouvert.uid);
}
async function chargerListe(force = false) {
  const b = etat.boite; const el = $("#msgs"); if (!el) return;
  try {
    const l = await chargerBoite(b.dossier, force);
    if (etat.page !== "courriels") return;
    el.innerHTML = l.length ? l.map((m) => {
      const qui = b.dossier === "recus" ? m.de[0] : m.a[0];
      return `<li class="${m.lu ? "" : "non-lu"}"><button type="button" data-ouvrir="${b.dossier}:${m.uid}" aria-current="${b.ouvert && b.ouvert.uid === m.uid ? "true" : "false"}">
        <span class="de">${b.dossier !== "recus" ? "À : " : ""}${E(qui?.nom || qui?.courriel || "")}</span><span class="date">${dateHeure(m.date)}</span><span class="sujet">${E(m.sujet)}</span></button></li>`;
    }).join("") : `<li class="vide" style="padding:14px">Aucun courriel.</li>`;
  } catch (e) {
    if (e.code === "COURRIEL_ABSENT") { etat.mail = { pret: false, raison: e.message }; return pCourriels(); }
    el.innerHTML = `<li class="vide" style="padding:14px">${E(e.message)}</li>`;
  }
}
async function ouvrirCourriel(dossier, uidMsg) {
  etat.boite.ouvert = { dossier, uid: Number(uidMsg) };
  $$("#msgs [data-ouvrir]").forEach((x) => x.setAttribute("aria-current", x.dataset.ouvrir === `${dossier}:${uidMsg}` ? "true" : "false"));
  const lec = $("#lecteur"); if (!lec) return;
  lec.innerHTML = `<p class="vide">Ouverture...</p>`;
  try {
    const { message: m } = await api(`/api/courriels/?action=lire&dossier=${dossier}&uid=${uidMsg}`);
    const l = etat.boite.listes[dossier]; const it = l && l.find((x) => x.uid === m.uid); if (it && !it.lu) { it.lu = true; majCompteurs(); $(`#msgs [data-ouvrir="${dossier}:${m.uid}"]`)?.parentElement.classList.remove("non-lu"); }
    const exp = m.de[0] || {};
    const c = dossier === "recus" ? candParCourriel(exp.courriel) : candParCourriel(m.a[0]?.courriel);
    const fmt = (a) => a.map((x) => x.nom ? `${E(x.nom)} &lt;${E(x.courriel)}&gt;` : E(x.courriel)).join(", ");
    lec.innerHTML = `<h2>${E(m.sujet)}</h2>
      <div class="meta"><span><b>De :</b> ${fmt(m.de)}</span><span><b>À :</b> ${fmt(m.a)}</span>${m.cc.length ? `<span><b>Cc :</b> ${fmt(m.cc)}</span>` : ""}${m.cci.length ? `<span><b>Cci :</b> ${fmt(m.cci)}</span>` : ""}<span>${new Date(m.date).toLocaleString("fr-CA", { dateStyle: "long", timeStyle: "short" })}</span></div>
      <div class="actions">
        ${dossier === "brouillons" ? `<button class="btn laiton" data-act="envoyer-brouillon" data-uid="${m.uid}">Envoyer ce brouillon</button><button class="btn danger" data-act="supprimer-brouillon" data-uid="${m.uid}">Supprimer</button>` : `<button class="btn laiton" data-act="repondre">Répondre</button>`}
        ${c ? `<button class="btn" data-act="fiche" data-id="${c.id}">Candidature : ${E(c.entreprise)}</button>` : dossier === "recus" ? `<button class="btn" data-act="creer-depuis-courriel">Créer une candidature</button>` : ""}
        ${c && dossier === "recus" && !c.reponseLe ? `<button class="btn" data-act="marquer-reponse" data-id="${c.id}">Marquer comme réponse</button>` : ""}
      </div>
      ${m.pieces.length ? `<div class="pieces">${m.pieces.map((p) => `<a class="btn petit" href="/api/courriels/?action=piece&dossier=${dossier}&uid=${m.uid}&index=${p.index}">${E(p.nom)} (${Math.max(1, Math.round(p.taille / 1024))} Ko)</a>`).join("")}</div>` : ""}
      ${m.html ? `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" title="Contenu du courriel" id="corps-mail"></iframe>` : `<pre>${E(m.texte)}</pre>`}`;
    if (m.html) {
      const f = $("#corps-mail");
      f.srcdoc = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{font:14px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#222;margin:14px;word-wrap:break-word}img{max-width:100%;height:auto}</style>${m.html}`;
      f.onload = () => { try { f.style.height = Math.min(1600, f.contentDocument.body.scrollHeight + 40) + "px"; } catch { /* */ } };
    }
    const attente = dossier === "recus" && (etat.aRepondre || []).find((x) => x.uid === m.uid);
    if (attente) lec.querySelector(".meta").insertAdjacentHTML("afterend", `<div class="bandeau-info attente"><span><b>Ce courriel attend ta réponse</b> depuis ${E(depuis(attente.date).replace(/^il y a /, ""))}. Clique « Répondre ».</span></div>`);
    lec._message = m; lec._cand = c;
  } catch (e) { lec.innerHTML = `<p class="vide">${E(e.message)}</p>`; }
}
function repondre() {
  const m = $("#lecteur")._message; if (!m) return;
  const c = $("#lecteur")._cand;
  const a = (m.de[0] || {}).courriel;
  const cite = m.texte ? "\n\n\n" + `Le ${new Date(m.date).toLocaleString("fr-CA", { dateStyle: "long", timeStyle: "short" })}, ${m.de[0]?.nom || a} a écrit :\n` + m.texte.split("\n").map((l) => "> " + l).join("\n") : "";
  ouvrirComposeur({ a, sujet: /^re\s*:/i.test(m.sujet) ? m.sujet : "Re: " + m.sujet, texte: (c?.contact ? `Bonjour ${c.contact},` : "Bonjour,") + "\n\n\n\n" + (etat.d.reglages.signature || "") + cite, enReponseA: m.idMessage, references: [...(m.references || []), m.idMessage].filter(Boolean), candidatureId: c?.id, cci: "" });
}

// ======================================================================
// OFFRES
// ======================================================================
const RECHERCHES = {
  carriere: ["directeur de production", "chargé de projets événementiel", "gestionnaire de projets production", "directeur des opérations", "directeur technique", "chargé de projets expositions"],
  temporaire: ["barman", "serveur banquet", "maître d'hôtel", "superviseur événements"],
};
const SITES = [
  ["Indeed", (q) => `https://ca.indeed.com/jobs?q=${encodeURIComponent(q)}&l=${encodeURIComponent("Montréal, QC")}&sort=date`],
  ["LinkedIn", (q) => `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(q)}&location=${encodeURIComponent("Montréal, Québec, Canada")}&sortBy=DD`],
  ["Guichet-Emplois", (q) => `https://www.guichetemplois.gc.ca/jobsearch/rechercheemplois?searchstring=${encodeURIComponent(q)}&locationstring=${encodeURIComponent("Montréal, QC")}&sort=D`],
  ["Hôtellerie Jobs", (q) => `https://www.hotelleriejobs.com/fr/jobs?search=${encodeURIComponent(q)}`],
];
function pOffres() {
  $("#page").innerHTML = entete("Offres d'emploi", "Des offres en production, en événementiel et en bar ou service, cherchées pour toi chaque jour sur près de 40 sites d'emploi et pages carrières d'employeurs du grand Montréal. Clique « Postuler » sur celle qui t'intéresse.",
    `<button class="btn" data-act="ajouter-offre">Ajouter une offre trouvée ailleurs</button><button class="btn" data-act="rafraichir-offres">Chercher maintenant</button>`) + `
  <div class="filtres" id="filtres-off"></div>
  <div class="barre-outils"><input class="recherche" type="search" id="rech-off" placeholder="Filtrer par mot (production, bar...)" value="${E(etat.rechOffres)}"><span class="aide" id="etat-off"></span></div>
  <div class="offres" id="liste-off"><p class="vide"><span class="tourne"></span> Recherche des offres...</p></div>
  <details class="carte plus-loin" id="det-carte"><summary><h2>Voir les offres sur la carte</h2><span class="aide" id="geo-etat"></span></summary>
    <div id="carte-off" class="carte-geo" role="region" aria-label="Carte des offres d'emploi"></div>
    <p class="aide legende"><span class="pt pt-c"></span> Carrière <span class="pt pt-t"></span> Bar et service <span class="pt pt-v"></span> Pâle : position de la ville (adresse pas encore trouvée)</p></details>
  <details class="carte plus-loin"><summary><h2>Chercher toi-même sur d'autres sites</h2><span class="aide">Indeed, LinkedIn, Guichet-Emplois</span></summary>
    <div class="liens-rapides">${["carriere", "temporaire"].map((p) => `<div class="groupe"><h4>${p === "carriere" ? "Carrière" : "Bar et service"}</h4>${RECHERCHES[p].map((q) => `<div style="margin-bottom:6px"><b style="font-size:.84rem">${E(q)}</b><br>${SITES.filter(([n]) => p === "temporaire" || n !== "Hôtellerie Jobs").map(([n, f]) => `<a href="${E(f(q))}" target="_blank" rel="noopener" style="display:inline;margin-right:8px">${n}</a>`).join("")}</div>`).join("")}</div>`).join("")}</div>
    <p class="aide" style="margin-top:10px">Indeed et LinkedIn ne laissent pas lire leurs offres automatiquement : ces liens ouvrent leurs recherches, les plus récentes d'abord. Si tu trouves une offre, « Ajouter une offre trouvée ailleurs ».</p></details>
  <details class="carte plus-loin"><summary><h2>Les sites lus</h2><span class="aide" id="sources-resume"></span></summary><div id="sources-off"><p class="vide">Chargement...</p></div></details>
  <details class="carte plus-loin"><summary><h2>Tes profils sur les sites d'emploi</h2><span class="aide">${(etat.d.plateformes || []).filter((p) => p.profilCree).length}/${(etat.d.plateformes || []).length} faits</span></summary>
    <p class="aide">Crée ton compte sur chaque site, mets-y ton CV, puis coche ici.</p>
    <ul class="liste">${(etat.d.plateformes || []).map((p, i) => `<li><div class="t"><b><a href="${E(p.compte)}" target="_blank" rel="noopener">${E(p.nom)}</a></b><small>CV conseillé : ${E(infoCV(p.profil).nom)}</small></div>
      <div class="actions"><label class="aide"><input type="checkbox" data-plat="${i}" data-k="profilCree" ${p.profilCree ? "checked" : ""}> Compte créé</label>
      <select class="choix" data-plat="${i}" data-k="cvTeleverse"><option value="">CV pas encore mis</option>${listeCVS().map((x) => `<option value="${x.v}" ${p.cvTeleverse === x.v ? "selected" : ""}>${E(x.court)} en ligne</option>`).join("")}</select></div></li>`).join("")}</ul></details>`;
  $("#rech-off").oninput = (e) => { etat.rechOffres = e.target.value; listerOffres(); };
  $$("[data-plat]").forEach((el) => { el.onchange = () => { const p = etat.d.plateformes[el.dataset.plat]; p[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value; sauver("plateformes"); }; });
  $("#det-carte").ontoggle = (e) => { if (e.target.open) { etat.carteCadree = false; majCarte(($("#liste-off") || {})._offres || []); if (etat.offres?.geoAttente > 0) localiserOffres(); } };
  listerOffres();
}
async function listerOffres(masq = new Set(etat.d["offres-masquees"] || []), force = false) {
  const el = $("#liste-off"); if (!el) return;
  let o;
  try { o = await chargerOffres(force); } catch (e) { el.innerHTML = `<p class="vide">Impossible de charger les offres pour l'instant (${E(e.message)}). <button class="btn petit" data-act="rafraichir-offres">Réessayer</button></p>`; return; }
  if (etat.page !== "offres") return;
  afficherEtatOffres();
  const sauvees = (etat.d["offres-sauvees"] || []).map((x) => ({ ...x, sauvee: true, sal: x.sal || null }));
  const toutes = [...sauvees, ...o.offres.filter((x) => !masq.has(x.id))];
  const FILTRES = [["tous", "Toutes", (x) => !sous60(x)], ["nouvelles", "Nouvelles", (x) => estNouvelle(x) && !sous60(x)], ["carriere", "Carrière", (x) => x.profil === "carriere" && !sous60(x)], ["temporaire", "Bar et service", (x) => x.profil === "temporaire"], ["sauvees", "Ajoutées à la main", (x) => x.sauvee]];
  const f = FILTRES.find((x) => x[0] === etat.profilOffres) || FILTRES[0];
  $("#filtres-off").innerHTML = FILTRES.map(([k, n, fn]) => `<button type="button" data-profil="${k}" aria-pressed="${k === f[0]}">${n} <b>${toutes.filter(fn).length}</b></button>`).join("");
  const q = etat.rechOffres.toLowerCase();
  const cherche = (x) => !q || `${x.titre} ${x.entreprise} ${x.lieu} ${x.resume}`.toLowerCase().includes(q);
  const l = trierOffres(toutes.filter(f[2]).filter(cherche));
  const bas = ["tous", "carriere", "nouvelles"].includes(f[0]) ? trierOffres(toutes.filter((x) => sous60(x) && (f[0] !== "nouvelles" || estNouvelle(x))).filter(cherche)) : [];
  const liees = new Map((etat.d.candidatures || []).filter((c) => c.lien).map((c) => [c.lien, c]));
  if ($("#det-carte")?.open) { etat.carteCadree = false; majCarte(l); if (o.geoAttente > 0) localiserOffres(); }
  const carte = (x) => {
    const c = liees.get(x.url); const neuve = estNouvelle(x); const s = pertinence(x); const niv = niveau(x, s); const sal = salaireCourt(x);
    return `<article class="offre${neuve ? " neuve" : ""}${niv === "Très intéressante" ? " top" : ""}"><div>
      <h3>${neuve ? `<span class="pastille p-neuve">Nouvelle</span> ` : ""}<a href="${E(x.url)}" target="_blank" rel="noopener">${E(x.titre)}</a></h3>
      <div class="m"><span><b>${E(x.entreprise || "")}</b></span>${x.lieu ? `<span>${E(x.lieu)}</span>` : ""}${x.contrat ? `<span>${E(x.contrat)}</span>` : ""}${x.date ? `<span>${dateCourte(x.date)}</span>` : ""}${x.echeance ? `<span class="${ecart(jour(), x.echeance) <= 7 ? "ko-txt" : ""}">limite ${dateCourte(x.echeance)}</span>` : ""}</div>
      <div class="m etiquettes">${niv ? `<span class="pastille p-top">${niv}</span>` : ""}${sal ? `<span class="pastille ${sous60(x) ? "p-bas" : "p-salaire"}" title="${E(x.salaire || "")}">${E(sal)}</span>` : x.profil !== "temporaire" ? `<span class="pastille p-sans">Salaire non indiqué</span>` : ""}${x.methode === "courriel" ? `<span class="pastille p-envoye">Par courriel</span>` : x.methode === "site" ? `<span class="pastille p-brouillon">Sur le site</span>` : ""}<span class="pastille">${x.profil === "temporaire" ? "Bar et service" : "Carrière"}</span></div></div>
    <div class="actions">${c ? `<button class="btn petit" data-act="fiche" data-id="${c.id}">Voir la candidature</button>` : `<button class="btn laiton" data-act="offre-vers-cand" data-oid="${x.id}">Postuler</button>`}<button class="btn petit" data-act="lire-offre" data-oid="${x.id}">Lire l'offre</button>${x.sauvee ? `<button class="btn petit lien danger" data-act="retirer-offre" data-oid="${x.id}">Retirer</button>` : `<button class="btn petit lien" data-act="masquer-offre" data-oid="${x.id}" title="Cette offre ne s'affichera plus">Ignorer</button>`}</div>
    ${x.resume ? `<p>${E(x.resume)}</p>` : ""}<div class="detail-offre" id="det-${x.id}" hidden></div></article>`;
  };
  el.innerHTML = (l.length ? `<p class="aide tri">Classées de la plus intéressante à la moins intéressante pour toi : le poste, le milieu, le salaire et la fraîcheur de l'offre.</p>` + l.map(carte).join("")
    : `<p class="vide">${f[0] === "nouvelles" ? "Pas de nouvelle offre depuis ta dernière visite." : f[0] === "sauvees" ? "Aucune offre ajoutée à la main pour l'instant." : "Aucune offre ici."}</p>`)
    + (bas.length ? `<details class="carte plus-loin bas60"><summary><h2>Sous 60 000 $ par an</h2><span class="aide">${bas.length} offre${bas.length > 1 ? "s" : ""} carrière, mise${bas.length > 1 ? "s" : ""} à part</span></summary><div class="offres">${bas.map(carte).join("")}</div></details>` : "");
  el._offres = [...l, ...bas];
  noterVues(o.offres);
  sourcesLues(o);
}
// Les sites lus pour moi, avec le nombre d'offres trouvées et les erreurs.
function sourcesLues(o) {
  const el = $("#sources-off"); if (!el || !o.etat) return;
  const groupes = new Map();
  o.etat.forEach((s) => { const nom = s.source.split(" : ")[0]; const g = groupes.get(nom) || { nom, ok: 0, ko: 0, n: 0, erreurs: [] }; s.ok ? g.ok++ : (g.ko++, g.erreurs.push(s.erreur)); g.n += s.nombre || 0; groupes.set(nom, g); });
  const l = [...groupes.values()];
  $("#sources-resume").textContent = `${l.filter((g) => g.ok).length} sites sur ${l.length} lus, ${o.etat.filter((s) => s.ok).length} recherches sur ${o.etat.length}`;
  el.innerHTML = `<ul class="liste">${l.map((g) => `<li><div class="t"><b>${E(g.nom)}</b><small>${g.ok + g.ko > 1 ? `${g.ok + g.ko} recherches` : "1 recherche"}${g.ko ? ` | ${g.ko} en échec : ${E(g.erreurs[0] || "")}` : ""}</small></div><span class="${g.ok ? (g.ko ? "aide" : "ok-txt") : "ko-txt"}">${g.ok ? `${g.n} offre${g.n > 1 ? "s" : ""}` : "Non lu"}</span></li>`).join("")}</ul>
    <p class="aide" style="margin-top:8px">Les offres sont ensuite filtrées : grand Montréal, postes de gestion de ton milieu, sans restauration rapide. Indeed, Glassdoor et Jobboom bloquent la lecture automatique : leurs offres arrivent par leurs alertes courriel sur info@.</p>`;
}
// ---------- Carte des offres (MapLibre + fond OpenFreeMap « Liberty », style proche de Google Maps) ----------
let carteLibPret = null;
function chargerCarteLib() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (carteLibPret) return carteLibPret;
  carteLibPret = new Promise((ok, ko) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css"; document.head.appendChild(css);
    const js = document.createElement("script"); js.src = "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"; js.onload = () => ok(window.maplibregl); js.onerror = ko; document.head.appendChild(js);
  });
  return carteLibPret;
}
const epingle = (couleur, approx) => `<svg width="${approx ? 22 : 28}" height="${approx ? 30 : 38}" viewBox="0 0 28 38" aria-hidden="true"><path d="M14 1C7 1 1.5 6.4 1.5 13.3 1.5 22.6 14 37 14 37s12.5-14.4 12.5-23.7C26.5 6.4 21 1 14 1z" fill="${couleur}" fill-opacity="${approx ? 0.55 : 1}" stroke="#fff" stroke-width="2"/><circle cx="14" cy="13.5" r="${approx ? 3.6 : 4.6}" fill="#fff"/></svg>`;
async function majCarte(liste) {
  const boite = $("#carte-off"); if (!boite) return;
  let ml; try { ml = await chargerCarteLib(); } catch { boite.innerHTML = `<p class="vide">Carte indisponible.</p>`; return; }
  if (!boite.isConnected) return;
  if (!etat.carte || etat.carte.getContainer() !== boite) {
    etat.carte = new ml.Map({ container: boite, style: "https://tiles.openfreemap.org/styles/liberty", center: [-73.65, 45.55], zoom: 7.2, attributionControl: { compact: true } });
    etat.carte.addControl(new ml.NavigationControl({ showCompass: false }), "top-left");
    etat.carte.scrollZoom.disable();
    etat.marqueurs = [];
    etat.carteCadree = false;
  }
  (etat.marqueurs || []).forEach((m) => m.remove());
  etat.marqueurs = [];
  const places = liste.filter((x) => x.geo && x.geo.lat);
  const compte = {};
  const bornes = new ml.LngLatBounds();
  places.forEach((x) => {
    const k = `${x.geo.lat.toFixed(3)},${x.geo.lon.toFixed(3)}`; const n = (compte[k] = (compte[k] || 0) + 1) - 1;
    const ang = n * 2.4, ray = n ? 0.004 * Math.sqrt(n) : 0; // décale les offres au même endroit
    const pos = [x.geo.lon + ray * Math.cos(ang), x.geo.lat + ray * Math.sin(ang)];
    const temp = x.profil === "temporaire", approx = x.geo.precis !== "entreprise";
    const el = document.createElement("button");
    el.type = "button"; el.className = "epingle"; el.title = `${x.titre} | ${x.entreprise || ""}`;
    el.innerHTML = epingle(temp ? "#e0a33a" : "#1a7f5a", approx);
    const pop = new ml.Popup({ offset: 30, closeButton: true, maxWidth: "280px" }).setHTML(`<b>${E(x.titre)}</b><br>${E(x.entreprise || "")}<br><span style="color:#666">${E(x.lieu || "")}${approx ? " (position de la ville)" : ""}</span><br><a href="${E(x.url)}" target="_blank" rel="noopener">Voir l'offre</a>`);
    etat.marqueurs.push(new ml.Marker({ element: el, anchor: "bottom" }).setLngLat(pos).setPopup(pop).addTo(etat.carte));
    bornes.extend(pos);
  });
  if (places.length && !etat.carteCadree) { etat.carte.fitBounds(bornes, { padding: 50, maxZoom: 11, duration: 0 }); etat.carteCadree = true; }
  setTimeout(() => etat.carte && etat.carte.resize(), 50);
  const ge = $("#geo-etat");
  if (ge) ge.textContent = `${places.length}/${liste.length} offres placées${etat.offres && etat.offres.geoAttente ? `, localisation en cours (${etat.offres.geoAttente} restantes)` : ""}`;
}
let localisationEnCours = false;
async function localiserOffres() {
  if (localisationEnCours) return; localisationEnCours = true;
  try {
    for (let i = 0; i < 12; i++) {
      const r = await api("/api/offres/?geo=1");
      etat.offres = r;
      if (etat.page !== "offres") break;
      const l = (($("#liste-off") || {})._offres || []).map((x) => r.offres.find((y) => y.id === x.id) || x);
      if ($("#liste-off")) $("#liste-off")._offres = l;
      etat.carteCadree = false;
      await majCarte(l);
      if (!r.geoAttente) break;
    }
  } catch { /* on réessaiera au prochain affichage */ } finally { localisationEnCours = false; }
}
function offreParId(id) { return (($("#liste-off") || {})._offres || []).find((x) => x.id === id) || (etat.offres?.offres || []).find((x) => x.id === id) || (etat.d["offres-sauvees"] || []).find((x) => x.id === id); }

// ======================================================================
// CV
// ======================================================================
const CV_VIDE = () => ({ nom: "SYLVAIN BROCHU", titre: "", courriel: "info@sylvainbrochu.ca", telephone: "514-299-5986", linkedin: "https://www.linkedin.com/in/sylvain-brochu-profil", site: "https://www.sylvainbrochu.ca/", lieu: "Montréal, Québec | Disponible immédiatement", disposition: "une_ligne", compact: true, profil: "", titreCompetences: "Compétences clés", competences: [], titreExperiences: "Expériences professionnelles", experiences: [], sections: [] });

function pCV() {
  if (!existeCV(etat.cvOnglet)) etat.cvOnglet = listeCVS()[0].v;
  const v = etat.cvOnglet; const cle = `cv-${v}`; const info = infoCV(v);
  if (!etat.d[cle]) etat.d[cle] = CV_VIDE();
  const cv = etat.d[cle];
  const aide = info.surLeSite || v === "carriere"
    ? "Ton CV carrière est celui de ton site. « Publier sur le site » remplace le PDF que les visiteurs téléchargent, et celui joint à tes courriels."
    : `Ton ${info.court.toLowerCase()} n'est jamais affiché sur ton site, il est seulement joint à tes courriels quand tu le choisis.`;
  $("#page").innerHTML = entete("Mon CV", aide,
    `<button class="btn" data-act="cv-importer">Importer un CV</button><a class="btn" href="/api/cv/?v=${v}" target="_blank" rel="noopener">Voir le CV actuel</a><button class="btn" data-act="cv-pdf">Télécharger ce PDF</button><button class="btn plein" data-act="cv-publier">${v === "carriere" ? "Publier sur le site" : "L'utiliser dans les courriels"}</button>`) + `
  <div class="filtres">${listeCVS().map((x) => `<button type="button" data-cv="${x.v}" aria-pressed="${x.v === v}">${E(x.court)}${x.v === "carriere" ? " (sur le site)" : " (privé)"}</button>`).join("")}
    <button type="button" data-act="cv-nouveau" class="cv-plus">+ Nouvelle version</button></div>
  <div class="cv-barre-version"><span>Version ouverte : <b>${E(info.court)}</b></span>
    <span class="actions"><button class="btn petit" data-act="cv-renommer">Renommer</button>${v === "carriere" ? "" : `<button class="btn petit danger" data-act="cv-supprimer">Supprimer cette version</button>`}</span></div>
  <div class="cv-grille">
    <div class="pile" id="ed-cv">
      <section class="carte"><h2>En-tête</h2><div class="grille-form">
        ${[["nom", "Nom"], ["titre", "Titre"], ["courriel", "Courriel"], ["telephone", "Téléphone"], ["linkedin", "LinkedIn"], ["site", "Site web"]].map(([k, n]) => `<label class="champ"><span>${n}</span><input data-k="${k}" value="${E(cv[k] || "")}"></label>`).join("")}
        <label class="champ large"><span>Ligne lieu et disponibilité</span><input data-k="lieu" value="${E(cv.lieu || "")}"></label>
        <label class="champ"><span>Mise en page des postes</span><select data-k="disposition"><option value="deux_lignes" ${cv.disposition !== "une_ligne" ? "selected" : ""}>Lieu et dates sous le poste</option><option value="une_ligne" ${cv.disposition === "une_ligne" ? "selected" : ""}>Lieu et dates à droite</option></select></label>
        <label class="champ"><span>Densité</span><select data-k="compact"><option value="" ${!cv.compact ? "selected" : ""}>Aérée</option><option value="1" ${cv.compact ? "selected" : ""}>Compacte (tient sur moins de pages)</option></select></label>
      </div></section>
      <section class="carte"><h2>Profil</h2><textarea class="notes-libres" data-k="profil" style="min-height:110px">${E(cv.profil || "")}</textarea></section>
      <section class="carte"><header><h2>Compétences</h2><button class="btn petit" data-cvact="ajout-comp">Ajouter</button></header>
        <label class="champ" style="margin-bottom:10px"><span>Titre de la section</span><input data-k="titreCompetences" value="${E(cv.titreCompetences || "Compétences clés")}"></label>
        <div class="pile">${(cv.competences || []).map((x, i) => `<div class="bloc-ed"><div class="grille-form" style="grid-template-columns:160px minmax(0,1fr)"><label class="champ"><span>Libellé</span><input data-comp="${i}" data-ck="label" value="${E(x.label)}"></label><label class="champ"><span>Détail</span><input data-comp="${i}" data-ck="texte" value="${E(x.texte)}"></label></div>${outilsBloc("comp", i)}</div>`).join("")}</div></section>
      <section class="carte"><header><h2>Expériences</h2><button class="btn petit" data-cvact="ajout-exp">Ajouter un poste</button></header>
        <label class="champ" style="margin-bottom:10px"><span>Titre de la section</span><input data-k="titreExperiences" value="${E(cv.titreExperiences || "Expériences professionnelles")}"></label>
        <div class="pile">${(cv.experiences || []).map((x, i) => `<div class="bloc-ed"><div class="grille-form">
          <label class="champ"><span>Poste</span><input data-exp="${i}" data-ck="poste" value="${E(x.poste)}"></label>
          <label class="champ"><span>Employeur</span><input data-exp="${i}" data-ck="employeur" value="${E(x.employeur)}"></label>
          <label class="champ large"><span>Lieu et dates</span><input data-exp="${i}" data-ck="lieu" value="${E(x.lieu)}"></label>
          <label class="champ large"><span>Réalisations (une par ligne)</span><textarea data-exp="${i}" data-ck="puces" rows="${Math.max(3, (x.puces || []).length + 1)}">${E((x.puces || []).join("\n"))}</textarea></label></div>${outilsBloc("exp", i)}</div>`).join("")}</div></section>
      <section class="carte"><header><h2>Autres sections</h2><button class="btn petit" data-cvact="ajout-sec">Ajouter une section</button></header>
        <div class="pile">${(cv.sections || []).map((x, i) => `<div class="bloc-ed"><div class="grille-form"><label class="champ large"><span>Titre</span><input data-sec="${i}" data-ck="titre" value="${E(x.titre)}"></label>
          <label class="champ large"><span>Lignes (une par ligne)</span><textarea data-sec="${i}" data-ck="puces" rows="${Math.max(2, (x.puces || []).length + 1)}">${E((x.puces || []).join("\n"))}</textarea></label></div>${outilsBloc("sec", i)}</div>`).join("")}</div></section>
    </div>
    <div class="apercu"><div class="feuille" id="apercu"></div><p class="aide" style="color:#f2eee7;margin:10px 0 0" id="pages-cv"></p></div>
  </div>`;
  apercuCV();
  const ed = $("#ed-cv");
  ed.addEventListener("input", (e) => {
    const t = e.target; const cv = etat.d[cle];
    if (t.dataset.k) cv[t.dataset.k] = t.dataset.k === "compact" ? Boolean(t.value) : t.value;
    const liste = (n, k) => { const arr = cv[n]; const o = arr[Number(t.dataset[k])]; o[t.dataset.ck] = t.dataset.ck === "puces" ? t.value.split("\n").map((s) => s.trim()).filter(Boolean) : t.value; };
    if (t.dataset.comp !== undefined) liste("competences", "comp");
    if (t.dataset.exp !== undefined) liste("experiences", "exp");
    if (t.dataset.sec !== undefined) liste("sections", "sec");
    apercuCV(); sauver(cle, 1200);
  });
  ed.addEventListener("change", (e) => { if (e.target.tagName === "SELECT") e.target.dispatchEvent(new Event("input", { bubbles: true })); });
}
const outilsBloc = (t, i) => `<div class="actions" style="justify-content:flex-end"><button class="btn petit" data-cvact="haut" data-t="${t}" data-i="${i}" title="Monter">Monter</button><button class="btn petit" data-cvact="bas" data-t="${t}" data-i="${i}" title="Descendre">Descendre</button><button class="btn petit danger" data-cvact="retirer" data-t="${t}" data-i="${i}">Retirer</button></div>`;
function apercuCV() {
  const cv = etat.d[`cv-${etat.cvOnglet}`]; const el = $("#apercu"); if (!el) return;
  const p = (s) => E(String(s || "").replace(/[\u2013\u2014]/g, "-"));
  el.innerHTML = `<h1>${p(cv.nom)}</h1><p class="tt">${p(cv.titre)}</p>
    <p class="ct">📧 ${p(cv.courriel)} | 📞 ${p(cv.telephone)}</p><p class="ct">🔗 LinkedIn: <a>${p(cv.linkedin)}</a></p><p class="ct">🔗 Portfolio &amp; site web: <a>${p(cv.site)}</a></p><p class="ct">📍 ${p(cv.lieu)}</p>
    ${cv.profil ? `<h2>Profil</h2><p class="ct">${p(cv.profil)}</p>` : ""}
    ${(cv.competences || []).length ? `<h2>${p(cv.titreCompetences || "Compétences clés")}</h2><ul>${cv.competences.map((x) => `<li>${x.label ? `<b>${p(x.label)}${x.texte ? " :" : ""}</b> ` : ""}${p(x.texte)}</li>`).join("")}</ul>` : ""}
    ${(cv.experiences || []).length ? `<h2>${p(cv.titreExperiences || "Expériences professionnelles")}</h2>${cv.experiences.map((x) => cv.disposition === "une_ligne"
      ? `<div class="ligne"><p class="po">${p(x.poste)}${x.employeur ? " - " + p(x.employeur) : ""}</p><p class="po li">${p(x.lieu)}</p></div><ul>${(x.puces || []).map((y) => `<li>${p(y)}</li>`).join("")}</ul>`
      : `<p class="po">${p(x.poste)}${x.employeur ? " - " + p(x.employeur) : ""}</p><p class="li">${p(x.lieu)}</p><ul>${(x.puces || []).map((y) => `<li>${p(y)}</li>`).join("")}</ul>`).join("")}` : ""}
    ${(cv.sections || []).map((s) => `<h2>${p(s.titre)}</h2><ul>${(s.puces || []).map((y) => `<li>${p(y)}</li>`).join("")}</ul>`).join("")}`;
}
async function actionCV(a, el) {
  const cle = `cv-${etat.cvOnglet}`; const cv = etat.d[cle];
  const tab = { comp: "competences", exp: "experiences", sec: "sections" }[el.dataset.t];
  if (a === "ajout-comp") (cv.competences = cv.competences || []).push({ label: "", texte: "" });
  if (a === "ajout-exp") (cv.experiences = cv.experiences || []).unshift({ poste: "", employeur: "", lieu: "", puces: [] });
  if (a === "ajout-sec") (cv.sections = cv.sections || []).push({ titre: "", puces: [] });
  if (["haut", "bas", "retirer"].includes(a)) {
    const arr = cv[tab]; const i = Number(el.dataset.i);
    if (a === "retirer") arr.splice(i, 1);
    else { const j = a === "haut" ? i - 1 : i + 1; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; }
  }
  sauver(cle); pCV();
}
// ---------- Versions de CV : créer, renommer, supprimer, importer ----------
const slugCV = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "cv";
function slugLibre(base) {
  let s = slugCV(base), n = 2;
  while (existeCV(s)) s = `${slugCV(base)}-${n++}`;
  return s;
}
const nomFichierCV = (nom) => `Sylvain-Brochu-CV-${slugCV(nom).split("-").map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join("-")}.pdf`;

// Ajoute une version à la liste et ouvre son onglet.
async function ajouterVersion(nom, donnees) {
  const v = slugLibre(nom);
  const court = /^cv\b/i.test(nom.trim()) ? nom.trim() : `CV ${nom.trim()}`;
  etat.d.cvs = [...listeCVS(), { v, nom: nom.trim().toLowerCase(), court, fichier: nomFichierCV(nom) }];
  etat.d[`cv-${v}`] = donnees;
  await sauver(`cv-${v}`);
  await sauver("cvs");
  etat.cvOnglet = v;
  pCV();
  return v;
}

function nouveauCV() {
  ouvrirModale("Nouvelle version de CV",
    `<label class="champ large"><span>Nom de cette version</span><input name="nom" placeholder="Par exemple : chargé de projet, réception, livraison"></label>
     <p class="aide">Tu pars d'un CV vide. Pour partir d'un fichier que tu as déjà, utilise plutôt « Importer un CV ».</p>`,
    `<span></span><button class="btn plein" data-m="ok">Créer</button>`, (m) => {
      const go = async () => {
        const nom = $('[name="nom"]', m).value.trim();
        if (!nom) return toast("Donne un nom à cette version.", true);
        fermerModale();
        const cv = CV_VIDE(); cv.titre = nom;
        await ajouterVersion(nom, cv);
        toast(`« ${nom} » est créé. Remplis-le ici, puis clique « L'utiliser dans les courriels ».`);
      };
      $('[data-m="ok"]', m).onclick = go;
      $('[name="nom"]', m).onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
    });
}

function renommerCV() {
  const info = infoCV(etat.cvOnglet);
  ouvrirModale("Renommer cette version",
    `<label class="champ large"><span>Nom affiché</span><input name="court" value="${E(info.court)}"></label>
     <p class="aide">C'est le nom que tu vois dans l'admin et dans le choix du CV à joindre. L'adresse du CV ne change pas.</p>`,
    `<span></span><button class="btn plein" data-m="ok">Enregistrer</button>`, (m) => {
      $('[data-m="ok"]', m).onclick = async () => {
        const court = $('[name="court"]', m).value.trim();
        if (!court) return toast("Le nom ne peut pas être vide.", true);
        etat.d.cvs = listeCVS().map((x) => (x.v === info.v ? { ...x, court, nom: court.replace(/^cv\s*/i, "").toLowerCase() } : x));
        await sauver("cvs");
        fermerModale(); pCV(); toast("Nom changé.");
      };
    });
}

function supprimerCV() {
  const info = infoCV(etat.cvOnglet);
  if (info.v === "carriere") return;
  ouvrirModale("Supprimer cette version",
    `<p>Supprimer <b>${E(info.court)}</b> ? Son contenu et son PDF sont effacés. Tes candidatures qui l'utilisaient reprendront le CV carrière.</p>`,
    `<span></span><button class="btn danger" data-m="ok">Supprimer</button>`, (m) => {
      $('[data-m="ok"]', m).onclick = async () => {
        try { await api(`/api/donnees/?cle=cv-${info.v}`, { method: "DELETE" }); } catch (e) { return toast(e.message, true); }
        etat.d.cvs = listeCVS().filter((x) => x.v !== info.v);
        delete etat.d[`cv-${info.v}`];
        await sauver("cvs");
        etat.cvOnglet = "carriere";
        fermerModale(); pCV(); toast(`${info.court} supprimé.`);
      };
    });
}

// Importer un CV : Sylvain envoie son fichier (ou colle le texte), on le range dans la mise en
// page du site, puis il corrige ce qu'il veut dans l'éditeur. Rien n'est publié tant qu'il ne
// clique pas « Publier sur le site » ou « L'utiliser dans les courriels ».
function importerCV() {
  let enCours = false;
  ouvrirModale("Importer un CV", `
    <p class="aide">Envoie le CV que tu as déjà (Word, PDF ou texte). Je le remets dans la même mise en page que tes autres CV, et tu le corriges ici avant de l'utiliser.</p>
    <label class="champ large"><span>Nom de cette version</span><input name="nom" placeholder="Par exemple : chargé de projet"></label>
    <div class="imp-depot" id="imp-depot">
      <label class="btn">Choisir un fichier<input type="file" accept=".docx,.pdf,.txt,.rtf,.html,.htm" hidden></label>
      <span id="imp-nom">Aucun fichier choisi. Word (.docx) donne le meilleur résultat.</span>
    </div>
    <details class="imp-coller"><summary>Ou coller le texte du CV</summary>
      <textarea name="texte" rows="7" placeholder="Colle ici tout le texte du CV."></textarea></details>
    <label class="champ large" style="margin-top:12px"><span>Où le mettre</span><select name="cible">
      <option value="">Créer une nouvelle version</option>
      ${listeCVS().map((x) => `<option value="${x.v}">Remplacer ${E(x.court)}</option>`).join("")}
    </select></label>
    <p class="aide imp-attente" hidden><span class="tourne"></span> Lecture du CV...</p>
    <div id="imp-resultat"></div>`,
  `<span></span><button class="btn plein" data-m="lire">Lire ce CV</button>`, (m) => {
    let fichier = null, lu = null;
    const champFichier = $('input[type="file"]', m);
    champFichier.onchange = () => {
      fichier = champFichier.files[0] || null;
      $("#imp-nom", m).textContent = fichier ? fichier.name : "Aucun fichier choisi.";
      if (fichier && !$('[name="nom"]', m).value.trim()) $('[name="nom"]', m).value = fichier.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim();
    };

    const lireFichier = (f) => new Promise((ok, non) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => non(new Error("Fichier illisible.")); r.readAsDataURL(f); });

    $('[data-m="lire"]', m).onclick = async () => {
      if (enCours) return;
      const nom = $('[name="nom"]', m).value.trim();
      const texte = $('[name="texte"]', m).value.trim();
      if (!fichier && !texte) return toast("Choisis un fichier ou colle le texte du CV.", true);
      if (!nom && !$('[name="cible"]', m).value) return toast("Donne un nom à cette version.", true);
      enCours = true; $(".imp-attente", m).hidden = false; $('[data-m="lire"]', m).disabled = true; $("#imp-resultat", m).innerHTML = "";
      try {
        const corps = texte ? { nom, texte } : { nom, nomFichier: fichier.name, fichier: await lireFichier(fichier) };
        lu = await api("/api/cv/?action=importer", { method: "POST", body: corps });
        montrer(lu);
      } catch (e) {
        toast(e.code === "REFUS" ? e.message : "Lecture impossible : " + e.message, true);
      }
      // « montrer » remplace le pied de la fenêtre : le bouton « Lire » peut déjà avoir disparu.
      enCours = false;
      const attente = $(".imp-attente", m); if (attente) attente.hidden = true;
      const bLire = $('[data-m="lire"]', m); if (bLire) bLire.disabled = false;
    };

    const montrer = (r) => {
      const c = r.cv;
      $("#imp-resultat", m).innerHTML = `
        <div class="imp-bilan">
          <h3>Ce que j'ai trouvé</h3>
          <ul>
            <li><b>${E(c.nom)}</b>${c.titre ? " - " + E(c.titre) : ""}</li>
            <li>${c.profil ? "Profil repris" : "Pas de profil trouvé"}</li>
            <li>${(c.competences || []).length} compétence${(c.competences || []).length > 1 ? "s" : ""}</li>
            <li>${(c.experiences || []).length} poste${(c.experiences || []).length > 1 ? "s" : ""}${(c.experiences || []).length ? " : " + E(c.experiences.map((x) => x.poste).filter(Boolean).slice(0, 4).join(", ")) : ""}</li>
            <li>${(c.sections || []).length} autre${(c.sections || []).length > 1 ? "s" : ""} section${(c.sections || []).length > 1 ? "s" : ""}${(c.sections || []).length ? " : " + E(c.sections.map((x) => x.titre).join(", ")) : ""}</li>
          </ul>
          ${r.manques.length ? `<p class="aide">Je n'ai pas reconnu ${E(r.manques.join(" ni "))}. Tu pourras l'écrire toi-même dans l'éditeur.</p>` : `<p class="aide">Tout est repris. Vérifie quand même les dates et les noms d'employeurs avant de l'utiliser.</p>`}
        </div>`;
      $("footer", m).innerHTML = `<button class="btn" data-m="annuler">Annuler</button><button class="btn plein" data-m="garder">Mettre dans l'éditeur</button>`;
      $('[data-m="annuler"]', m).onclick = fermerModale;
      $('[data-m="garder"]', m).onclick = async () => {
        const cible = $('[name="cible"]', m).value;
        const nom = $('[name="nom"]', m).value.trim() || r.cv.titre || "nouveau CV";
        fermerModale();
        if (cible) {
          etat.d[`cv-${cible}`] = r.cv;
          await sauver(`cv-${cible}`);
          etat.cvOnglet = cible; pCV();
          toast(`${infoCV(cible).court} remplacé. Relis-le, puis clique « ${cible === "carriere" ? "Publier sur le site" : "L'utiliser dans les courriels"} ».`);
        } else {
          const v = await ajouterVersion(nom, r.cv);
          toast(`${infoCV(v).court} créé à partir de ton fichier. Relis-le, puis clique « L'utiliser dans les courriels ».`);
        }
      };
    };
  });
}

async function pdfCV(publier) {
  const v = etat.cvOnglet; const cv = etat.d[`cv-${v}`];
  toast("Création du PDF...");
  try {
    await sauver(`cv-${v}`);
    const r = await genererPDF(cv);
    $("#pages-cv") && ($("#pages-cv").textContent = `Le PDF fait ${r.pages} page${r.pages > 1 ? "s" : ""}.`);
    if (!publier) { r.doc.download(infoCV(v).fichier); return; }
    await api(`/api/cv/?v=${v}`, { method: "POST", body: { pdf: r.base64 } });
    toast(v === "carriere" ? `CV publié sur le site (${r.pages} pages). Il est aussi joint à tes prochains courriels.` : `${infoCV(v).court} enregistré (${r.pages} page${r.pages > 1 ? "s" : ""}). Il sera joint à tes courriels quand tu le choisis.`);
  } catch (e) { toast("PDF impossible : " + e.message, true); }
}

// ======================================================================
// STATISTIQUES
// ======================================================================
let minuteurLive = null;
function pStats() {
  $("#page").innerHTML = entete("Visites du site", "Qui visite sylvainbrochu.ca, d'où et quelles pages. Les robots et tes propres visites ici ne sont pas comptés.",
    `<div class="periode">${[7, 30, 90].map((j) => `<button class="btn ${etat.statsJours === j ? "plein" : ""}" data-jours="${j}">${j} jours</button>`).join("")}</div>`) + `<div id="st"><p class="vide">Chargement...</p></div>`;
  dessinerStats();
  clearInterval(minuteurLive);
  minuteurLive = setInterval(() => { if (etat.page !== "stats") return clearInterval(minuteurLive); chargerStats(etat.statsJours, true).then(dessinerStats).catch(() => {}); }, 30000);
}
async function dessinerStats() {
  const el = $("#st"); if (!el) return;
  let s; try { s = await chargerStats(etat.statsJours); } catch (e) { el.innerHTML = `<p class="vide">${E(e.message)}</p>`; return; }
  if (etat.page !== "stats") return;
  const ev = { vue: "Page vue", cv: "CV téléchargé", contact: "Formulaire envoyé" };
  el.innerHTML = `<div class="kpis">
    <div class="kpi direct"><b><span class="point"></span>${s.enLigne.length}</b><span>En ligne maintenant</span></div>
    <div class="kpi"><b>${s.totaux.visiteurs}</b><span>Visiteurs</span></div>
    <div class="kpi"><b>${s.totaux.vues}</b><span>Pages vues</span></div>
    <div class="kpi"><b>${s.totaux.cv}</b><span>CV téléchargés</span></div>
    <div class="kpi"><b>${s.totaux.contact}</b><span>Messages par le formulaire</span></div></div>
  <div class="grille g2">
    <section class="carte" style="grid-column:1/-1"><h2>Par jour</h2>${graphique(s.serie)}</section>
    <section class="carte"><h2>En ligne maintenant</h2>${s.enLigne.length ? `<ul class="liste">${s.enLigne.map((x) => `<li><div class="t"><b>${E(x.p)}</b><small>${E(x.lieu)} | ${E(x.dev)}</small></div><span class="aide">${ilYa(x.t)}</span></li>`).join("")}</ul>` : `<p class="vide">Personne sur le site en ce moment.</p>`}</section>
    <section class="carte"><h2>D'où viennent les visiteurs</h2>${barres(s.sources)}</section>
    <section class="carte"><h2>Pages les plus vues</h2>${barres(s.pages)}</section>
    <section class="carte"><h2>Villes</h2>${barres(s.lieux)}</section>
    <section class="carte"><h2>Appareils</h2>${barres(s.appareils)}</section>
    <section class="carte"><h2>Visibilité sur Google</h2>
      <p class="aide">Pour savoir sur quelles recherches le site apparaît dans Google, la Search Console est l'outil officiel.</p>
      <div class="actions" style="margin-top:8px"><a class="btn" href="https://search.google.com/search-console?resource_id=sc-domain%3Asylvainbrochu.ca" target="_blank" rel="noopener">Search Console</a><a class="btn" href="https://www.google.com/search?q=site%3Asylvainbrochu.ca" target="_blank" rel="noopener">Pages indexées</a><a class="btn" href="https://www.google.com/search?q=%22Sylvain+Brochu%22+production" target="_blank" rel="noopener">Recherche « Sylvain Brochu »</a></div></section>
    <section class="carte" style="grid-column:1/-1"><h2>Dernières visites</h2>${s.recents.length ? `<div class="tableau-wrap" style="box-shadow:none"><table class="tab"><thead><tr><th>Quand</th><th>Quoi</th><th>Page</th><th>Source</th><th>Lieu</th><th>Appareil</th></tr></thead><tbody>${s.recents.slice(0, 40).map((x) => `<tr><td>${ilYa(x.t)}</td><td>${ev[x.e] || x.e}</td><td>${E(x.p)}</td><td>${E(x.src || "")}</td><td>${E(x.lieu)}</td><td>${E(x.dev)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="vide">Aucune visite enregistrée pour l'instant. Le compteur démarre avec la mise en ligne de l'admin.</p>`}</section>
  </div>`;
}

// ======================================================================
// MODÈLES
// ======================================================================
function pModeles() {
  const mods = etat.d.modeles || [];
  $("#page").innerHTML = entete("Modèles de courriels", "Tes textes prêts pour les candidatures, relances et remerciements. Ces mots se remplacent tout seuls : {entreprise}, {poste}, {contact}, {envoyeLe}, {signature}.",
    `<button class="btn laiton" data-act="ajout-modele">Nouveau modèle</button>`) + `<div class="pile" id="mods">${mods.map((m, i) => `<section class="carte"><div class="grille-form">
      <label class="champ"><span>Nom</span><input data-mod="${i}" data-mk="nom" value="${E(m.nom)}"></label>
      <label class="champ"><span>CV joint par défaut</span><select data-mod="${i}" data-mk="cv">${optionsCV(m.cv, "Aucun")}</select></label>
      <label class="champ large"><span>Objet</span><input data-mod="${i}" data-mk="objet" value="${E(m.objet)}"></label>
      <label class="champ large"><span>Message</span><textarea data-mod="${i}" data-mk="corps" rows="9">${E(m.corps)}</textarea></label></div>
      <div class="actions" style="justify-content:flex-end;margin-top:10px"><button class="btn petit danger" data-act="retirer-modele" data-i="${i}">Supprimer</button></div></section>`).join("")}</div>`;
  $("#mods").addEventListener("input", (e) => { const t = e.target; if (t.dataset.mod === undefined) return; etat.d.modeles[Number(t.dataset.mod)][t.dataset.mk] = t.value; sauver("modeles", 900); });
  $("#mods").addEventListener("change", (e) => { if (e.target.tagName === "SELECT") e.target.dispatchEvent(new Event("input", { bubbles: true })); });
}

// ======================================================================
// RÉGLAGES
// ======================================================================
function pReglages() {
  const r = etat.d.reglages;
  $("#page").innerHTML = entete("Réglages", "Qui a accès, rappels, délai de relance, signature et état des connexions.") + `
  <div class="grille g2">
    <section class="carte"><h2>Qui a accès à ton espace</h2><label class="champ"><span>Adresses Google autorisées (une par ligne)</span><textarea id="r-acces" rows="5">${E((r.acces || []).join("\n"))}</textarea></label>
      <p class="aide">Chaque adresse doit être un compte Google. Pour info@sylvainbrochu.ca, il faut créer un compte Google avec cette adresse (accounts.google.com, « Utiliser mon adresse e-mail actuelle »).</p></section>
    <section class="carte"><h2>Courriels</h2><div class="grille-form">
      <label class="champ"><span>Nom de l'expéditeur</span><input id="r-nom" value="${E(r.expediteurNom)}"></label>
      <label class="champ"><span>Relance après (jours)</span><input id="r-rel" type="number" min="2" max="30" value="${E(r.relanceJours)}"></label>
      <label class="champ large"><span>Copie cachée par défaut (Cci)</span><input id="r-cci" value="${E(r.cci)}"></label>
      <label class="champ large"><span>Signature</span><textarea id="r-sig" rows="4">${E(r.signature)}</textarea></label></div></section>
    <section class="carte"><h2>Rappels</h2>
      <p class="aide">Quand un employeur (ou un message du formulaire de ton site) attend ta réponse, tu reçois un rappel par courriel avec un lien pour répondre. Jamais la nuit (21 h à 8 h), au plus 2 rappels par courriel.</p>
      <div class="grille-form" style="margin-top:10px">
        <label class="champ"><span>Rappels</span><select id="r-rap"><option value="1" ${r.rappels !== false ? "selected" : ""}>Activés</option><option value="0" ${r.rappels === false ? "selected" : ""}>Désactivés</option></select></label>
        <label class="champ"><span>Rappel après (heures)</span><input id="r-raph" type="number" min="1" max="48" value="${E(r.rappelHeures || 3)}"></label>
        <label class="champ large"><span>Envoyer le rappel à (séparer par des virgules)</span><input id="r-rapa" value="${E(r.rappelA || "sylvain@cartel.ca")}"></label>
      </div>
      <p class="aide" style="margin-top:8px">${(etat.aRepondre || []).length ? `En ce moment : ${(etat.aRepondre || []).length} courriel${(etat.aRepondre || []).length > 1 ? "s" : ""} attend${(etat.aRepondre || []).length > 1 ? "ent" : ""} ta réponse.` : "En ce moment : aucun courriel n'attend ta réponse."}</p></section>
    <section class="carte"><h2>Connexions</h2><ul class="liste">
      <li><div class="t"><b>Stockage (Redis)</b><small>Candidatures, CV, statistiques</small></div><span class="ok-txt">Branché</span></li>
      <li><div class="t"><b>Boîte Gmail ${E(etat.mail?.boite || "")}</b><small>Lecture et envoi pour info@sylvainbrochu.ca</small></div>${etat.mail ? (etat.mail.pret ? `<span class="ok-txt">Branchée</span>` : etat.mail.envoi ? `<span class="ok-txt">Envoi branché</span>` : `<span class="ko-txt">À configurer</span>`) : `<span class="aide">Vérification...</span>`}</li></ul>
      ${etat.mail && !etat.mail.pret ? blocConfigCourriel() : ""}</section>
    <section class="carte"><header><h2>Journal</h2><button class="btn petit" data-act="exporter">Exporter les données</button></header><div id="journal"><p class="vide">Chargement...</p></div></section>
  </div>
  <div class="actions" style="margin-top:16px"><button class="btn plein" data-act="sauver-reglages">Enregistrer les réglages</button></div>`;
  api("/api/donnees/?cle=journal").then((j) => { const el = $("#journal"); if (el) el.innerHTML = (j.valeur || []).length ? `<ul class="historique">${j.valeur.slice(0, 40).map((x) => `<li><time>${dateCourte(x.date)}</time><span>${E(x.quoi)} <span class="aide">(${E(x.qui)})</span></span></li>`).join("")}</ul>` : `<p class="vide">Rien pour l'instant.</p>`; }).catch(() => {});
}

// ======================================================================
// MODALE
// ======================================================================
function ouvrirModale(titre, contenu, pied, brancher) {
  const m = $("#modale");
  m._avantFermeture = null;
  m.innerHTML = `<div class="fenetre" role="dialog" aria-modal="true" aria-label="${E(titre.replace(/<[^>]+>/g, ""))}"><header><h2>${titre}</h2><button class="fermer" type="button" aria-label="Fermer">&times;</button></header><div class="contenu">${contenu}</div><footer>${pied}</footer></div>`;
  m.hidden = false; document.body.style.overflow = "hidden";
  $(".fermer", m).onclick = demanderFermeture;
  // Un clic dans le fond ne ferme plus la fenêtre : on ne perd jamais ce qui est en train d'être écrit.
  m.onclick = (e) => { if (e.target === m) { const f = $(".fenetre", m); f && f.focus({ preventScroll: true }); } };
  brancher && brancher(m);
  // Le focus va sur la fenêtre (pas sur un champ : évite d'ouvrir le clavier sur téléphone et de surligner un champ).
  const f = $(".fenetre", m); f.tabIndex = -1; f.focus({ preventScroll: true });
}
// Fermeture demandée par l'utilisateur (croix ou Échap) : une fenêtre peut la refuser (courriel en cours).
function demanderFermeture() {
  const m = $("#modale");
  if (typeof m._avantFermeture === "function" && m._avantFermeture() === false) return;
  fermerModale();
}
function fermerModale() { const m = $("#modale"); m._avantFermeture = null; m.hidden = true; m.innerHTML = ""; document.body.style.overflow = ""; }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modale").hidden) demanderFermeture(); });

// ----------------------------------------------------------------------
// BROUILLON LOCAL DU COMPOSEUR (filet de sécurité, dans le navigateur)
// ----------------------------------------------------------------------
const CLE_BROUILLON = "sb:composeur";
function lireBrouillonLocal(ctx) {
  try { const o = JSON.parse(localStorage.getItem(CLE_BROUILLON) || "null");
    if (!o || o.ctx !== ctx || Date.now() - o.ts > 7 * 864e5) return null; return o.champs; } catch { return null; }
}
function ecrireBrouillonLocal(ctx, champs) {
  try { localStorage.setItem(CLE_BROUILLON, JSON.stringify({ ctx, champs, ts: Date.now() })); } catch {}
}
function oublierBrouillonLocal() { try { localStorage.removeItem(CLE_BROUILLON); } catch {} }

// ======================================================================
// ACTIONS (délégation)
// ======================================================================
document.addEventListener("change", (e) => {
  const s = e.target.closest("[data-statut]");
  if (s) { const c = etat.d.candidatures.find((x) => x.id === s.dataset.statut); if (c) { changerStatut(c, s.value); rendrePage(); } }
});
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act],[data-filtre],[data-dossier],[data-ouvrir],[data-profil],[data-cv],[data-cvact],[data-jours]");
  if (!t || !etat.d) return;
  if (t.dataset.filtre) { etat.filtre = t.dataset.filtre; return pCandidatures(); }
  if (t.dataset.dossier && etat.page === "courriels" && t.tagName === "BUTTON") { etat.boite.dossier = t.dataset.dossier; etat.boite.ouvert = null; etat.boite.q = ""; return pCourriels(); }
  if (t.dataset.dossier && t.tagName === "A") { etat.boite.dossier = t.dataset.dossier; etat.boite.ouvert = null; return; }
  if (t.dataset.ouvrir) {
    const [d, u] = t.dataset.ouvrir.split(":");
    if (etat.page !== "courriels") { etat.boite.dossier = d; etat.boite.ouvert = { dossier: d, uid: Number(u) }; return; }
    return ouvrirCourriel(d, u);
  }
  if (t.dataset.profil) { etat.profilOffres = t.dataset.profil; $$("[data-profil]").forEach((b) => b.setAttribute("aria-pressed", b === t)); return listerOffres(); }
  if (t.dataset.cv) { etat.cvOnglet = t.dataset.cv; return pCV(); }
  if (t.dataset.cvact) return actionCV(t.dataset.cvact, t);
  if (t.dataset.jours) { etat.statsJours = Number(t.dataset.jours); return pStats(); }
  const a = t.dataset.act; const cand = t.dataset.id ? etat.d.candidatures.find((x) => x.id === t.dataset.id) : null;
  switch (a) {
    case "nouveau-courriel": return ouvrirComposeur({ piece: "" });
    case "nouvelle": return ficheCandidature({ id: uid(), statut: "a_preparer", type: "offre", cv: "carriere", priorite: 2, historique: [] }, true);
    case "fiche": return cand && ficheCandidature(cand);
    case "preparer": return cand && preparerCandidature(cand);
    case "supprimer-cand": {
      if (!cand) return;
      if (t.dataset.ok !== "1") { t.dataset.ok = "1"; t.textContent = "Confirmer"; t.classList.add("plein-danger"); setTimeout(() => { if (t.isConnected) { delete t.dataset.ok; t.textContent = "Supprimer"; t.classList.remove("plein-danger"); } }, 4000); return; }
      etat.d.candidatures = etat.d.candidatures.filter((x) => x.id !== cand.id); sauver("candidatures"); toast(`Candidature ${cand.entreprise} supprimée.`); return rendrePage();
    }
    case "envoyee": {
      if (!cand) return;
      if (t.dataset.ok !== "1") { t.dataset.ok = "1"; t.textContent = "Confirmer"; return; }
      marquerEnvoyee(cand); return rendrePage();
    }
    case "relancer": return cand && preparerRelance(cand);
    case "sync-tout": {
      t.disabled = true;
      t.innerHTML = `<span class="tourne"></span> Synchronisation...`;
      await synchroniserBoite(true);
      t.disabled = false;
      t.innerHTML = `<span class="ico-sync">↻</span> Actualiser et synchroniser`;
      return;
    }
    case "synchro": return synchroniserBoite(true);
    case "marquer-reponse": if (cand) { cand.reponseLe = jour(); cand.reponseTraitee = false; noter(cand, "Réponse reçue"); sauver("candidatures"); toast("Réponse notée."); } return;
    case "rafraichir-boite": etat.boite.listes = {}; return pCourriels();
    case "recreer-brouillons": {
      t.disabled = true; t.textContent = "Création...";
      try {
        const r = await api("/api/courriels/?action=recreerBrouillons", { method: "POST", body: {} });
        toast(r.crees.length ? `${r.crees.length} brouillon${r.crees.length > 1 ? "s" : ""} créé${r.crees.length > 1 ? "s" : ""}.` : "Tous les brouillons existent déjà.");
        etat.boite.listes = {}; return pCourriels();
      } catch (err) { t.disabled = false; t.textContent = "Recréer les brouillons manquants"; return toast(err.code === "COURRIEL_ABSENT" ? "Connexion Gmail pas encore configurée (voir Réglages)." : err.message, true); }
    }
    case "repondre": return repondre();
    case "envoyer-brouillon": {
      if (t.dataset.ok !== "1") { t.dataset.ok = "1"; t.textContent = "Confirmer l'envoi"; return; }
      t.disabled = true; t.textContent = "Envoi...";
      try {
        const r = await api("/api/courriels/?action=envoyerBrouillon", { method: "POST", body: { uid: Number(t.dataset.uid) } });
        (r.a || []).forEach((ad) => { const c = candParCourriel(ad); if (c) { if (!c.envoyeLe) c.envoyeLe = jour(); if (["a_preparer", "brouillon"].includes(c.statut)) c.statut = "envoye"; noter(c, "Brouillon envoyé depuis l'admin"); } });
        sauver("candidatures"); toast("Courriel envoyé."); etat.boite.listes = {}; etat.boite.ouvert = null; return pCourriels();
      } catch (err) { t.disabled = false; t.textContent = "Envoyer ce brouillon"; delete t.dataset.ok; return toast(err.message, true); }
    }
    case "supprimer-brouillon": {
      if (t.dataset.ok !== "1") { t.dataset.ok = "1"; t.textContent = "Confirmer la suppression"; return; }
      try { await api("/api/courriels/?action=supprimerBrouillon", { method: "POST", body: { uid: Number(t.dataset.uid) } }); toast("Brouillon supprimé."); etat.boite.listes = {}; etat.boite.ouvert = null; return pCourriels(); } catch (err) { return toast(err.message, true); }
    }
    case "creer-depuis-courriel": {
      const m = $("#lecteur")._message; const ex = m.de[0] || {};
      return ficheCandidature({ id: uid(), entreprise: domaine(ex.courriel).split(".")[0] || ex.nom, contact: ex.nom || "", courriel: ex.courriel, statut: "envoye", type: "offre", cv: "carriere", priorite: 2, objet: m.sujet, historique: [] }, true);
    }
    case "rafraichir-offres": { if (!etat.offres) return listerOffres(); const avant = etat.offres.maj; await mettreAJourOffres(true); if (etat.offres && etat.offres.maj === avant) toast(`Les offres sont déjà à jour (${ilYa(Date.parse(avant))}).`); return; }
    case "lire-reponse": {
      if (!cand) return;
      cand.reponseTraitee = true; sauver("candidatures");
      etat.boite.dossier = "recus"; etat.boite.q = cand.courriel || nomCourt(cand); etat.boite.ouvert = null; delete etat.boite.listes.recus;
      if (etat.page === "courriels") return pCourriels(); location.hash = "#courriels"; return;
    }
    case "voir-brouillon": return cand && voirBrouillon(cand);
    case "ouvrir-courriel": {
      etat.boite.dossier = "recus"; etat.boite.q = ""; etat.boite.ouvert = { dossier: "recus", uid: Number(t.dataset.uid) };
      if (etat.page === "courriels") return pCourriels(); location.hash = "#courriels"; return;
    }
    case "lire-offre": {
      const o = offreParId(t.dataset.oid); const box = document.getElementById("det-" + t.dataset.oid); if (!o || !box) return;
      if (!box.hidden) { box.hidden = true; t.textContent = "Lire l'offre"; return; }
      box.hidden = false; t.textContent = "Fermer l'offre"; box.innerHTML = `<p class="aide"><span class="tourne"></span> Lecture de l'offre...</p>`;
      try {
        const d = await api(`/api/offres/?detail=${encodeURIComponent(o.url)}&titre=${encodeURIComponent(o.titre || "")}`);
        const infos = [d.salaire && `Salaire : ${d.salaire}`, d.contrat && `Contrat : ${d.contrat}`, d.echeance && `Date limite : ${dateCourte(d.echeance)}`].filter(Boolean);
        box.innerHTML = `<div class="guide ${d.courriel ? "g-courriel" : "g-site"}"><span class="mode">${d.courriel ? "On postule par courriel" : "On postule sur le site de l'employeur"}</span>${d.courriel ? `<p>À ${E(d.courriel)}</p>` : ""}${infos.length ? `<p>${infos.map(E).join(" | ")}</p>` : ""}</div>
          <div class="corps-offre">${E(d.description || "Le texte n'a pas pu être lu : ouvre l'offre avec son titre.")}</div>`;
      } catch (err) { box.innerHTML = `<p class="vide">${E(err.message)}</p>`; }
      return;
    }
    case "masquer-offre": (etat.d["offres-masquees"] = etat.d["offres-masquees"] || []).push(t.dataset.oid); sauver("offres-masquees"); toast("C'est noté : cette offre ne s'affichera plus."); majCompteurs(); return listerOffres();
    case "retirer-offre": etat.d["offres-sauvees"] = (etat.d["offres-sauvees"] || []).filter((x) => x.id !== t.dataset.oid); sauver("offres-sauvees"); return listerOffres();
    case "offre-vers-cand": {
      const o = offreParId(t.dataset.oid); if (!o) return;
      const c = { id: uid(), entreprise: o.entreprise || "", poste: o.titre, ville: o.lieu || "", type: o.profil === "temporaire" ? "temporaire" : "offre", cv: o.profil === "temporaire" ? "barman" : "carriere", lien: o.url, statut: "a_preparer", priorite: 2, salaire: o.salaire || "", historique: [] };
      noter(c, `Ajoutée depuis les offres (${o.source || "ajout manuel"})`); etat.d.candidatures.unshift(c); sauver("candidatures");
      if (etat.page === "tableau") offresAccueil(); else listerOffres();
      return ficheCandidature(c);
    }
    case "ajouter-offre": return ouvrirModale("Ajouter une offre", `<p class="aide">Une offre trouvée ailleurs (Indeed, LinkedIn, un ami...). Colle son lien ici.</p><div class="grille-form">
        <label class="champ large"><span>Lien de l'offre</span><input name="url" type="url" required></label><label class="champ"><span>Titre du poste</span><input name="titre"></label>
        <label class="champ"><span>Entreprise</span><input name="entreprise"></label><label class="champ"><span>Lieu</span><input name="lieu" value="Montréal"></label>
        <label class="champ"><span>Type</span><select name="profil"><option value="carriere">Carrière</option><option value="temporaire">Bar et service</option></select></label></div>`,
      `<span></span><button class="btn plein" data-m="ok">Ajouter</button>`, (m) => {
        $('[data-m="ok"]', m).onclick = () => { const o = { id: uid(), source: "Ajout manuel", date: new Date().toISOString() }; $$("[name]", m).forEach((x) => { o[x.name] = x.value.trim(); }); if (!o.url) return toast("Colle le lien de l'offre.", true); (etat.d["offres-sauvees"] = etat.d["offres-sauvees"] || []).unshift(o); sauver("offres-sauvees"); fermerModale(); etat.profilOffres = "sauvees"; pOffres(); };
      });
    case "cv-pdf": return pdfCV(false);
    case "cv-publier": return pdfCV(true);
    case "cv-importer": return importerCV();
    case "cv-nouveau": return nouveauCV();
    case "cv-renommer": return renommerCV();
    case "cv-supprimer": return supprimerCV();
    case "ajout-modele": etat.d.modeles.unshift({ id: uid(), nom: "Nouveau modèle", objet: "", corps: "Bonjour{contact},\n\n\n\n{signature}", cv: "" }); sauver("modeles"); return pModeles();
    case "retirer-modele": {
      if (t.dataset.ok !== "1") { t.dataset.ok = "1"; t.textContent = "Confirmer"; return; }
      etat.d.modeles.splice(Number(t.dataset.i), 1); sauver("modeles"); return pModeles();
    }
    case "sauver-reglages": {
      const r = etat.d.reglages;
      r.acces = $("#r-acces").value.split(/\n|,/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      r.expediteurNom = $("#r-nom").value.trim() || "Sylvain Brochu"; r.relanceJours = Number($("#r-rel").value) || 7;
      r.cci = $("#r-cci").value.trim(); r.signature = $("#r-sig").value;
      r.rappels = $("#r-rap").value === "1"; r.rappelHeures = Math.min(48, Math.max(1, Number($("#r-raph").value) || 3));
      r.rappelA = $("#r-rapa").value.split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /@/.test(x)).join(", ") || "sylvain@cartel.ca";
      await sauver("reglages"); toast("Réglages enregistrés."); return;
    }
    case "exporter": {
      const b = new Blob([JSON.stringify(etat.d, null, 2)], { type: "application/json" });
      const a2 = document.createElement("a"); a2.href = URL.createObjectURL(b); a2.download = `admin-sylvain-${jour()}.json`; a2.click(); return;
    }
  }
});

demarrer();
