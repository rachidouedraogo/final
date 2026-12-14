/**
 * Digital Intelligency Academy — plateforme premium de formation.
 * Authentification obligatoire, rôles apprenant/administrateur et stockage MongoDB.
 */
require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { promisify } = require("util");
const multer = require("multer");
const { MongoClient, GridFSBucket, ObjectId } = require("mongodb");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === "production";
const DB_NAME = process.env.MONGODB_DB || "burkina_digital_learning";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
const COOKIE_NAME = "dia_session";
const CONTRACT_VERSION = "2026-12-14";
const scrypt = promisify(crypto.scrypt);
const ATTEMPTS = new Map();
const LIMIT_WINDOW_MS = 15 * 60 * 1000;
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

if (!process.env.MONGODB_URI) {
  console.error("Configuration manquante : ajoutez MONGODB_URI dans .env ou dans Render.");
  process.exit(1);
}
if (SESSION_SECRET.length < 32) {
  console.error("Configuration invalide : SESSION_SECRET doit contenir au moins 32 caractères.");
  process.exit(1);
}
if (String(process.env.ADMIN_PASSWORD || "").length < 12) {
  console.error("Configuration invalide : ADMIN_PASSWORD doit contenir au moins 12 caractères.");
  process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URI, {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 12000,
});
let db;
let mediaBucket;

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; frame-src https:; media-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (PROD) {
    res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    if (!req.secure) return res.redirect(308, "https://" + req.headers.host + req.originalUrl);
  }
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "50kb" }));

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const clean = (value, max = 500) => String(value ?? "").trim().slice(0, max);
const emailOk = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const usernameOk = (username) => /^[a-zA-Z0-9._-]{3,24}$/.test(username);
const publicUser = (u) => ({
  id: String(u._id),
  fullName: u.fullName || u.nom || "",
  username: u.username || "",
  email: u.email || String(u._id),
  phone: u.phone || "",
  role: u.role || "learner",
  createdAt: u.createdAt || null,
  bio: u.bio || "",
  contractAcceptedVersion: u.termsAccepted?.version || null,
  referralCode: u.referralCode || "",
});
const parseCookie = (header, key) => {
  const found = String(header || "").split(";").map((x) => x.trim()).find((x) => x.startsWith(key + "="));
  return found ? decodeURIComponent(found.slice(key.length + 1)) : "";
};
const signPayload = (payload) => {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return encoded + "." + signature;
};
const verifyToken = (token) => {
  try {
    const [encoded, signature] = String(token).split(".");
    if (!encoded || !signature) return null;
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload.sub || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
};
function setSessionCookie(res, user) {
  const now = Math.floor(Date.now() / 1000);
  const token = signPayload({ sub: String(user._id), iat: now, exp: now + SESSION_TTL_SECONDS });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
}
function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: PROD, sameSite: "lax", path: "/" });
}
function rateLimit(req, res, next) {
  const key = String(req.ip || "unknown") + ":auth";
  const current = ATTEMPTS.get(key) || { count: 0, resetAt: Date.now() + LIMIT_WINDOW_MS };
  if (Date.now() > current.resetAt) { current.count = 0; current.resetAt = Date.now() + LIMIT_WINDOW_MS; }
  current.count += 1;
  ATTEMPTS.set(key, current);
  if (current.count > 30) return res.status(429).json({ erreur: "Trop de tentatives. Réessayez dans quelques minutes." });
  next();
}
setInterval(() => {
  for (const [key, item] of ATTEMPTS) if (Date.now() > item.resetAt) ATTEMPTS.delete(key);
}, 5 * 60 * 1000).unref();

const auth = asyncRoute(async (req, res, next) => {
  const token = parseCookie(req.headers.cookie, COOKIE_NAME);
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ erreur: "Vous devez vous connecter pour accéder à cette plateforme." });
  const user = await db.collection("utilisateurs").findOne({ _id: payload.sub, active: { $ne: false } });
  if (!user) {
    clearSessionCookie(res);
    return res.status(401).json({ erreur: "Session expirée ou compte indisponible. Connectez-vous à nouveau." });
  }
  req.user = user;
  const apiPath = String(req.originalUrl || "").split("?")[0].replace(/^\/api/, "");
  const isContractRoute = apiPath === "/session" || apiPath === "/contract/accept" || apiPath.startsWith("/auth/");
  if (user.role !== "admin" && user.termsAccepted?.version !== CONTRACT_VERSION && !isContractRoute) {
    return res.status(428).json({ erreur: "Veuillez accepter la version actuelle du contrat avant de poursuivre.", contratVersion: CONTRACT_VERSION });
  }
  next();
});
const adminOnly = [auth, (req, res, next) => {
  if (req.user.role !== "admin") return res.status(403).json({ erreur: "Accès réservé à l'administrateur." });
  next();
}];

const hashPassword = async (password, salt = crypto.randomBytes(16).toString("hex")) => {
  const hash = await scrypt(String(password), salt, 64);
  return { salt, hash: Buffer.from(hash).toString("hex") };
};
const passwordMatches = async (password, user) => {
  try {
    // Compatibilité avec les comptes historiques du premier projet.
    if (user.passwordSalt && user.passwordHash) {
      const hash = Buffer.from(await scrypt(String(password), user.passwordSalt, 64));
      const expected = Buffer.from(user.passwordHash, "hex");
      return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
    }
    if (user.sel && user.mdp) {
      const legacy = crypto.scryptSync(String(password), user.sel, 32);
      const expected = Buffer.from(user.mdp, "hex");
      return expected.length === legacy.length && crypto.timingSafeEqual(expected, legacy);
    }
    return false;
  } catch { return false; }
};

