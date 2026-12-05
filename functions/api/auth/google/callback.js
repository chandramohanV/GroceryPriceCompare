// Cloudflare Pages Function at /api/auth/google/callback: where Google sends people back. Signs in
// a linked account, or holds a new Google identity until the site's finish step (finish.js).
// Bindings: USERS (KV), GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (secrets).
import {
  googleAccount, holdGoogleIdentity, PENDING_GOOGLE_SECONDS, startSession,
} from "../../../../lib/accounts/accounts.js";
import {
  callbackUrl, COOKIE_PATH, identityFromCallback, OUTCOMES, outcomeUrl, PENDING_COOKIE, STATE_COOKIE,
} from "../../../../lib/accounts/google-auth.js";
import { withSessionCookie } from "../../../../lib/accounts/session.js";
import { cookie, redirect, withCookie } from "../../../../lib/http.js";

const backToSite = (outcome) =>
  withCookie(redirect(outcomeUrl(outcome)), STATE_COOKIE, null, { path: COOKIE_PATH });

export async function onRequestGet({ request, env }) {
  const result = await identityFromCallback(env.USERS, (url, init) => fetch(url, init), {
    params: new URL(request.url).searchParams,
    stateCookie: cookie(request, STATE_COOKIE),
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: callbackUrl(request.url),
    nowSeconds: Date.now() / 1000,
  });
  if (!result.ok) {
    console.warn(`Google sign-in ended (${result.status}): ${result.message}`);
    return backToSite(result.status);
  }

  const username = await googleAccount(env.USERS, result.identity.sub);
  if (username) return withSessionCookie(backToSite(OUTCOMES.signedIn), await startSession(env.USERS, username));

  const pending = await holdGoogleIdentity(env.USERS, result.identity);
  return withCookie(backToSite(OUTCOMES.finish), PENDING_COOKIE, pending,
    { maxAge: PENDING_GOOGLE_SECONDS, path: COOKIE_PATH });
}
