// User accounts for saving grocery lists and preferences: invite-only sign-up,
// password or Google login, and cookie sessions.
//
// Storage is passed in (a Cloudflare KV namespace, or anything with the same
// get/put/delete methods), so this logic runs and is tested outside Cloudflare.
// Keys: user:<name> (password hash and/or Google account), data:<name> (preferences, plus the
// list saved before lists were shared until lib/lists/lists.js moves it),
// session:<sha256 of token> (name), failures:<name> (failed logins),
// google:<Google account id> (name), pending:<sha256 of token> (a Google identity without an account yet).
import { fail, ok } from "../result.js";

const PBKDF2_ITERATIONS = 100_000; // the most Cloudflare Workers allows
const SALT_BYTES = 16;
const TOKEN_BYTES = 32;
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const PASSWORD_LENGTH = { min: 8, max: 200 };
const LOGIN_LOCK = { maxFailures: 10, seconds: 15 * 60 };
export const SESSION_COOKIE = "session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const PENDING_GOOGLE_SECONDS = 15 * 60; // time to finish a first Google sign-in

// Limits for what a person can save, so one account can't fill the store.
const DATA_LIMITS = { bytes: 64 * 1024, listItems: 300, textLength: 200, stores: 10 };
export const LIST_ITEM_LIMIT = DATA_LIMITS.listItems;
const THEMES = ["auto", "light", "dark"];
const LANGUAGES = ["en", "nl"];
const STORE_KEY_RE = /^[a-z]{1,16}$/;

// ---------- encoding and hashing ----------
const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
const newToken = () => toBase64(randomBytes(TOKEN_BYTES)).replace(/[+/=]/g, "");

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashPassword(password, salt, iterations = PBKDF2_ITERATIONS) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return toBase64(bits);
}

// Compares in constant time so a hash can't be guessed by timing the reply.
async function sameHash(a, b) {
  const [x, y] = await Promise.all([a, b].map((text) =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

// ---------- validation ----------
export const normalizeUsername = (name) => String(name ?? "").trim().toLowerCase();

export function usernameProblem(username) {
  if (USERNAME_RE.test(username)) return null;
  return "Usernames are 3–32 characters: letters, digits, dots, dashes or underscores.";
}

/** A username to offer someone signing up with Google: their email's name part, made valid. */
export function suggestUsername(email) {
  const name = normalizeUsername(String(email ?? "").split("@")[0]).replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+/, "").slice(0, 32);
  return usernameProblem(name) ? "" : name;
}

export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < PASSWORD_LENGTH.min) {
    return `Passwords need at least ${PASSWORD_LENGTH.min} characters.`;
  }
  if (password.length > PASSWORD_LENGTH.max) return "That password is too long.";
  return null;
}

const isShortText = (v) => typeof v === "string" && v.length > 0 && v.length <= DATA_LIMITS.textLength;
export const isListItemId = isShortText;
const isOptional = (v, check) => v === undefined || v === null || check(v);

/** Why a grocery list item is unacceptable, or null when it's fine. */
export function listItemProblem(item) {
  if (item === null || typeof item !== "object") return "a list item is not an object";
  if (!isShortText(item.id) || !isShortText(item.text)) return "a list item needs an id and a text";
  if (typeof item.done !== "boolean") return "a list item needs done: true or false";
  if (!isOptional(item.store, (s) => STORE_KEY_RE.test(s))) return "a list item has an unknown store";
  if (!isOptional(item.price, Number.isFinite)) return "a list item price is not a number";
  if (!isOptional(item.detail, isShortText)) return "a list item detail is too long";
  return null;
}

function prefsProblem(prefs) {
  if (prefs === null || typeof prefs !== "object") return "prefs is not an object";
  const { stores, theme, lang } = prefs;
  const validStores = Array.isArray(stores) && stores.length <= DATA_LIMITS.stores
    && stores.every((s) => STORE_KEY_RE.test(s));
  if (!isOptional(stores, () => validStores)) return "prefs.stores must be a list of store keys";
  if (!isOptional(theme, (t) => THEMES.includes(t))) return `prefs.theme must be one of ${THEMES}`;
  if (!isOptional(lang, (l) => LANGUAGES.includes(l))) return `prefs.lang must be one of ${LANGUAGES}`;
  return null;
}

/** Why saved preferences ({ prefs }) are unacceptable, or null when they're fine. */
export function userDataProblem(data) {
  if (data === null || typeof data !== "object") return "Expected { prefs }.";
  if (JSON.stringify(data).length > DATA_LIMITS.bytes) return "That is too much to save.";
  const problem = prefsProblem(data.prefs);
  return problem ? `Can't save: ${problem}.` : null;
}

// ---------- accounts ----------
export const accountExists = async (kv, name) => Boolean(await kv.get(`user:${name}`));

/** Why a new account can't have this name and invite code, as a failure, or null when it can. */
async function newAccountProblem(kv, name, invite, inviteCode) {
  if (!inviteCode) return fail(501, "Sign-up isn't set up yet (INVITE_CODE is missing).");
  if (!(await sameHash(String(invite ?? ""), inviteCode))) return fail(403, "That invite code is not right.");
  const problem = usernameProblem(name);
  if (problem) return fail(400, problem);
  if (await kv.get(`user:${name}`)) return fail(409, "That username is taken; pick another one.");
  return null;
}