function courseForClient(course, hasAccess = true) {
  if (!course) return null;
  const { _id, quizQuestions, ...rest } = course;
  const result = { ...rest, modules: Array.isArray(rest.modules) ? rest.modules : [], quizAvailable: Array.isArray(quizQuestions) && quizQuestions.length > 0, hasAccess: Boolean(hasAccess) };
  if (!hasAccess) { result.videoUrl = ""; result.apercu = ""; result.resourceUrl = ""; }
  return result;
}
function settingsDefaults() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, "data", "seed-parametres.json"), "utf8")); }
  catch { return { nomSite: "Digital Intelligency Academy", accroche: "Apprenez aujourd'hui, réussissez demain.", whatsappNumero: "", bonusAffiliationFCFA: 1000, moyensPaiement: [] }; }
}
async function getSettings() {
  const doc = await db.collection("parametres").findOne({ _id: "global" });
  if (!doc) return settingsDefaults();
  const { _id, ...settings } = doc;
  return settings;
}
async function getCourse(id) {
  return db.collection("formations").findOne({ id: clean(id, 80) });
}
async function hasCourseAccess(userId, formationId) {
  const now = new Date();
  const id = clean(formationId, 80);
  const enrollment = await db.collection("inscriptions").findOne({
    userId: String(userId), formationId: id,
    $and: [
      { $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }] },
      { $or: [{ enrolledAt: { $exists: false } }, { enrolledAt: null }, { enrolledAt: { $lte: now } }] },
    ],
  });
  if (enrollment) return true;
  // Vérification directe des abonnements actifs : gère aussi plusieurs forfaits qui partagent une même formation.
  return Boolean(await db.collection("abonnements").findOne({
    userId: String(userId), status: "actif", expiresAt: { $gt: now }, formationIds: id,
    $or: [{ startsAt: { $exists: false } }, { startsAt: null }, { startsAt: { $lte: now } }],
  }));
}
function publicPlan(plan, courses = []) {
  return {
    id: plan.id, nom: plan.nom, description: plan.description || "",
    prixMensuel: Number(plan.prixMensuel) || 0, prixAnnuel: Number(plan.prixAnnuel) || 0,
    formationIds: plan.formationIds || [], formations: courses,
    actif: plan.actif !== false,
  };
}
function addCycle(date, cycle) {
  const d = new Date(date);
  const originalDay = d.getDate();
  d.setDate(1);
  if (cycle === "annuel") d.setFullYear(d.getFullYear() + 1);
  else d.setMonth(d.getMonth() + 1);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(originalDay, lastDay));
  return d;
}
async function findPromo(code, scope) {
  if (!code) return null;
  const promo = await db.collection("codesPromo").findOne({ code, actif: true });
  if (!promo) return null;
  if (promo.scope && promo.scope !== "tous" && promo.scope !== scope) return null;
  if (promo.expiresAt && new Date(promo.expiresAt) <= new Date()) return null;
  if (Number(promo.maxUses) > 0 && Number(promo.usageCount || 0) >= Number(promo.maxUses)) return null;
  return promo;
}
function calculateDiscount(promo, subtotal) {
  if (!promo) return 0;
  return Math.min(Math.max(0, subtotal - 1), promo.type === "montant"
    ? Math.max(0, Number(promo.valeur) || 0)
    : Math.round(subtotal * Math.max(0, Number(promo.valeur) || 0) / 100));
}
async function recordReferralBonus(subscription) {
  const referred = await db.collection("utilisateurs").findOne({ _id: subscription.userId });
  if (!referred?.referredByCode) return;
  const already = await db.collection("bonusAffiliation").findOne({ referredUserId: String(referred._id), status: { $ne: "annule" } });
  if (already) return;
  const referrer = await db.collection("utilisateurs").findOne({ referralCode: referred.referredByCode, role: { $ne: "admin" } });
  if (!referrer || String(referrer._id) === String(referred._id)) return;
  const settings = await getSettings();
  const amount = Math.max(0, Math.round(Number(settings.bonusAffiliationFCFA ?? 1000)));
  if (!amount) return;
  try {
    await db.collection("bonusAffiliation").insertOne({
      id: "BON-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
      referrerUserId: String(referrer._id), referredUserId: String(referred._id),
      subscriptionId: subscription.id, amount, status: "a_verser", createdAt: new Date(),
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}
async function activateSubscription(subscription, adminEmail) {
  const now = new Date();
  const previous = await db.collection("abonnements").find({ userId: subscription.userId, status: "actif", expiresAt: { $gt: now }, planId: subscription.planId }).sort({ expiresAt: -1 }).limit(1).toArray();
  const startsAt = previous.length && previous[0].expiresAt > now ? new Date(previous[0].expiresAt) : now;
  const expiresAt = addCycle(startsAt, subscription.cycle);
  await db.collection("abonnements").updateOne({ id: subscription.id }, { $set: {
    status: "actif", startsAt, expiresAt, validatedAt: now, validatedBy: adminEmail,
  } });
  for (const formationId of subscription.formationIds || []) {
    const existingAccess = await db.collection("inscriptions").findOne({ userId: subscription.userId, formationId });
    const permanentAccess = existingAccess && (existingAccess.expiresAt === null || existingAccess.expiresAt === undefined) && existingAccess.source !== "abonnement";
    if (!permanentAccess) {
      await db.collection("inscriptions").updateOne(
        { userId: subscription.userId, formationId },
        { $set: { userId: subscription.userId, formationId, enrolledAt: startsAt, expiresAt, source: "abonnement", subscriptionId: subscription.id } },
        { upsert: true },
      );
    }
  }
  if (!subscription.promoCounted && subscription.codePromo) {
    await db.collection("codesPromo").updateOne({ code: subscription.codePromo }, { $inc: { usageCount: 1 } });
    await db.collection("abonnements").updateOne({ id: subscription.id }, { $set: { promoCounted: true } });
  }
  await recordReferralBonus(subscription);
}
async function issueCertificate(user, course) {
  const certificates = db.collection("certificats");
  const existing = await certificates.findOne({ userId: String(user._id), formationId: course.id });
  if (existing) return existing;
  const code = "DIA-" + new Date().getFullYear() + "-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const cert = {
    code,
    userId: String(user._id),
    learnerName: user.fullName || user.nom || "Apprenant",
    formationId: course.id,
    formationTitle: course.titre,
    issuedAt: new Date(),
    status: "valide",
    issuer: "Digital Intelligency Academy",
  };
  try {
    await certificates.insertOne(cert);
    return cert;
  } catch (error) {
    // Une double soumission simultanée ne doit pas empêcher la récupération du certificat.
    if (error?.code === 11000) {
      const existingAfterRace = await certificates.findOne({ userId: String(user._id), formationId: course.id });
      if (existingAfterRace) return existingAfterRace;
    }
    throw error;
  }
}
async function checkAndIssueCertificate(user, course) {
  const progression = await db.collection("progressions").findOne({ userId: String(user._id), formationId: course.id });
  const totalModules = (course.modules || []).length;
  const doneModules = progression?.completedModules || [];
  const allDone = totalModules > 0 && doneModules.length >= totalModules;
  if (course.certificationEnabled === false) return null;
  const quizExists = Array.isArray(course.quizQuestions) && course.quizQuestions.length > 0;
  const quizRequired = course.certificateRequireQuiz === true || (course.certificateRequireQuiz !== false && quizExists);
  const threshold = Math.min(100, Math.max(1, Number(course.certificateThreshold) || 70));
  if (allDone && (!quizRequired || (progression?.quizPassed === true && Number(progression?.quizScore || 0) >= threshold))) {
    return issueCertificate(user, course);
  }
  return null;
}

// Chargement des collections et migration non destructive depuis l'ancienne base JSON/Mongo.
async function initializeDatabase() {
  await client.connect();
  db = client.db(DB_NAME);
  mediaBucket = new GridFSBucket(db, { bucketName: "medias" });

  const legacy = await db.collection("contenu").findOne({ _id: "base" });
  const formationsCollection = db.collection("formations");
  if (await formationsCollection.countDocuments() === 0) {
    let seed = [];
    if (Array.isArray(legacy?.formations)) seed = legacy.formations;
    else seed = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "seed-formations.json"), "utf8"));
    if (seed.length) {
      await formationsCollection.insertMany(seed.map((f) => ({
        ...f,
        quizQuestions: Array.isArray(f.quizQuestions) ? f.quizQuestions : [],
        published: f.published !== false,
        createdAt: f.createdAt || new Date(),
        updatedAt: new Date(),
      })));
    }
  }

  const settingsCollection = db.collection("parametres");
  if (!(await settingsCollection.findOne({ _id: "global" }))) {
    await settingsCollection.insertOne({ _id: "global", ...(legacy?.parametres || settingsDefaults()) });
  }
  if (legacy?.codesPromo?.length && !(await db.collection("codesPromo").countDocuments())) {
    await db.collection("codesPromo").insertMany(legacy.codesPromo.map((x) => ({ ...x })));
  }
  if (legacy?.commandes?.length && !(await db.collection("commandes").countDocuments())) {
    await db.collection("commandes").insertMany(legacy.commandes.map((x) => ({ ...x })));
  }

  // Les anciens comptes restent utilisables : leur mot de passe scrypt historique est reconnu.
  const users = db.collection("utilisateurs");
  for await (const old of users.find({})) {
    const update = {};
    if (!old.email) update.email = String(old._id).toLowerCase();
    if (!old.fullName && old.nom) update.fullName = old.nom;
    if (!old.username || !old.usernameLower) {
      const base = String(old.username || old.email || old._id).split("@")[0].toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 16) || "membre";
      let username = base;
      let suffix = 2;
      while (await users.findOne({ usernameLower: username, _id: { $ne: old._id } })) username = base.slice(0, 18) + suffix++;
      update.username = username;
      update.usernameLower = username.toLowerCase();
    }
    if (!old.role) update.role = "learner";
    if (!old.createdAt) update.createdAt = new Date();
    if (!old.referralCode) update.referralCode = "DIA" + crypto.randomBytes(4).toString("hex").toUpperCase();
    if (Object.keys(update).length) await users.updateOne({ _id: old._id }, { $set: update });
    // Reprise des anciens accès accordés manuellement depuis l'ancien espace gérant.
    if (old.acces && typeof old.acces === "object") {
      for (const [formationId, accessUntil] of Object.entries(old.acces)) {
        const active = accessUntil === true || (Number.isFinite(Number(accessUntil)) && Number(accessUntil) > Date.now());
        if (active) {
          await db.collection("inscriptions").updateOne(
            { userId: String(old._id), formationId },
            { $setOnInsert: { userId: String(old._id), formationId, enrolledAt: new Date(), source: "migration-legacy", expiresAt: accessUntil === true ? null : new Date(Number(accessUntil)) } },
            { upsert: true },
          );
        }
      }
    }
  }

  await users.createIndex({ usernameLower: 1 }, { unique: true, sparse: true });
  await users.createIndex({ email: 1 }, { unique: true, sparse: true });
  await users.createIndex({ referralCode: 1 }, { unique: true, sparse: true });
  await db.collection("abonnements").createIndex({ id: 1 }, { unique: true });
  await db.collection("abonnements").createIndex({ userId: 1, status: 1, expiresAt: 1 });
  await db.collection("bonusAffiliation").createIndex({ id: 1 }, { unique: true });
  await db.collection("bonusAffiliation").createIndex({ referredUserId: 1 }, { unique: true });
  await formationsCollection.createIndex({ id: 1 }, { unique: true });
  await db.collection("commandes").createIndex({ id: 1 }, { unique: true, sparse: true });
  await db.collection("codesPromo").createIndex({ code: 1 }, { unique: true, sparse: true });
  await db.collection("inscriptions").createIndex({ userId: 1, formationId: 1 }, { unique: true });
  await db.collection("progressions").createIndex({ userId: 1, formationId: 1 }, { unique: true });
  await db.collection("certificats").createIndex({ userId: 1, formationId: 1 }, { unique: true });
  await db.collection("bannieres").createIndex({ id: 1 }, { unique: true });
  await db.collection("bannieres").createIndex({ active: 1, position: 1, createdAt: -1 });
  await db.collection("certificats").createIndex({ code: 1 }, { unique: true });

  // Création du premier administrateur à partir des variables d'environnement.
  const adminEmail = clean(process.env.ADMIN_EMAIL || "admin@digitalintelligency.com", 160).toLowerCase();
  const adminUsername = clean(process.env.ADMIN_USERNAME || "admin", 24);
  const existingAdmin = await users.findOne({ _id: adminEmail });
  const usernameOwner = await users.findOne({ usernameLower: adminUsername.toLowerCase(), _id: { $ne: adminEmail } });
  if (!existingAdmin && usernameOwner) {
    throw new Error("ADMIN_USERNAME est déjà utilisé par un autre compte. Choisissez un identifiant administrateur différent.");
  }
  const adminHash = await hashPassword(process.env.ADMIN_PASSWORD);
  if (!existingAdmin) {
    await users.insertOne({
      _id: adminEmail,
      email: adminEmail,
      username: adminUsername,
      usernameLower: adminUsername.toLowerCase(),
      fullName: "Administrateur principal",
      phone: "",
      role: "admin",
      active: true,
      referralCode: "DIA" + crypto.randomBytes(4).toString("hex").toUpperCase(),
      passwordSalt: adminHash.salt,
      passwordHash: adminHash.hash,
      createdAt: new Date(),
      termsAccepted: null,
    });
  } else {
    await users.updateOne({ _id: existingAdmin._id }, { $set: {
      email: adminEmail,
      username: adminUsername,
      usernameLower: adminUsername.toLowerCase(),
      role: "admin",
      active: true,
      referralCode: existingAdmin.referralCode || ("DIA" + crypto.randomBytes(4).toString("hex").toUpperCase()),
      passwordSalt: adminHash.salt,
      passwordHash: adminHash.hash,
      updatedAt: new Date(),
    } });
  }
}

