// Tests for lib/lists/lists.js (shared household lists), run with `npm test` against SQLite with the real migrations.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { createAccount } from "../../lib/accounts/accounts.js";
import {
  answerInvitation, applyChanges, invite, listStamp, listState, removeFromList,
} from "../../lib/lists/lists.js";
import { memoryD1 } from "./helpers/memory-d1.js";
import { memoryKv } from "./helpers/memory-kv.js";

const INVITE = "family-2026";
const milk = { id: "own:1", text: "Milk", done: false };
const mango = { id: "lidl:7", text: "Mango", store: "lidl", price: 0.99, detail: "1 st.", done: false };

let db, kv;
beforeEach(async () => {
  db = memoryD1();
  kv = memoryKv();
  for (const username of ["sam", "alex", "kim"]) {
    await createAccount(kv, { username, password: "correct horse", invite: INVITE }, INVITE);
  }
});

const state = (username) => listState(db, kv, username);
const change = (username, ...changes) => applyChanges(db, kv, username, changes);

/** Sam invites Alex and Alex joins. */
async function shareSamWithAlex() {
  await invite(db, kv, "sam", "alex");
  const { listId } = (await state("alex")).invitations[0];
  assert.deepEqual(await answerInvitation(db, kv, "alex", { listId, accept: true }), { ok: true });
  return listId;
}

describe("a person's list", () => {
  test("is created on first use, owned by them and empty", async () => {
    const list = await state("sam");
    assert.equal(list.role, "owner");
    assert.deepEqual(list.members, [{ username: "sam", role: "owner" }]);
    assert.deepEqual(list.items, []);
    assert.equal((await state("sam")).id, list.id);
  });

  test("starts with the list the account saved before lists were shared, once", async () => {
    kv.values.set("data:sam", JSON.stringify({ prefs: { theme: "dark" }, list: [mango, { id: "bad" }] }));
    assert.deepEqual((await state("sam")).items, [mango]);
    assert.deepEqual(JSON.parse(kv.values.get("data:sam")), { prefs: { theme: "dark" } });
  });
});

describe("changing items", () => {
  test("adds, ticks, removes and clears ticked items in order", async () => {
    await change("sam", { type: "add", item: milk }, { type: "add", item: mango }, { type: "add", item: { id: "own:2", text: "Eggs", done: false } });
    await change("sam", { type: "done", id: "own:1", done: true }, { type: "remove", id: "lidl:7" });
    assert.deepEqual((await state("sam")).items.map((i) => [i.text, i.done]), [["Milk", true], ["Eggs", false]]);
    await change("sam", { type: "clearDone" });
    assert.deepEqual((await state("sam")).items.map((i) => i.text), ["Eggs"]);
  });

  test("keeps an offer's shop, price and detail", async () => {
    await change("sam", { type: "add", item: mango });
    assert.deepEqual((await state("sam")).items, [mango]);
  });

  test("adding an item twice keeps one", async () => {
    await change("sam", { type: "add", item: milk }, { type: "add", item: milk });
    assert.equal((await state("sam")).items.length, 1);
  });

  test("two people's changes both stay", async () => {
    await shareSamWithAlex();
    await change("sam", { type: "add", item: milk });
    await change("alex", { type: "add", item: mango });
    await change("sam", { type: "done", id: "lidl:7", done: true });
    const items = (await state("alex")).items;
    assert.deepEqual(items.map((i) => [i.id, i.done]), [["own:1", false], ["lidl:7", true]]);
  });

  test("rejects bad changes with a reason and saves none of them", async () => {
    for (const bad of [[], "milk", [{ type: "explode" }], [{ type: "add", item: { id: "1" } }], [{ type: "done", id: "1" }]]) {
      const result = await applyChanges(db, kv, "sam", bad);
      assert.equal(result.status, 400, JSON.stringify(bad));
    }
    await applyChanges(db, kv, "sam", [{ type: "add", item: milk }, { type: "remove" }]);
    assert.deepEqual((await state("sam")).items, []);
  });

  test("limits the list length", async () => {
    const adds = Array.from({ length: 100 }, (_, i) => ({ type: "add", item: { id: `own:${i}`, text: "x", done: false } }));
    for (let batch = 0; batch < 3; batch++) {
      await change("sam", ...adds.map((a) => ({ ...a, item: { ...a.item, id: `${a.item.id}-${batch}` } })));
    }
    const result = await change("sam", { type: "add", item: milk });
    assert.match(result.message, /300/);
  });
});

