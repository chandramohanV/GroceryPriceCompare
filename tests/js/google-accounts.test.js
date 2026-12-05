// Tests for the Google side of lib/accounts/accounts.js (accounts linked to a Google identity), run with `npm test`.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import {
  checkLogin, createAccount, createGoogleAccount, googleAccount, heldGoogleIdentity, holdGoogleIdentity, linkGoogleAccount, releaseGoogleIdentity, suggestUsername,
} from "../../lib/accounts/accounts.js";
import { memoryKv } from "./helpers/memory-kv.js";

const INVITE = "family-2026";
const SAM = { sub: "1098765", email: "sam@example.com" };

describe("a Google identity waiting for an account", () => {
  test("is held briefly under a token whose hash is the only thing stored", async () => {
    const kv = memoryKv();
    const token = await holdGoogleIdentity(kv, SAM);
    assert.deepEqual(await heldGoogleIdentity(kv, token), SAM);
    const [key] = kv.values.keys();
    assert.ok(!key.includes(token));
    assert.equal(kv.ttls.get(key), 15 * 60);
    await releaseGoogleIdentity(kv, token);
    assert.equal(await heldGoogleIdentity(kv, token), null);
  });

  test("no token, no identity", async () => {
    assert.equal(await heldGoogleIdentity(memoryKv(), null), null);
  });
});

describe("creating an account with Google", () => {
  let kv;
  beforeEach(() => { kv = memoryKv(); });
  const create = (fields = {}, identity = SAM) =>
    createGoogleAccount(kv, { username: "Sam", invite: INVITE, ...fields }, INVITE, identity);

  test("links the Google account to a new, password-less username", async () => {
    assert.deepEqual(await create(), { ok: true, username: "sam" });
    assert.equal(await googleAccount(kv, SAM.sub), "sam");
    const record = JSON.parse(kv.values.get("user:sam"));
    assert.deepEqual(record.google, SAM);
    assert.equal(record.hash, undefined);
  });

  test("needs the invite code", async () => {
    assert.equal((await create({ invite: "guess" })).status, 403);
    assert.equal(kv.values.size, 0);
  });

  test("refuses a taken username", async () => {
    await create();
    assert.equal((await create({}, { sub: "other", email: "x@example.com" })).status, 409);
  });

  test("refuses a Google account that already has a username", async () => {
    await create();
    const result = await create({ username: "sam2" });
    assert.equal(result.status, 409);
    assert.match(result.message, /already connected/);
  });

  test("the account can't be signed into with a password", async () => {
    await create();
    const result = await checkLogin(kv, { username: "sam", password: "anything at all" });
    assert.equal(result.status, 401);
    assert.match(result.message, /Google/);
  });
});

describe("connecting Google to an existing account", () => {
  let kv;
  beforeEach(async () => {
    kv = memoryKv();
    await createAccount(kv, { username: "sam", password: "correct horse", invite: INVITE }, INVITE);
  });
  const link = (password = "correct horse", identity = SAM) =>
    linkGoogleAccount(kv, { username: "Sam", password }, identity);

  test("keeps the password and adds the Google account", async () => {
    assert.deepEqual(await link(), { ok: true, username: "sam" });
    assert.equal(await googleAccount(kv, SAM.sub), "sam");
    assert.equal((await checkLogin(kv, { username: "sam", password: "correct horse" })).ok, true);
  });

  test("needs the account's password", async () => {
    assert.equal((await link("wrong pass")).status, 401);
    assert.equal(await googleAccount(kv, SAM.sub), null);
  });

  test("refuses a second, different Google account", async () => {
    await link();
    const result = await link("correct horse", { sub: "other", email: "x@example.com" });
    assert.equal(result.status, 409);
    assert.equal(await googleAccount(kv, "other"), null);
  });
});

describe("suggested username", () => {
  test("comes from the email's name part", () => {
    assert.equal(suggestUsername("Sam.Jansen+food@gmail.com"), "sam.jansenfood");
  });

  test("is empty when nothing valid is left", () => {
    assert.equal(suggestUsername("é@x.nl"), "");
    assert.equal(suggestUsername(undefined), "");
  });
});