const api = express.Router();

async function usersByReferralCode(code) {
  if (!code) return null;
  return db.collection("utilisateurs").findOne({ referralCode: code, role: { $ne: "admin" }, active: { $ne: false } });
}
// Authentification : création de compte, connexion par nom d'utilisateur et déconnexion.
api.get("/session", auth, (req, res) => res.json({ utilisateur: publicUser(req.user), contratVersion: CONTRACT_VERSION }));
api.post("/auth/register", rateLimit, asyncRoute(async (req, res) => {
  const fullName = clean(req.body?.fullName, 100);
  const username = clean(req.body?.username, 24);
  const email = clean(req.body?.email, 160).toLowerCase();
  const phone = clean(req.body?.phone, 40);
  const password = String(req.body?.password || "");
  const accepted = req.body?.acceptContract === true;
  const referralCode = clean(req.body?.referralCode, 24).toUpperCase();
  const referrer = referralCode ? await usersByReferralCode(referralCode) : null;
  if (fullName.length < 2 || !usernameOk(username) || !emailOk(email) || password.length < 10 || !accepted) {
    return res.status(400).json({ erreur: "Renseignez votre nom, un nom d'utilisateur valide, un e-mail valide, un mot de passe de 10 caractères minimum et acceptez le contrat." });
  }
  const users = db.collection("utilisateurs");
  const exists = await users.findOne({ $or: [{ _id: email }, { usernameLower: username.toLowerCase() }] });
  if (exists) return res.status(409).json({ erreur: "Cet e-mail ou ce nom d'utilisateur est déjà utilisé." });
  const hashed = await hashPassword(password);
  const user = {
    _id: email,
    email,
    username,
    usernameLower: username.toLowerCase(),
    fullName,
    phone,
    role: "learner",
    active: true,
    referralCode: "DIA" + crypto.randomBytes(4).toString("hex").toUpperCase(),
    referredByCode: referrer ? referralCode : null,
    passwordSalt: hashed.salt,
    passwordHash: hashed.hash,
    createdAt: new Date(),
    updatedAt: new Date(),
    termsAccepted: {
      version: CONTRACT_VERSION,
      acceptedAt: new Date(),
      ip: clean(req.ip, 64),
      userAgent: clean(req.headers["user-agent"], 300),
    },
  };
  await users.insertOne(user);
  setSessionCookie(res, user);
  res.status(201).json({ utilisateur: publicUser(user) });
}));
api.post("/auth/login", rateLimit, asyncRoute(async (req, res) => {
  const username = clean(req.body?.username, 160).toLowerCase();
  const password = String(req.body?.password || "");
  if (!username || !password) return res.status(400).json({ erreur: "Le nom d'utilisateur et le mot de passe sont obligatoires." });
  const user = await db.collection("utilisateurs").findOne({ usernameLower: username, active: { $ne: false } });
  if (!user || !(await passwordMatches(password, user))) return res.status(401).json({ erreur: "Nom d'utilisateur ou mot de passe incorrect." });
  // Convertit à la première connexion un ancien compte vers le schéma actuel.
  if (!user.passwordHash) {
    const hashed = await hashPassword(password);
    await db.collection("utilisateurs").updateOne({ _id: user._id }, { $set: { passwordSalt: hashed.salt, passwordHash: hashed.hash }, $unset: { sel: "", mdp: "" } });
  }
  setSessionCookie(res, user);
  res.json({ utilisateur: publicUser(user) });
}));
api.post("/auth/logout", (req, res) => { clearSessionCookie(res); res.json({ succes: true }); });
api.post("/contract/accept", auth, asyncRoute(async (req, res) => {
  if (req.body?.accept !== true) return res.status(400).json({ erreur: "L'acceptation du contrat est obligatoire." });
  const termsAccepted = { version: CONTRACT_VERSION, acceptedAt: new Date(), ip: clean(req.ip, 64), userAgent: clean(req.headers["user-agent"], 300) };
  await db.collection("utilisateurs").updateOne({ _id: req.user._id }, { $set: { termsAccepted, updatedAt: new Date() } });
  const user = await db.collection("utilisateurs").findOne({ _id: req.user._id });
  res.json({ utilisateur: publicUser(user) });
}));

// Paramètres visibles uniquement après authentification.
api.get("/parametres", auth, asyncRoute(async (_req, res) => res.json(await getSettings())));

