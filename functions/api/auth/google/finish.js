// Cloudflare Pages Function at /api/auth/google/finish: the one-time step after a first Google
// sign-in. GET returns { email, suggestion } for the form. POST { mode: "create", username, invite }
// makes a new account; POST { mode: "link", username, password } connects an existing one. Both sign in.
// Bindings: USERS (KV), INVITE_CODE (secret).
import {
  createGoogleAccount, heldGoogleIdentity, linkGoogleAccount, releaseGoogleIdentity, startSession, suggestUsername,
} from "../../../../lib/accounts/accounts.js";
import { COOKIE_PATH, PENDING_COOKIE } from "../../../../lib/accounts/google-auth.js";
import { withSessionCookie } from "../../../../lib/accounts/session.js";
import { cookie, json, readJson, reply, withCookie } from "../../../../lib/http.js";

const EXPIRED = "Your Google sign-in has expired. Press Continue with Google again.";

const FINISHERS = {
  create: (env, body, identity) => createGoogleAccount(env.USERS, body, env.INVITE_CODE, identity),
  link: (env, body, identity) => linkGoogleAccount(env.USERS, body, identity),
};

async function pendingIdentity(request, env) {
  const token = cookie(request, PENDING_COOKIE);
  return { token, identity: await heldGoogleIdentity(env.USERS, token) };
}

export async function onRequestGet({ request, env }) {
  const { identity } = await pendingIdentity(request, env);
  if (!identity) return reply(410, EXPIRED);
  return json(200, { email: identity.email, suggestion: suggestUsername(identity.email) });
}

export async function onRequestPost({ request, env }) {
  const { token, identity } = await pendingIdentity(request, env);
  if (!identity) return reply(410, EXPIRED);
  const input = await readJson(request);
  if (!input.ok) return input.response;
  const mode = input.body?.mode;
  if (!Object.hasOwn(FINISHERS, mode)) return reply(400, 'mode must be "create" or "link".');

  const result = await FINISHERS[mode](env, input.body, identity);
  if (!result.ok) return reply(result.status, result.message);
  await releaseGoogleIdentity(env.USERS, token);
  const session = await startSession(env.USERS, result.username);
  const response = withSessionCookie(json(200, { username: result.username }), session);
  return withCookie(response, PENDING_COOKIE, null, { path: COOKIE_PATH });
}
