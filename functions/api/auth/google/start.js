// Cloudflare Pages Function at /api/auth/google/start: sends the person to Google's sign-in page.
// Bindings: USERS (KV), GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (secrets).
import {
  callbackUrl, COOKIE_PATH, isConfigured, LOGIN_SECONDS, OUTCOMES, outcomeUrl, startLogin, STATE_COOKIE,
} from "../../../../lib/accounts/google-auth.js";
import { redirect, withCookie } from "../../../../lib/http.js";

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) return redirect(outcomeUrl(OUTCOMES.unavailable));
  const login = await startLogin(env.USERS, {
    clientId: env.GOOGLE_CLIENT_ID, redirectUri: callbackUrl(request.url) });
  return withCookie(redirect(login.url), STATE_COOKIE, login.state, { maxAge: LOGIN_SECONDS, path: COOKIE_PATH });
}