// Abonnements : les forfaits et leurs formations sont administrés depuis /admin.
api.get("/abonnements/plans", auth, asyncRoute(async (_req, res) => {
  const plans = await db.collection("plansAbonnement").find({ actif: { $ne: false } }).sort({ prixMensuel: 1 }).toArray();
  const result = [];
  for (const plan of plans) {
    const courses = await db.collection("formations").find({ id: { $in: plan.formationIds || [] }, published: { $ne: false } }, { projection: { id: 1, titre: 1, categorie: 1 } }).toArray();
    result.push(publicPlan(plan, courses));
  }
  res.json(result);
}));
api.get("/abonnements/mienne", auth, asyncRoute(async (req, res) => {
  const userId = String(req.user._id);
  const list = await db.collection("abonnements").find({ userId }).sort({ createdAt: -1 }).limit(30).toArray();
  const now = new Date();
  const active = list.filter((x) => x.status === "actif" && new Date(x.expiresAt) > now && (!x.startsAt || new Date(x.startsAt) <= now)).sort((a,b) => new Date(b.expiresAt)-new Date(a.expiresAt));
  res.json({ active, historique: list.filter((x) => !active.includes(x)).map(({ _id, ...x }) => x) });
}));
api.post("/abonnements", auth, asyncRoute(async (req, res) => {
  const plan = await db.collection("plansAbonnement").findOne({ id: clean(req.body?.planId, 80), actif: { $ne: false } });
  if (!plan) return res.status(404).json({ erreur: "Forfait introuvable ou indisponible." });
  const cycle = req.body?.cycle === "annuel" ? "annuel" : req.body?.cycle === "mensuel" ? "mensuel" : "";
  if (!cycle) return res.status(400).json({ erreur: "Choisissez une facturation mensuelle ou annuelle." });
  const subtotal = Math.max(0, Math.round(Number(cycle === "annuel" ? plan.prixAnnuel : plan.prixMensuel) || 0));
  if (subtotal <= 0) return res.status(400).json({ erreur: "Le prix de ce forfait doit être configuré par l'administration." });
  const paymentMethod = clean(req.body?.moyenPaiement, 50);
  const settings = await getSettings();
  const payment = (settings.moyensPaiement || []).find((x) => x.id === paymentMethod && x.actif);
  if (!payment) return res.status(400).json({ erreur: "Sélectionnez un moyen de paiement actif." });
  const code = clean(req.body?.codePromo, 30).toUpperCase().replace(/\s/g, "");
  const promo = code ? await findPromo(code, "abonnement") : null;
  if (code && !promo) return res.status(400).json({ erreur: "Code promotionnel invalide, expiré, épuisé ou non applicable aux abonnements." });
  const discount = calculateDiscount(promo, subtotal);
  const formationIds = (plan.formationIds || []).filter(Boolean);
  if (!formationIds.length) return res.status(400).json({ erreur: "Ce forfait ne contient aucune formation. Contactez l'administration." });
  const sub = {
    id: "SUB-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
    numero: "DIA-SUB-" + Date.now().toString().slice(-7), userId: String(req.user._id),
    client: { nom: req.user.fullName, email: req.user.email, telephone: req.user.phone || "" },
    planId: plan.id, planName: plan.nom, cycle, formationIds,
    subtotal, reduction: discount, total: subtotal - discount, codePromo: promo?.code || null,
    moyenPaiement: paymentMethod, paiement: { nom: payment.nom, numero: payment.numero || "" }, status: "en_attente", createdAt: new Date(),
  };
  await db.collection("abonnements").insertOne(sub);
  res.status(201).json({ abonnement: { ...sub }, paiement: payment, whatsappNumero: settings.whatsappNumero || "" });
}));
api.get("/affiliation", auth, asyncRoute(async (req, res) => {
  const userId = String(req.user._id);
  const [referrals, bonuses] = await Promise.all([
    db.collection("utilisateurs").countDocuments({ referredByCode: req.user.referralCode }),
    db.collection("bonusAffiliation").find({ referrerUserId: userId }).sort({ createdAt: -1 }).toArray(),
  ]);
  const users = await db.collection("utilisateurs").find({ referredByCode: req.user.referralCode }, { projection: { fullName: 1, username: 1, createdAt: 1 } }).toArray();
  const total = bonuses.reduce((sum, b) => sum + (Number(b.amount) || 0), 0);
  const unpaid = bonuses.filter((b) => b.status === "a_verser").reduce((sum, b) => sum + (Number(b.amount) || 0), 0);
  res.json({ code: req.user.referralCode, referrals, total, unpaid, bonuses: bonuses.map(({ _id, ...b }) => b), parrains: users.map((u) => ({ nom: u.fullName || u.username, date: u.createdAt })) });
}));

// Formations et catalogue.
// Bannières de l'accueil : visibles uniquement dans l'espace connecté.
api.get("/bannieres", auth, asyncRoute(async (_req, res) => {
  const now = new Date();
  const docs = await db.collection("bannieres").find({ active: true, $and: [
    { $or: [{ startsAt: null }, { startsAt: { $exists: false } }, { startsAt: { $lte: now } }] },
    { $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gte: now } }] },
  ] }).sort({ position: 1, createdAt: -1 }).limit(12).toArray();
  res.json(docs.map(({ _id, ...banner }) => banner));
}));

api.get("/formations", auth, asyncRoute(async (req, res) => {
  const docs = await db.collection("formations").find({ published: { $ne: false } }).sort({ createdAt: -1 }).toArray();
  const rows = [];
  for (const course of docs) rows.push(courseForClient(course, await hasCourseAccess(req.user._id, course.id)));
  res.json(rows);
}));
api.get("/formations/:id", auth, asyncRoute(async (req, res) => {
  const course = await getCourse(req.params.id);
  if (!course || course.published === false) return res.status(404).json({ erreur: "Formation introuvable." });
  res.json(courseForClient(course, await hasCourseAccess(req.user._id, course.id)));
}));

// Inscription immédiate aux formations gratuites.
api.post("/inscriptions/:formationId", auth, asyncRoute(async (req, res) => {
  const course = await getCourse(req.params.formationId);
  if (!course || course.published === false) return res.status(404).json({ erreur: "Formation introuvable." });
  if (course.subscriptionOnly) return res.status(403).json({ erreur: "Cette formation est réservée aux abonnements. Choisissez un forfait qui la comprend." });
  if (Number(course.prix) > 0) return res.status(402).json({ erreur: "Cette formation est payante. Créez une commande pour confirmer votre paiement." });
  await db.collection("inscriptions").updateOne(
    { userId: String(req.user._id), formationId: course.id },
    { $set: { userId: String(req.user._id), formationId: course.id, enrolledAt: new Date(), expiresAt: null, source: "free" } },
    { upsert: true },
  );
  res.status(201).json({ succes: true, message: "Votre inscription est confirmée. La formation est disponible dans votre espace." });
}));

api.get("/mes-formations", auth, asyncRoute(async (req, res) => {
  const now = new Date();
  const userId = String(req.user._id);
  const [inscriptions, activeSubs] = await Promise.all([
    db.collection("inscriptions").find({ userId, $and: [
      { $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }] },
      { $or: [{ enrolledAt: { $exists: false } }, { enrolledAt: null }, { enrolledAt: { $lte: now } }] },
    ] }).sort({ enrolledAt: -1 }).toArray(),
    db.collection("abonnements").find({ userId, status: "actif", expiresAt: { $gt: now }, $or: [{ startsAt: { $exists: false } }, { startsAt: null }, { startsAt: { $lte: now } }] }).toArray(),
  ]);
  const accessByCourse = new Map(inscriptions.map((x) => [x.formationId, x]));
  for (const sub of activeSubs) for (const formationId of sub.formationIds || []) {
    if (!accessByCourse.has(formationId)) accessByCourse.set(formationId, { formationId, enrolledAt: sub.startsAt || sub.validatedAt, expiresAt: sub.expiresAt, source: "abonnement" });
  }
  const rows = [];
  for (const enrollment of accessByCourse.values()) {
    const course = await getCourse(enrollment.formationId);
    if (!course) continue;
    const progression = await db.collection("progressions").findOne({ userId, formationId: course.id });
    const total = (course.modules || []).length;
    const done = progression?.completedModules || [];
    rows.push({
      ...courseForClient(course),
      enrolledAt: enrollment.enrolledAt,
      expiresAt: enrollment.expiresAt || null,
      completedModules: done,
      quizPassed: progression?.quizPassed === true,
      progress: total ? Math.round((done.length / total) * 100) : 0,
    });
  }
  res.json(rows);
}));

api.put("/progression/:formationId", auth, asyncRoute(async (req, res) => {
  const course = await getCourse(req.params.formationId);
  if (!course) return res.status(404).json({ erreur: "Formation introuvable." });
  const userId = String(req.user._id);
  if (!(await hasCourseAccess(userId, course.id))) return res.status(403).json({ erreur: "Votre accès à cette formation n'est pas actif. Vérifiez votre abonnement ou votre inscription." });
  const moduleIndex = Number(req.body?.moduleIndex);
  if (!Number.isInteger(moduleIndex) || moduleIndex < 0 || moduleIndex >= (course.modules || []).length) {
    return res.status(400).json({ erreur: "Module invalide." });
  }
  await db.collection("progressions").updateOne(
    { userId, formationId: course.id },
    { $addToSet: { completedModules: moduleIndex }, $set: { updatedAt: new Date() }, $setOnInsert: { quizPassed: false } },
    { upsert: true },
  );
  const certificate = await checkAndIssueCertificate(req.user, course);
  const progression = await db.collection("progressions").findOne({ userId, formationId: course.id });
  res.json({ succes: true, completedModules: progression.completedModules || [], certificate: certificate ? { code: certificate.code } : null });
}));

// Évaluation finale : les bonnes réponses ne sont jamais envoyées au navigateur.
api.get("/formations/:id/quiz", auth, asyncRoute(async (req, res) => {
  const course = await getCourse(req.params.id);
  if (!course) return res.status(404).json({ erreur: "Formation introuvable." });
  if (!(await hasCourseAccess(req.user._id, course.id))) return res.status(403).json({ erreur: "Votre accès à cette formation n'est pas actif." });
  const questions = (course.quizQuestions || []).map((q) => ({ question: q.question, options: q.options }));
  res.json({ formationId: course.id, titre: course.titre, questions, threshold: Math.min(100, Math.max(1, Number(course.certificateThreshold) || 70)) });
}));
api.post("/formations/:id/quiz/submit", auth, asyncRoute(async (req, res) => {
  const course = await getCourse(req.params.id);
  if (!course) return res.status(404).json({ erreur: "Formation introuvable." });
  const userId = String(req.user._id);
  if (!(await hasCourseAccess(userId, course.id))) return res.status(403).json({ erreur: "Votre accès à cette formation n'est pas actif." });
  const questions = course.quizQuestions || [];
  if (!questions.length) return res.status(400).json({ erreur: "Aucune évaluation n'a encore été publiée pour cette formation." });
  const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
  const valid = questions.reduce((sum, q, i) => sum + (Number(answers[i]) === Number(q.correctIndex) ? 1 : 0), 0);
  const score = Math.round((valid / questions.length) * 100);
  const threshold = Math.min(100, Math.max(1, Number(course.certificateThreshold) || 70));
  const passed = score >= threshold;
  await db.collection("evaluations").insertOne({ userId, formationId: course.id, score, passed, submittedAt: new Date() });
  await db.collection("progressions").updateOne(
    { userId, formationId: course.id },
    { $set: { quizPassed: passed, quizScore: score, updatedAt: new Date() }, $setOnInsert: { completedModules: [] } },
    { upsert: true },
  );
  const certificate = passed ? await checkAndIssueCertificate(req.user, course) : null;
  res.json({ score, passed, seuil: threshold, certificate: certificate ? { code: certificate.code } : null, message: passed ? "Évaluation réussie." : `Le seuil de réussite est de ${threshold} %. Vous pouvez réviser et recommencer.` });
}));

