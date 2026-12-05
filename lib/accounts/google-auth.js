// "Sign in with Google" for functions/api/auth/google/: OpenID Connect's authorization code flow
// with PKCE. Storage (a KV namespace) and fetch are passed in, so this runs and is tested outside
// Cloudflare. Needs the GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET secrets.
import { fail, ok } from "../result.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const SCOPES = "openid email profile";
const RANDOM_BYTES = 32;
const CLOCK_SKEW_SECONDS = 60;
export const CALLBACK_PATH = "/api/auth/google/callback";
export const COOKIE_PATH = "/api/auth/google";
export const STATE_COOKIE = "google_state";
export const PENDING_COOKIE = "google_pending";
export const LOGIN_SECONDS = 10 * 60; // time allowed on Google's pages before the attempt expires

// How a sign-in ended, passed back to the site as /?google=<outcome> (handled in site/js/account.js).
export const OUTCOMES = {
  signedIn: "signed-in", finish: "finish", cancelled: "cancelled", expired: "expired",
  failed: "failed", unavailable: "unavailable",
};
export const outcomeUrl = (outcome) => `/?google=${outcome}`;

const toBase64Url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text) => {
  const bytes = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};
const randomToken = () => toBase64Url(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)));

export const isConfigured = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

/** Where Google sends people back to: this site's callback, so production and localhost both work. */
export const callbackUrl = (requestUrl) => new URL(CALLBACK_PATH, requestUrl).href;

/**
 * Starts a sign-in: remembers its PKCE verifier and nonce under a random state, and returns that
 * state (for a cookie that ties the attempt to this browser) and Google's sign-in URL.
 */
export async function startLogin(kv, { clientId, redirectUri }) {
  const state = randomToken();
  const verifier = randomToken();
  const nonce = randomToken();
  const challenge = toBase64Url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  await kv.put(`oauth:${state}`, JSON.stringify({ verifier, nonce }), { expirationTtl: LOGIN_SECONDS });
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES,
    state, nonce, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
  });
  return { state, url: url.href };
}

/** The attempt saved under a state, removed so it can be used once only. */
async function takeLogin(kv, state) {
  const saved = await kv.get(`oauth:${state}`);
  if (!saved) return null;
  await kv.delete(`oauth:${state}`);
  return JSON.parse(saved);
}

async function exchangeCode(fetchFn, { clientId, clientSecret, redirectUri, code, verifier }) {
  const resp = await fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier,
      redirect_uri: redirectUri, grant_type: "authorization_code",
    }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || typeof body.id_token !== "string") {
    return fail(OUTCOMES.failed, `Google's token endpoint refused the code: ${body.error || `HTTP ${resp.status}`}`);
  }
  return ok({ idToken: body.id_token });
}

function idTokenClaims(idToken) {
  try {
    return JSON.parse(fromBase64Url(idToken.split(".")[1] || ""));
  } catch (_) {
    return null; // not a JWT: reported by the caller as an unreadable token
  }
}

function claimsProblem(claims, { clientId, nonce, nowSeconds }) {
  if (!claims) return "it is unreadable";
  if (!ISSUERS.includes(claims.iss)) return `its issuer is ${claims.iss}`;
  if (claims.aud !== clientId) return "it is for another app";
  if (!(claims.exp > nowSeconds - CLOCK_SKEW_SECONDS)) return "it has expired";
  if (claims.nonce !== nonce) return "its nonce does not match";
  if (typeof claims.sub !== "string") return "it has no account id";
  if (claims.email_verified !== true) return "its email address is not verified";
  return null;
}

/**
 * The person's Google identity from an ID token.
 *
 * The token comes straight from Google's token endpoint over TLS, in exchange for our client
 * secret, so OpenID Connect lets us trust it came from Google without checking its signature
 * (OIDC Core 3.1.3.7). Audience, expiry, nonce and a verified email are still required.
 */
export function identityFromIdToken(idToken, expected) {
  const claims = idTokenClaims(idToken);
  const problem = claimsProblem(claims, expected);
  if (problem) return fail(OUTCOMES.failed, `Google's ID token was refused: ${problem}`);
  return ok({ identity: { sub: claims.sub, email: claims.email } });
}

/**
 * Finishes a sign-in when Google sends the person back: checks the state against the browser's
 * cookie, trades the code for an ID token and returns the identity in it. A failure's `status`
 * is one of OUTCOMES; its message says what went wrong, for the logs.
 */
export async function identityFromCallback(kv, fetchFn, { params, stateCookie, clientId, clientSecret, redirectUri, nowSeconds }) {
  if (params.get("error")) return fail(OUTCOMES.cancelled, `Google answered: ${params.get("error")}`);
  const state = params.get("state");
  if (!state || state !== stateCookie) return fail(OUTCOMES.expired, "The sign-in state does not match this browser's cookie");
  const saved = await takeLogin(kv, state);
  if (!saved) return fail(OUTCOMES.expired, "The sign-in attempt has expired or was already used");
  const tokens = await exchangeCode(fetchFn, {
    clientId, clientSecret, redirectUri, code: params.get("code") || "", verifier: saved.verifier });
  if (!tokens.ok) return tokens;
  return identityFromIdToken(tokens.idToken, { clientId, nonce: saved.nonce, nowSeconds });
}
