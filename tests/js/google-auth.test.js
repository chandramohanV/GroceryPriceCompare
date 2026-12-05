// Tests for lib/accounts/google-auth.js (Sign in with Google), run with `npm test`.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import {
  callbackUrl, identityFromCallback, identityFromIdToken, isConfigured, OUTCOMES, startLogin,
} from "../../lib/accounts/google-auth.js";
import { memoryKv } from "./helpers/memory-kv.js";

const CLIENT_ID = "123-abc.apps.googleusercontent.com";
const REDIRECT_URI = "https://grocerypricecompare.pages.dev/api/auth/google/callback";
const NOW = 1_800_000_000;

const base64Url = (text) => Buffer.from(text).toString("base64url");
const fakeIdToken = (claims) => [base64Url('{"alg":"RS256"}'), base64Url(JSON.stringify(claims)), "sig"].join(".");

const goodClaims = (nonce, changes = {}) => ({
  iss: "https://accounts.google.com", aud: CLIENT_ID, exp: NOW + 3600, nonce,
  sub: "1098765", email: "sam@example.com", email_verified: true, ...changes,
});

/** A fake fetch for Google's token endpoint that records what it was sent. */
function tokenEndpoint(reply) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  };
  return { fetchFn, calls };
}

describe("starting a sign-in", () => {
  test("sends the person to Google with PKCE and remembers the attempt briefly", async () => {
    const kv = memoryKv();
    const { state, url } = await startLogin(kv, { clientId: CLIENT_ID, redirectUri: REDIRECT_URI });
    const params = new URL(url).searchParams;
    assert.equal(new URL(url).origin, "https://accounts.google.com");
    assert.equal(params.get("client_id"), CLIENT_ID);
    assert.equal(params.get("redirect_uri"), REDIRECT_URI);
    assert.equal(params.get("scope"), "openid email profile");
    assert.equal(params.get("state"), state);
    assert.equal(params.get("code_challenge_method"), "S256");

    const saved = JSON.parse(kv.values.get(`oauth:${state}`));
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(saved.verifier))).toString("base64url");
    assert.equal(params.get("code_challenge"), challenge);
    assert.equal(params.get("nonce"), saved.nonce);
    assert.equal(kv.ttls.get(`oauth:${state}`), 600);
  });

  test("comes back to the site it started on", () => {
    assert.equal(callbackUrl("http://localhost:8788/api/auth/google/start"),
      "http://localhost:8788/api/auth/google/callback");
  });

  test("needs both Google secrets", () => {
    assert.equal(isConfigured({ GOOGLE_CLIENT_ID: CLIENT_ID }), false);
    assert.equal(isConfigured({ GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "s" }), true);
  });
});

describe("coming back from Google", () => {
  let kv, state, nonce;
  beforeEach(async () => {
    kv = memoryKv();
    const login = await startLogin(kv, { clientId: CLIENT_ID, redirectUri: REDIRECT_URI });
    state = login.state;
    nonce = new URL(login.url).searchParams.get("nonce");
  });

  const callBack = (fetchFn, { params = { state, code: "the-code" }, stateCookie = state } = {}) =>
    identityFromCallback(kv, fetchFn, {
      params: new URLSearchParams(params), stateCookie, clientId: CLIENT_ID, clientSecret: "shh",
      redirectUri: REDIRECT_URI, nowSeconds: NOW,
    });

  test("trades the code for the person's Google identity, once", async () => {
    const google = tokenEndpoint({ body: { id_token: fakeIdToken(goodClaims(nonce)) } });
    const result = await callBack(google.fetchFn);
    assert.deepEqual(result, { ok: true, identity: { sub: "1098765", email: "sam@example.com" } });

    const sent = google.calls[0].body;
    assert.equal(google.calls[0].url, "https://oauth2.googleapis.com/token");
    assert.equal(sent.get("code"), "the-code");
    assert.equal(sent.get("client_secret"), "shh");
    assert.ok(sent.get("code_verifier"));
    assert.equal((await callBack(google.fetchFn)).status, OUTCOMES.expired);
  });

  test("refuses a state this browser didn't start", async () => {
    const google = tokenEndpoint({ body: {} });
    assert.equal((await callBack(google.fetchFn, { stateCookie: "other" })).status, OUTCOMES.expired);
    assert.equal(google.calls.length, 0);
  });

  test("reports a cancelled sign-in", async () => {
    const result = await callBack(tokenEndpoint({ body: {} }).fetchFn, { params: { error: "access_denied", state } });
    assert.equal(result.status, OUTCOMES.cancelled);
  });

  test("reports Google refusing the code", async () => {
    const google = tokenEndpoint({ status: 400, body: { error: "invalid_grant" } });
    const result = await callBack(google.fetchFn);
    assert.equal(result.status, OUTCOMES.failed);
    assert.match(result.message, /invalid_grant/);
  });
});

describe("checking the ID token", () => {
  const check = (claims) => identityFromIdToken(fakeIdToken(claims), { clientId: CLIENT_ID, nonce: "n1", nowSeconds: NOW });

  test("accepts a fresh token for this app", () => {
    assert.equal(check(goodClaims("n1")).ok, true);
  });

  for (const [why, changes, reason] of [
    ["another app's token", { aud: "someone-else" }, /another app/],
    ["an expired token", { exp: NOW - 3600 }, /expired/],
    ["a replayed token", { nonce: "n0" }, /nonce/],
    ["an unverified email", { email_verified: false }, /not verified/],
    ["another issuer", { iss: "https://evil.example" }, /issuer/],
  ]) {
    test(`refuses ${why}`, () => {
      const result = check(goodClaims("n1", changes));
      assert.equal(result.ok, false);
      assert.match(result.message, reason);
    });
  }

  test("refuses something that isn't a token", () => {
    const result = identityFromIdToken("garbage", { clientId: CLIENT_ID, nonce: "n1", nowSeconds: NOW });
    assert.match(result.message, /unreadable/);
  });
});