api.get("/certificats", auth, asyncRoute(async (req, res) => {
  const list = await db.collection("certificats").find({ userId: String(req.user._id) }).sort({ issuedAt: -1 }).toArray();
  res.json(list.map(({ _id, ...x }) => x));
}));
api.get("/verification/:code", asyncRoute(async (req, res) => {
  const cert = await db.collection("certificats").findOne({ code: clean(req.params.code, 60), status: "valide" });
  if (!cert) return res.status(404).json({ valide: false, message: "Certificat introuvable ou non valide." });
  res.json({ valide: true, code: cert.code, apprenant: cert.learnerName, formation: cert.formationTitle, date: cert.issuedAt, organisme: cert.issuer });
}));

// Commandes payantes : tarifs et réductions recalculés côté serveur.
api.get("/commandes/miennes", auth, asyncRoute(async (req, res) => {
  const orders = await db.collection("commandes").find({ userId: String(req.user._id) }).sort({ date: -1 }).toArray();
  res.json(orders.map(({ _id, ...x }) => x));
}));
api.post("/commandes", auth, asyncRoute(async (req, res) => {
  const course = await getCourse(req.body?.formationId);
  if (!course || course.published === false) return res.status(404).json({ erreur: "Formation introuvable." });
  if (course.subscriptionOnly) return res.status(403).json({ erreur: "Cette formation est accessible uniquement avec un abonnement qui la comprend." });
  const already = await hasCourseAccess(req.user._id, course.id);
  if (already) return res.status(409).json({ erreur: "Vous êtes déjà inscrit à cette formation." });
  const subtotal = Math.max(0, Number(course.prix) || 0);
  if (subtotal <= 0) return res.status(400).json({ erreur: "Cette formation est gratuite : inscrivez-vous directement." });
  const code = clean(req.body?.codePromo, 30).toUpperCase();
  const promo = code ? await findPromo(code, "formation") : null;
  const discount = calculateDiscount(promo, subtotal);
  const paymentMethod = clean(req.body?.moyenPaiement, 50);
  const settings = await getSettings();
  const payment = (settings.moyensPaiement || []).find((x) => x.id === paymentMethod && x.actif);
  if (!payment) return res.status(400).json({ erreur: "Sélectionnez un moyen de paiement actif." });
  if (code && !promo) return res.status(400).json({ erreur: "Code promotionnel invalide, expiré, épuisé ou non applicable à cet achat." });
  const order = {
    id: "CMD-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
    numero: "DIA-" + Date.now().toString().slice(-7),
    date: new Date(),
    statut: "en_attente",
    userId: String(req.user._id),
    client: { nom: req.user.fullName || req.user.nom, email: req.user.email, telephone: req.user.phone || "" },
    lignes: [{ id: course.id, nom: course.titre, type: course.type, prixUnitaire: subtotal, quantite: 1 }],
    sousTotal: subtotal,
    reduction: discount,
    codePromo: promo?.code || null,
    moyenPaiement: paymentMethod,
    total: subtotal - discount,
    promoCounted: false,
  };
  await db.collection("commandes").insertOne(order);
  res.status(201).json({ commande: { ...order, _id: undefined }, paiement: payment, whatsappNumero: settings.whatsappNumero || "" });
}));

api.post("/formateur/demande", auth, asyncRoute(async (req, res) => {
  const expertise = clean(req.body?.expertise, 500);
  const portfolio = clean(req.body?.portfolio, 500);
  if (expertise.length < 8) return res.status(400).json({ erreur: "Décrivez votre domaine d'expertise (8 caractères minimum)." });
  await db.collection("demandesFormateurs").updateOne(
    { userId: String(req.user._id) },
    { $set: { userId: String(req.user._id), fullName: req.user.fullName, email: req.user.email, expertise, portfolio, status: "en_attente", updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true },
  );
  res.status(201).json({ succes: true, message: "Votre candidature a été envoyée à l'équipe." });
}));

api.get("/dashboard", auth, asyncRoute(async (req, res) => {
  const userId = String(req.user._id);
  const now = new Date();
  const [certificates, progressions, recentOrders, activeSubs] = await Promise.all([
    db.collection("certificats").countDocuments({ userId }),
    db.collection("progressions").find({ userId }).toArray(),
    db.collection("commandes").find({ userId }).sort({ date: -1 }).limit(3).toArray(),
    db.collection("abonnements").find({ userId, status: "actif", expiresAt: { $gt: now } }).toArray(),
  ]);
  const validEnrollments = await db.collection("inscriptions").find({ userId, $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }] }).toArray();
  const courseMap = new Map(validEnrollments.map((x) => [x.formationId, x]));
  for (const sub of activeSubs) for (const formationId of sub.formationIds || []) if (!courseMap.has(formationId)) courseMap.set(formationId, { formationId });
  const courses = [...courseMap.values()];
  const enrollments = courses.length;
  let totalModules = 0, completedModules = 0;
  for (const enrollment of courses) {
    const course = await getCourse(enrollment.formationId);
    totalModules += course?.modules?.length || 0;
    completedModules += progressions.find((p) => p.formationId === enrollment.formationId)?.completedModules?.length || 0;
  }
  res.json({
    formationsSuivies: enrollments,
    certificatsObtenus: certificates,
    progressionMoyenne: totalModules ? Math.round(completedModules / totalModules * 100) : 0,
    modulesTermines: completedModules,
    commandesRecentes: recentOrders.map(({ _id, ...x }) => x),
  });
}));

api.put("/profil", auth, asyncRoute(async (req, res) => {
  const fullName = clean(req.body?.fullName, 100);
  const phone = clean(req.body?.phone, 40);
  const bio = clean(req.body?.bio, 500);
  if (fullName.length < 2) return res.status(400).json({ erreur: "Le nom complet est obligatoire." });
  await db.collection("utilisateurs").updateOne({ _id: req.user._id }, { $set: { fullName, phone, bio, updatedAt: new Date() } });
  const updated = await db.collection("utilisateurs").findOne({ _id: req.user._id });
  res.json({ utilisateur: publicUser(updated) });
}));