export async function createAccount(kv, { username, password, invite }, inviteCode) {
  const name = normalizeUsername(username);
  const refused = await newAccountProblem(kv, name, invite, inviteCode);
  if (refused) return refused;
  const problem = passwordProblem(password);
  if (problem) return fail(400, problem);

  const salt = randomBytes(SALT_BYTES);
  const record = {
    salt: toBase64(salt),
    hash: await hashPassword(password, salt),
    iterations: PBKDF2_ITERATIONS,
    created: new Date().toISOString(),
  };
  await kv.put(`user:${name}`, JSON.stringify(record));
  return ok({ username: name });
}

async function recordFailure(kv, name) {
  const failures = Number(await kv.get(`failures:${name}`)) || 0;
  await kv.put(`failures:${name}`, String(failures + 1), { expirationTtl: LOGIN_LOCK.seconds });
}

export async function checkLogin(kv, { username, password }) {
  const name = normalizeUsername(username);
  const wrong = fail(401, "Wrong username or password.");
  if (usernameProblem(name) || typeof password !== "string") return wrong;
  if ((Number(await kv.get(`failures:${name}`)) || 0) >= LOGIN_LOCK.maxFailures) {
    return fail(429, "Too many wrong passwords. Try again in 15 minutes.");
  }
  const saved = await kv.get(`user:${name}`);
  if (!saved) return wrong;
  const record = JSON.parse(saved);
  if (!record.hash) return fail(401, "This account signs in with Google: press Continue with Google.");
  const hash = await hashPassword(password, fromBase64(record.salt), record.iterations);
  if (!(await sameHash(hash, record.hash))) {
    await recordFailure(kv, name);
    return wrong;
  }
  await kv.delete(`failures:${name}`);
  return ok({ username: name });
}

// ---------- sessions ----------
// Only a hash of the token is stored, so a leaked store can't be used to sign in.
export async function startSession(kv, username) {
  const token = newToken();
  await kv.put(`session:${await sha256Hex(token)}`, username, { expirationTtl: SESSION_SECONDS });
  return token;
}

export async function sessionUser(kv, token) {
  if (!token) return null;
  return kv.get(`session:${await sha256Hex(token)}`);
}

export async function endSession(kv, token) {
  if (token) await kv.delete(`session:${await sha256Hex(token)}`);
}

// ---------- Google accounts ----------
// A Google account is linked to one username. The first time someone signs in with Google, their
// identity is held under a pending token until they pick a username (with the invite code) or
// connect an account they already have (with its password).
const TAKEN_GOOGLE = "This Google account is already connected to another username.";

export const googleAccount = (kv, sub) => kv.get(`google:${sub}`);

export async function holdGoogleIdentity(kv, identity) {
  const token = newToken();
  await kv.put(`pending:${await sha256Hex(token)}`, JSON.stringify(identity),
    { expirationTtl: PENDING_GOOGLE_SECONDS });
  return token;
}

export async function heldGoogleIdentity(kv, token) {
  if (!token) return null;
  const saved = await kv.get(`pending:${await sha256Hex(token)}`);
  return saved ? JSON.parse(saved) : null;
}

export async function releaseGoogleIdentity(kv, token) {
  if (token) await kv.delete(`pending:${await sha256Hex(token)}`);
}

async function linkGoogle(kv, name, record, { sub, email }) {
  await kv.put(`user:${name}`, JSON.stringify({ ...record, google: { sub, email } }));
  await kv.put(`google:${sub}`, name);
}

export async function createGoogleAccount(kv, { username, invite }, inviteCode, identity) {
  const name = normalizeUsername(username);
  const refused = await newAccountProblem(kv, name, invite, inviteCode);
  if (refused) return refused;
  if (await googleAccount(kv, identity.sub)) return fail(409, TAKEN_GOOGLE);
  await linkGoogle(kv, name, { created: new Date().toISOString() }, identity);
  return ok({ username: name });
}

/** Connects a Google identity to an existing account, after checking that account's password. */
export async function linkGoogleAccount(kv, credentials, identity) {
  const login = await checkLogin(kv, credentials);
  if (!login.ok) return login;
  if (await googleAccount(kv, identity.sub)) return fail(409, TAKEN_GOOGLE);
  const record = JSON.parse(await kv.get(`user:${login.username}`));
  if (record.google) return fail(409, "That account is already connected to a different Google account.");
  await linkGoogle(kv, login.username, record, identity);
  return ok({ username: login.username });
}

// ---------- saved preferences ----------
// The grocery list itself lives in the shared lists database (lib/lists/lists.js).
export const EMPTY_USER_DATA = Object.freeze({ prefs: {} });

export async function loadUserData(kv, username) {
  const saved = await kv.get(`data:${username}`);
  return saved ? JSON.parse(saved) : EMPTY_USER_DATA;
}

/** Saves preferences; a list in the body (from a page opened before lists were shared) is ignored. */
export async function saveUserData(kv, username, data) {
  const problem = userDataProblem(data);
  if (problem) return fail(400, problem);
  const { list } = await loadUserData(kv, username);
  await kv.put(`data:${username}`, JSON.stringify(list ? { prefs: data.prefs, list } : { prefs: data.prefs }));
  return ok();
}

/** Hands over, once, the list an account saved before lists were shared (empty if there is none). */
export async function takeSavedList(kv, username) {
  const { prefs, list } = await loadUserData(kv, username);
  if (!list) return [];
  await kv.put(`data:${username}`, JSON.stringify({ prefs }));
  return list;
}