describe("noticing changes", () => {
  test("the stamp changes when the list changes, and only then", async () => {
    const before = (await state("sam")).stamp;
    assert.equal(await listStamp(db, "sam"), before);
    await change("sam", { type: "add", item: milk });
    assert.notEqual(await listStamp(db, "sam"), before);
  });

  test("the stamp changes when someone invites you", async () => {
    const before = (await state("alex")).stamp;
    await invite(db, kv, "sam", "alex");
    assert.notEqual(await listStamp(db, "alex"), before);
  });
});

describe("sharing", () => {
  test("an invitation shows for both sides until it's answered", async () => {
    assert.deepEqual(await invite(db, kv, "sam", "Alex"), { ok: true });
    const sam = await state("sam");
    assert.deepEqual(sam.invited, ["alex"]);
    assert.deepEqual((await state("alex")).invitations, [{ listId: sam.id, invitedBy: "sam" }]);
  });

  test("joining brings your own items along and empties your old list away", async () => {
    await change("sam", { type: "add", item: milk });
    await change("alex", { type: "add", item: mango }, { type: "add", item: milk });
    const oldAlexList = (await state("alex")).id;
    const listId = await shareSamWithAlex();

    const alex = await state("alex");
    assert.equal(alex.id, listId);
    assert.equal(alex.role, "member");
    assert.deepEqual(alex.items.map((i) => i.id), ["own:1", "lidl:7"]);
    assert.deepEqual(alex.members, [{ username: "sam", role: "owner" }, { username: "alex", role: "member" }]);
    assert.deepEqual(alex.invitations, []);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM lists WHERE id = ?").get(oldAlexList).n, 0);
  });

  test("declining leaves both lists as they were", async () => {
    await invite(db, kv, "sam", "alex");
    const { listId } = (await state("alex")).invitations[0];
    await answerInvitation(db, kv, "alex", { listId, accept: false });
    assert.equal((await state("alex")).role, "owner");
    assert.deepEqual((await state("sam")).invited, []);
  });

  test("only real, other people who aren't on the list yet can be invited", async () => {
    assert.equal((await invite(db, kv, "sam", "sam")).status, 400);
    assert.equal((await invite(db, kv, "sam", "nobody")).status, 404);
    await shareSamWithAlex();
    assert.equal((await invite(db, kv, "sam", "alex")).status, 409);
    assert.equal((await invite(db, kv, "alex", "kim")).status, 403);
  });

  test("an answered or unknown invitation can't be used", async () => {
    const listId = await shareSamWithAlex();
    assert.equal((await answerInvitation(db, kv, "alex", { listId, accept: true })).status, 404);
    assert.equal((await answerInvitation(db, kv, "kim", { listId, accept: true })).status, 404);
    assert.equal((await answerInvitation(db, kv, "kim", { listId: 7, accept: true })).status, 400);
  });

  test("someone sharing their own list must remove the others before joining another", async () => {
    await shareSamWithAlex();
    await invite(db, kv, "kim", "sam");
    const { listId } = (await state("sam")).invitations[0];
    assert.equal((await answerInvitation(db, kv, "sam", { listId, accept: true })).status, 409);
  });

  test("the owner removes a member, who then gets a fresh list of their own", async () => {
    const listId = await shareSamWithAlex();
    await change("alex", { type: "add", item: milk });
    assert.deepEqual(await removeFromList(db, kv, "sam", "alex"), { ok: true });
    const alex = await state("alex");
    assert.notEqual(alex.id, listId);
    assert.deepEqual(alex.items, []);
    assert.deepEqual((await state("sam")).items.map((i) => i.id), ["own:1"]);
  });

  test("the owner cancels an invitation", async () => {
    await invite(db, kv, "sam", "alex");
    await removeFromList(db, kv, "sam", "alex");
    assert.deepEqual((await state("alex")).invitations, []);
  });

  test("a member can leave, but not remove others; the owner can't leave", async () => {
    await shareSamWithAlex();
    await invite(db, kv, "sam", "kim");
    assert.equal((await removeFromList(db, kv, "alex", "kim")).status, 403);
    assert.equal((await removeFromList(db, kv, "sam", "sam")).status, 400);
    assert.deepEqual(await removeFromList(db, kv, "alex", "alex"), { ok: true });
    assert.deepEqual((await state("sam")).members, [{ username: "sam", role: "owner" }]);
  });

  test("removing someone who isn't on the list says so", async () => {
    assert.equal((await removeFromList(db, kv, "sam", "kim")).status, 404);
  });
});