// Administration : toutes les routes sont réservées au rôle admin.
api.get("/admin/dashboard", ...adminOnly, asyncRoute(async (_req, res) => {
  const [learners, courses, orders, pending, certificates, paidOrders, subscriptions, pendingSubscriptions, paidSubscriptions] = await Promise.all([
    db.collection("utilisateurs").countDocuments({ role: { $ne: "admin" } }),
    db.collection("formations").countDocuments(),
    db.collection("commandes").countDocuments(),
    db.collection("commandes").countDocuments({ statut: "en_attente" }),
    db.collection("certificats").countDocuments(),
    db.collection("commandes").find({ statut: { $in: ["confirmee", "livree"] } }).toArray(),
    db.collection("abonnements").countDocuments({ status: "actif", expiresAt: { $gt: new Date() }, $or: [{ startsAt: { $exists: false } }, { startsAt: null }, { startsAt: { $lte: new Date() } }] }),
    db.collection("abonnements").countDocuments({ status: "en_attente" }),
    db.collection("abonnements").find({ status: "actif" }).toArray(),
  ]);
  const revenue = [...paidOrders, ...paidSubscriptions].reduce((sum, order) => sum + (Number(order.total) || 0), 0);
  res.json({ learners, courses, orders, pending, certificates, revenue, subscriptions, pendingSubscriptions, recentOrders: (await db.collection("commandes").find().sort({ date: -1 }).limit(6).toArray()).map(({ _id, ...x }) => x) });
}));
api.get("/admin/formations", ...adminOnly, asyncRoute(async (_req, res) => {
  const docs = await db.collection("formations").find().sort({ createdAt: -1 }).toArray();
  res.json(docs.map((x) => ({ ...x, _id: undefined })));
}));
api.post("/admin/formations", ...adminOnly, asyncRoute(async (req, res) => {
  const data = normalizeCourseInput(req.body);
  if (!data.titre) return res.status(400).json({ erreur: "Le titre de la formation est obligatoire." });
  const course = { id: "f-" + crypto.randomUUID(), ...data, createdAt: new Date(), updatedAt: new Date() };
  await db.collection("formations").insertOne(course);
  res.status(201).json(course);
}));
api.put("/admin/formations/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const data = normalizeCourseInput(req.body);
  const existing = await getCourse(req.params.id);
  if (!existing) return res.status(404).json({ erreur: "Formation introuvable." });
  await db.collection("formations").updateOne({ id: existing.id }, { $set: { ...data, updatedAt: new Date() } });
  if (data.published === false) await db.collection("bannieres").updateMany({ targetType: "formation", targetCourseId: existing.id }, { $set: { active: false, updatedAt: new Date() } });
  res.json({ ...existing, ...data, updatedAt: new Date() });
}));
api.delete("/admin/formations/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const result = await db.collection("formations").deleteOne({ id: clean(req.params.id, 80) });
  if (!result.deletedCount) return res.status(404).json({ erreur: "Formation introuvable." });
  await db.collection("bannieres").updateMany({ targetType: "formation", targetCourseId: clean(req.params.id, 80) }, { $set: { active: false, updatedAt: new Date() } });
  res.json({ succes: true });
}));
// Gestion des bannières de l'accueil (images stockées dans MongoDB GridFS).
api.get("/admin/bannieres", ...adminOnly, asyncRoute(async (_req, res) => {
  const docs = await db.collection("bannieres").find().sort({ position: 1, createdAt: -1 }).toArray();
  res.json(docs.map(({ _id, ...banner }) => banner));
}));
function normalizeBannerInput(body = {}, existing = {}) {
  const imageUrl = clean(body.imageUrl ?? existing.imageUrl, 500);
  const targetType = ["formation", "external", "none"].includes(body.targetType) ? body.targetType : "none";
  const externalUrl = clean(body.externalUrl ?? existing.externalUrl, 500);
  const targetCourseId = clean(body.targetCourseId ?? existing.targetCourseId, 80);
  return {
    titre: clean(body.titre ?? existing.titre, 120),
    sousTitre: clean(body.sousTitre ?? existing.sousTitre, 240),
    bouton: clean(body.bouton ?? existing.bouton, 50) || "Découvrir",
    imageUrl,
    targetType,
    targetCourseId: targetType === "formation" ? targetCourseId : "",
    externalUrl: targetType === "external" ? externalUrl : "",
    position: Math.max(0, Math.min(999, Math.round(Number(body.position ?? existing.position) || 0))),
    active: body.active === undefined ? existing.active !== false : body.active === true,
    updatedAt: new Date(),
  };
}
async function validateBannerInput(data) {
  if (!data.titre) throw Object.assign(new Error("Le titre de la bannière est obligatoire."), { status: 400 });
  if (!data.imageUrl) throw Object.assign(new Error("Choisissez une image depuis la galerie de votre appareil."), { status: 400 });
  if (data.imageUrl.startsWith("/media/")) {
    const mediaId = data.imageUrl.slice("/media/".length).split("?")[0];
    if (!ObjectId.isValid(mediaId)) throw Object.assign(new Error("Image de bannière invalide."), { status: 400 });
    const file = await db.collection("medias.files").findOne({ _id: new ObjectId(mediaId) });
    const type = file?.contentType || file?.metadata?.contentType || "";
    if (!file || !type.startsWith("image/")) throw Object.assign(new Error("Le fichier sélectionné n'est pas une image disponible."), { status: 400 });
  } else {
    try { if (new URL(data.imageUrl).protocol !== "https:") throw new Error(); }
    catch { throw Object.assign(new Error("L'image doit provenir du dépôt de la plateforme ou d'une adresse HTTPS."), { status: 400 }); }
  }
  if (data.targetType === "formation") {
    const course = await getCourse(data.targetCourseId);
    if (!course || course.published === false) throw Object.assign(new Error("Sélectionnez une formation publiée pour le lien de la bannière."), { status: 400 });
  }
  if (data.targetType === "external") {
    try { if (new URL(data.externalUrl).protocol !== "https:") throw new Error(); }
    catch { throw Object.assign(new Error("Le lien externe doit commencer par https://."), { status: 400 }); }
  }
}
api.post("/admin/bannieres", ...adminOnly, asyncRoute(async (req, res) => {
  const data = normalizeBannerInput(req.body);
  await validateBannerInput(data);
  const banner = { id: "banner-" + crypto.randomUUID(), ...data, createdAt: new Date(), createdBy: req.user.email };
  await db.collection("bannieres").insertOne(banner);
  res.status(201).json(banner);
}));
api.put("/admin/bannieres/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const existing = await db.collection("bannieres").findOne({ id: req.params.id });
  if (!existing) return res.status(404).json({ erreur: "Bannière introuvable." });
  const data = normalizeBannerInput(req.body, existing);
  await validateBannerInput(data);
  await db.collection("bannieres").updateOne({ id: existing.id }, { $set: data });
  res.json({ ...existing, ...data });
}));
api.patch("/admin/bannieres/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const result = await db.collection("bannieres").updateOne({ id: req.params.id }, { $set: { active: req.body?.active === true, updatedAt: new Date() } });
  if (!result.matchedCount) return res.status(404).json({ erreur: "Bannière introuvable." });
  res.json({ succes: true });
}));
api.delete("/admin/bannieres/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const result = await db.collection("bannieres").deleteOne({ id: req.params.id });
  if (!result.deletedCount) return res.status(404).json({ erreur: "Bannière introuvable." });
  res.json({ succes: true });
}));

api.get("/admin/utilisateurs", ...adminOnly, asyncRoute(async (_req, res) => {
  const list = await db.collection("utilisateurs").find({}, { projection: { passwordSalt: 0, passwordHash: 0, sel: 0, mdp: 0 } }).sort({ createdAt: -1 }).limit(500).toArray();
  res.json(list.map(publicUser));
}));
api.get("/admin/commandes", ...adminOnly, asyncRoute(async (_req, res) => {
  const list = await db.collection("commandes").find().sort({ date: -1 }).limit(500).toArray();
  res.json(list.map(({ _id, ...x }) => x));
}));
api.put("/admin/commandes/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const status = clean(req.body?.statut, 30);
  if (!["en_attente", "confirmee", "livree", "annulee"].includes(status)) return res.status(400).json({ erreur: "Statut de commande invalide." });
  const order = await db.collection("commandes").findOne({ id: req.params.id });
  if (!order) return res.status(404).json({ erreur: "Commande introuvable." });
  if (["confirmee", "livree"].includes(status) && order.codePromo && !order.promoCounted) {
    const promo = await findPromo(order.codePromo, "formation");
    if (!promo) return res.status(409).json({ erreur: "Le code promotionnel utilisé n'est plus valide ou a atteint sa limite." });
    await db.collection("codesPromo").updateOne({ code: order.codePromo }, { $inc: { usageCount: 1 } });
    await db.collection("commandes").updateOne({ id: order.id }, { $set: { promoCounted: true } });
  }
  await db.collection("commandes").updateOne({ id: order.id }, { $set: { statut: status, updatedAt: new Date(), validatedBy: req.user.email } });
  if (["confirmee", "livree"].includes(status)) {
    for (const line of order.lignes || []) {
      await db.collection("inscriptions").updateOne(
        { userId: order.userId, formationId: line.id },
        { $set: { userId: order.userId, formationId: line.id, enrolledAt: new Date(), expiresAt: null, source: "commande", commandeId: order.id } },
        { upsert: true },
      );
    }
  }
  res.json({ succes: true });
}));
// Administration des plans, abonnements et récompenses d'affiliation.
api.get("/admin/plans", ...adminOnly, asyncRoute(async (_req, res) => {
  const [plans, courses] = await Promise.all([
    db.collection("plansAbonnement").find().sort({ createdAt: -1 }).toArray(),
    db.collection("formations").find({}, { projection: { id: 1, titre: 1, published: 1 } }).toArray(),
  ]);
  res.json({ plans: plans.map(({ _id, ...p }) => p), courses: courses.map(({ _id, ...c }) => c) });
}));
api.post("/admin/plans", ...adminOnly, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const nom = clean(body.nom, 100);
  const prixMensuel = Math.max(0, Math.round(Number(body.prixMensuel) || 0));
  const prixAnnuel = Math.max(0, Math.round(Number(body.prixAnnuel) || 0));
  const formationIds = Array.isArray(body.formationIds) ? [...new Set(body.formationIds.map((x) => clean(x, 80)).filter(Boolean))].slice(0, 100) : [];
  if (nom.length < 2 || !prixMensuel || !prixAnnuel || !formationIds.length) return res.status(400).json({ erreur: "Renseignez le nom, les tarifs mensuel et annuel et au moins une formation." });
  const count = await db.collection("formations").countDocuments({ id: { $in: formationIds } });
  if (count !== formationIds.length) return res.status(400).json({ erreur: "Une ou plusieurs formations sélectionnées sont introuvables." });
  const plan = { id: "PLAN-" + crypto.randomBytes(5).toString("hex").toUpperCase(), nom, description: clean(body.description, 500), prixMensuel, prixAnnuel, formationIds, actif: body.actif !== false, createdAt: new Date(), updatedAt: new Date() };
  await db.collection("plansAbonnement").insertOne(plan);
  res.status(201).json(plan);
}));
api.put("/admin/plans/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const plan = await db.collection("plansAbonnement").findOne({ id: req.params.id });
  if (!plan) return res.status(404).json({ erreur: "Forfait introuvable." });
  const formationIds = Array.isArray(body.formationIds) ? [...new Set(body.formationIds.map((x) => clean(x, 80)).filter(Boolean))].slice(0, 100) : [];
  if (!clean(body.nom, 100) || Number(body.prixMensuel) <= 0 || Number(body.prixAnnuel) <= 0 || !formationIds.length) return res.status(400).json({ erreur: "Le nom, deux tarifs positifs et au moins une formation sont obligatoires." });
  const count = await db.collection("formations").countDocuments({ id: { $in: formationIds } });
  if (count !== formationIds.length) return res.status(400).json({ erreur: "Une formation sélectionnée est introuvable." });
  const data = { nom: clean(body.nom, 100), description: clean(body.description, 500), prixMensuel: Math.round(Number(body.prixMensuel)), prixAnnuel: Math.round(Number(body.prixAnnuel)), formationIds, actif: body.actif !== false, updatedAt: new Date() };
  await db.collection("plansAbonnement").updateOne({ id: plan.id }, { $set: data });
  res.json({ ...plan, ...data });
}));
api.delete("/admin/plans/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const inUse = await db.collection("abonnements").countDocuments({ planId: req.params.id, status: "actif", expiresAt: { $gt: new Date() } });
  if (inUse) return res.status(409).json({ erreur: "Ce forfait possède des abonnements actifs. Désactivez-le plutôt que de le supprimer." });
  await db.collection("plansAbonnement").deleteOne({ id: req.params.id });
  res.json({ succes: true });
}));
api.get("/admin/abonnements", ...adminOnly, asyncRoute(async (_req, res) => {
  const subs = await db.collection("abonnements").find().sort({ createdAt: -1 }).limit(1000).toArray();
  res.json(subs.map(({ _id, ...x }) => x));
}));
api.put("/admin/abonnements/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const sub = await db.collection("abonnements").findOne({ id: req.params.id });
  if (!sub) return res.status(404).json({ erreur: "Demande d'abonnement introuvable." });
  const action = clean(req.body?.action, 20);
  if (action === "activer") {
    if (sub.status !== "actif") {
      if (sub.codePromo && !sub.promoCounted) {
        const promo = await findPromo(sub.codePromo, "abonnement");
        if (!promo) return res.status(409).json({ erreur: "Le code promotionnel n'est plus valide ou a atteint sa limite." });
      }
      await activateSubscription(sub, req.user.email);
    }
  } else if (action === "refuser") {
    await db.collection("abonnements").updateOne({ id: sub.id }, { $set: { status: "refuse", reviewedAt: new Date(), reviewedBy: req.user.email } });
  } else if (action === "revoquer") {
    await db.collection("abonnements").updateOne({ id: sub.id }, { $set: { status: "revoque", expiresAt: new Date(), reviewedAt: new Date(), reviewedBy: req.user.email } });
    for (const formationId of sub.formationIds || []) {
      await db.collection("inscriptions").updateOne({ userId: sub.userId, formationId, subscriptionId: sub.id }, { $set: { expiresAt: new Date() } });
    }
  } else return res.status(400).json({ erreur: "Action invalide." });
  res.json({ succes: true });
}));
api.get("/admin/affiliations", ...adminOnly, asyncRoute(async (_req, res) => {
  const bonuses = await db.collection("bonusAffiliation").find().sort({ createdAt: -1 }).toArray();
  const rows = [];
  for (const b of bonuses) {
    const [referrer, referred] = await Promise.all([
      db.collection("utilisateurs").findOne({ _id: b.referrerUserId }),
      db.collection("utilisateurs").findOne({ _id: b.referredUserId }),
    ]);
    rows.push({ ...b, _id: undefined, referrerName: referrer?.fullName || referrer?.username || b.referrerUserId, referredName: referred?.fullName || referred?.username || b.referredUserId });
  }
  res.json(rows);
}));
api.put("/admin/affiliations/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const status = req.body?.status === "verse" ? "verse" : "a_verser";
  const result = await db.collection("bonusAffiliation").updateOne({ id: req.params.id }, { $set: { status, paidAt: status === "verse" ? new Date() : null, paidBy: req.user.email } });
  if (!result.matchedCount) return res.status(404).json({ erreur: "Bonus introuvable." });
  res.json({ succes: true });
}));

api.get("/admin/certificats", ...adminOnly, asyncRoute(async (_req, res) => {
  const certs = await db.collection("certificats").find().sort({ issuedAt: -1 }).limit(500).toArray();
  res.json(certs.map(({ _id, ...x }) => x));
}));
api.patch("/admin/certificats/:code", ...adminOnly, asyncRoute(async (req, res) => {
  const status = req.body?.status === "revoque" ? "revoque" : "valide";
  const result = await db.collection("certificats").updateOne({ code: clean(req.params.code, 60) }, { $set: { status, reviewedAt: new Date(), reviewedBy: req.user.email } });
  if (!result.matchedCount) return res.status(404).json({ erreur: "Certificat introuvable." });
  res.json({ succes: true });
}));
api.post("/admin/certificats/attribuer", ...adminOnly, asyncRoute(async (req, res) => {
  const user = await db.collection("utilisateurs").findOne({ $or: [{ usernameLower: clean(req.body?.username, 24).toLowerCase() }, { email: clean(req.body?.email, 160).toLowerCase() }] });
  const course = await getCourse(req.body?.formationId);
  if (!user || user.role === "admin" || !course) return res.status(404).json({ erreur: "Apprenant ou formation introuvable." });
  const existing = await db.collection("certificats").findOne({ userId: String(user._id), formationId: course.id });
  if (existing) return res.status(409).json({ erreur: "Un certificat existe déjà pour cet apprenant et cette formation." });
  const cert = await issueCertificate(user, course);
  await db.collection("certificats").updateOne({ code: cert.code }, { $set: { manual: true, issuer: "Digital Intelligency Academy · Attribution administrative", issuedBy: req.user.email } });
  res.status(201).json({ succes: true, code: cert.code });
}));
api.get("/admin/parametres", ...adminOnly, asyncRoute(async (_req, res) => res.json(await getSettings())));
api.put("/admin/parametres", ...adminOnly, asyncRoute(async (req, res) => {
  const current = await getSettings();
  const body = req.body || {};
  const settings = {
    nomSite: clean(body.nomSite || current.nomSite, 100),
    accroche: clean(body.accroche || current.accroche, 250),
    whatsappNumero: clean(body.whatsappNumero ?? current.whatsappNumero, 30),
    bonusAffiliationFCFA: Math.max(0, Math.round(Number(body.bonusAffiliationFCFA ?? current.bonusAffiliationFCFA ?? 1000))),
    moyensPaiement: Array.isArray(body.moyensPaiement) ? body.moyensPaiement.slice(0, 12).map((m) => ({
      id: clean(m.id, 40), nom: clean(m.nom, 60), numero: clean(m.numero, 50), actif: m.actif === true,
    })) : current.moyensPaiement || [],
  };
  await db.collection("parametres").replaceOne({ _id: "global" }, { _id: "global", ...settings }, { upsert: true });
  res.json(settings);
}));
api.get("/admin/promotions", ...adminOnly, asyncRoute(async (_req, res) => {
  res.json((await db.collection("codesPromo").find().sort({ code: 1 }).toArray()).map(({ _id, ...x }) => x));
}));
api.post("/admin/promotions", ...adminOnly, asyncRoute(async (req, res) => {
  const code = clean(req.body?.code, 30).toUpperCase().replace(/\s/g, "");
  const type = req.body?.type === "montant" ? "montant" : "pourcentage";
  const valeur = Number(req.body?.valeur);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code) || !Number.isFinite(valeur) || valeur <= 0 || (type === "pourcentage" && valeur > 90)) return res.status(400).json({ erreur: "Code ou valeur de réduction invalide." });
  if (await db.collection("codesPromo").findOne({ code })) return res.status(409).json({ erreur: "Ce code promotionnel existe déjà." });
  const scope = ["formation", "abonnement", "tous"].includes(req.body?.scope) ? req.body.scope : "tous";
  const maxUses = Math.max(0, Math.round(Number(req.body?.maxUses) || 0));
  const expiresAt = req.body?.expiresAt ? new Date(req.body.expiresAt) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) return res.status(400).json({ erreur: "Date d'expiration invalide." });
  if (expiresAt) expiresAt.setUTCHours(23, 59, 59, 999);
  const promo = { id: "promo-" + crypto.randomUUID(), code, type, valeur, scope, maxUses, usageCount: 0, expiresAt, actif: true, createdAt: new Date() };
  await db.collection("codesPromo").insertOne(promo);
  res.status(201).json(promo);
}));
api.patch("/admin/promotions/:id", ...adminOnly, asyncRoute(async (req, res) => {
  const result = await db.collection("codesPromo").updateOne({ id: req.params.id }, { $set: { actif: req.body?.actif === true } });
  if (!result.matchedCount) return res.status(404).json({ erreur: "Code promo introuvable." });
  res.json({ succes: true });
}));
api.delete("/admin/promotions/:id", ...adminOnly, asyncRoute(async (req, res) => {
  await db.collection("codesPromo").deleteOne({ id: req.params.id });
  res.json({ succes: true });
}));
api.get("/admin/demandes-formateurs", ...adminOnly, asyncRoute(async (_req, res) => {
  const requests = await db.collection("demandesFormateurs").find().sort({ createdAt: -1 }).toArray();
  res.json(requests.map(({ _id, ...x }) => x));
}));
api.put("/admin/demandes-formateurs/:userId", ...adminOnly, asyncRoute(async (req, res) => {
  const status = req.body?.status === "acceptee" ? "acceptee" : "refusee";
  await db.collection("demandesFormateurs").updateOne({ userId: req.params.userId }, { $set: { status, reviewedAt: new Date() } });
  if (status === "acceptee") await db.collection("utilisateurs").updateOne({ _id: req.params.userId }, { $set: { role: "trainer" } });
  res.json({ succes: true });
}));

function normalizeCourseInput(body = {}) {
  let quizQuestions = [];
  if (Array.isArray(body.quizQuestions)) quizQuestions = body.quizQuestions;
  else if (typeof body.quizQuestions === "string" && body.quizQuestions.trim()) {
    try { quizQuestions = JSON.parse(body.quizQuestions); } catch { quizQuestions = []; }
  }
  quizQuestions = Array.isArray(quizQuestions) ? quizQuestions.slice(0, 30).map((q) => ({
    question: clean(q.question, 300),
    options: Array.isArray(q.options) ? q.options.slice(0, 6).map((x) => clean(x, 180)) : [],
    correctIndex: Number(q.correctIndex),
  })).filter((q) => q.question && q.options.length >= 2 && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < q.options.length) : [];
  const modules = Array.isArray(body.modules) ? body.modules : String(body.modules || "").split(/\r?\n/);
  return {
    titre: clean(body.titre, 160),
    type: ["video", "pdf", "ebook", "mixte"].includes(body.type) ? body.type : "video",
    prix: Math.max(0, Math.round(Number(body.prix) || 0)),
    niveau: clean(body.niveau, 60),
    categorie: clean(body.categorie, 80),
    duree: clean(body.duree, 80),
    image: clean(body.image, 500),
    apercu: clean(body.apercu, 500),
    videoUrl: clean(body.videoUrl, 500),
    resourceUrl: clean(body.resourceUrl, 500),
    description: clean(body.description, 3000),
    modules: modules.map((x) => clean(x, 220)).filter(Boolean).slice(0, 80),
    quizQuestions,
    certificationEnabled: body.certificationEnabled !== false,
    certificateRequireQuiz: body.certificateRequireQuiz === true,
    certificateThreshold: Math.min(100, Math.max(1, Math.round(Number(body.certificateThreshold) || 70))),
    subscriptionOnly: body.subscriptionOnly === true,
    published: body.published !== false,
  };
}

// Dépôt de médias en GridFS : les fichiers restent dans MongoDB, même après redéploiement Render.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^(image\/(jpeg|png|webp|gif)|video\/mp4|application\/pdf)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error("Formats autorisés : JPG, PNG, WEBP, GIF, MP4 ou PDF."));
  },
});
api.post("/admin/media", ...adminOnly, upload.single("file"), asyncRoute(async (req, res) => {
  if (!req.file) return res.status(400).json({ erreur: "Choisissez un fichier à envoyer." });
  const isImage = req.file.mimetype.startsWith("image/");
  const isVideo = req.file.mimetype === "video/mp4";
  const isDocument = req.file.mimetype === "application/pdf";
  if (isImage && req.file.size > 5 * 1024 * 1024) return res.status(413).json({ erreur: "Une image ne doit pas dépasser 5 Mo." });
  if ((isVideo || isDocument) && req.file.size > 50 * 1024 * 1024) return res.status(413).json({ erreur: "Un support vidéo ou PDF ne doit pas dépasser 50 Mo." });
  const uploadStream = mediaBucket.openUploadStream(clean(req.file.originalname, 120) || "media", {
    metadata: { contentType: req.file.mimetype, uploadedBy: req.user.email, kind: isImage ? "image" : isVideo ? "video" : "document" },
  });
  await new Promise((resolve, reject) => uploadStream.on("finish", resolve).on("error", reject).end(req.file.buffer));
  res.status(201).json({ url: "/media/" + uploadStream.id.toString(), type: req.file.mimetype });
}));

api.use((error, _req, res, _next) => {
  console.error("API error:", error.message);
  res.status(error.status || 500).json({ erreur: error.status ? error.message : "Une erreur serveur est survenue. Réessayez." });
});

app.use("/api", api);
app.get("/admin", (_req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));
app.get("/conditions", (_req, res) => res.sendFile(path.join(__dirname, "public", "conditions.html")));
app.get("/formation/:id", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.get("/images/:nom", auth, asyncRoute(async (req, res) => {
  const image = await db.collection("images").findOne({ _id: clean(req.params.nom, 180) });
  if (!image?.data) return res.sendStatus(404);
  res.set({ "Content-Type": image.type || "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
  res.send(Buffer.from(image.data.buffer || image.data));
}));
app.get("/media/:id", auth, asyncRoute(async (req, res) => {
  const mediaId = clean(req.params.id, 80).replace(/\.mp4$/i, "");
  if (!ObjectId.isValid(mediaId)) return res.sendStatus(404);
  const file = await db.collection("medias.files").findOne({ _id: new ObjectId(mediaId) });
  if (!file) return res.sendStatus(404);
  const type = file.contentType || file.metadata?.contentType || (/\.mp4$/i.test(req.params.id) ? "video/mp4" : "application/octet-stream");
  if (type.startsWith("video/") || type === "application/pdf") {
    const mediaPath = "/media/" + mediaId;
    const owningCourse = await db.collection("formations").findOne({ $or: [{ videoUrl: mediaPath }, { apercu: mediaPath }, { resourceUrl: mediaPath }] });
    if (owningCourse && !(await hasCourseAccess(req.user._id, owningCourse.id)) && req.user.role !== "admin") {
      return res.status(403).json({ erreur: "Un abonnement actif ou une inscription est nécessaire pour consulter ce support." });
    }
  }
  if (type.startsWith("video/")) {
    let start = 0, end = file.length - 1;
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
    if (range) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
      if (start > end || start >= file.length) return res.status(416).set("Content-Range", `bytes */${file.length}`).end();
      res.status(206).set("Content-Range", `bytes ${start}-${end}/${file.length}`);
    }
    res.set({ "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": end - start + 1, "Cache-Control": "private, max-age=3600" });
    return mediaBucket.openDownloadStream(file._id, { start, end: end + 1 }).pipe(res);
  }
  res.set({ "Content-Type": type, "Content-Disposition": "inline", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" });
  mediaBucket.openDownloadStream(file._id).pipe(res);
}));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use((error, _req, res, _next) => {
  console.error("Server error:", error.message);
  res.status(400).json({ erreur: error.message || "Erreur lors du traitement de la requête." });
});

initializeDatabase()
  .then(() => app.listen(PORT, () => {
    console.log(`Digital Intelligency Academy disponible sur le port ${PORT}`);
    console.log("MongoDB connecté. Les comptes et contenus sont protégés par authentification.");
  }))
  .catch((error) => {
    console.error("Démarrage impossible :", error.message);
    process.exit(1);
  });

process.on("SIGTERM", async () => { try { await client.close(); } finally { process.exit(0); } });
process.on("SIGINT", async () => { try { await client.close(); } finally { process.exit(0); } });
