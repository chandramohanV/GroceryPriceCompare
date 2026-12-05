// Shared grocery lists: one list per household in Cloudflare D1, with its members, open invitations
// and items (schema: migrations/0001_shared_lists.sql). Everyone is on exactly one list, created the
// first time they open it and filled with the list their account saved before lists were shared.
// Edits are small changes (add, tick, remove), so two people editing at once don't undo each other.
//
// The database (D1, or anything with prepare/bind/first/all/run and batch) and the accounts KV are
// passed in, so this runs and is tested outside Cloudflare.
import {
  accountExists, isListItemId, LIST_ITEM_LIMIT, listItemProblem, normalizeUsername, takeSavedList,
} from "../accounts/accounts.js";
import { fail, ok } from "../result.js";

const MAX_CHANGES = 100; // per request: far more than a page queues between two saves
const OWNER_ONLY = "Only the list's owner can do that.";

const now = () => new Date().toISOString();

// ---------- statements ----------
const bumpVersion = (db, listId) => db.prepare("UPDATE lists SET version = version + 1 WHERE id = ?").bind(listId);

function insertItem(db, listId, item) {
  return db.prepare(`INSERT OR IGNORE INTO items (list_id, id, text, store, price, detail, done, position)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, (SELECT COALESCE(MAX(position), 0) + 1 FROM items WHERE list_id = ?1))`)
    .bind(listId, item.id, item.text, item.store ?? null, item.price ?? null, item.detail ?? null, item.done ? 1 : 0);
}

// Every statement that deletes a list and everything on it (not relying on foreign-key cascades).
const deleteList = (db, listId) => ["items", "invitations", "members"]
  .map((table) => db.prepare(`DELETE FROM ${table} WHERE list_id = ?`).bind(listId))
  .concat(db.prepare("DELETE FROM lists WHERE id = ?").bind(listId));

const membership = (db, username) =>
  db.prepare("SELECT list_id AS listId, role FROM members WHERE username = ?").bind(username).first();

async function otherMembers(db, listId, username) {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM members WHERE list_id = ? AND username != ?")
    .bind(listId, username).first();
  return row.count;
}

/** The person's membership; creates their own list, with their account's old list, when they have none. */
async function ensureMembership(db, kv, username) {
  const existing = await membership(db, username);
  if (existing) return existing;
  const listId = crypto.randomUUID();
  try {
    await db.batch([
      db.prepare("INSERT INTO lists (id, owner, created) VALUES (?, ?, ?)").bind(listId, username, now()),
      db.prepare("INSERT INTO members (list_id, username, role) VALUES (?, ?, 'owner')").bind(listId, username),
    ]);
  } catch (error) {
    const raced = await membership(db, username); // another request created it a moment ago
    if (raced) return raced;
    throw error;
  }
  // Only taken once the list exists, so a failure above can't lose it.
  const saved = (await takeSavedList(kv, username)).filter((item) => !listItemProblem(item)).slice(0, LIST_ITEM_LIMIT);
  if (saved.length) await db.batch(saved.map((item) => insertItem(db, listId, item)));
  return { listId, role: "owner" };
}

// ---------- reading ----------
// A stamp changes whenever the list, its members or the person's invitations change, so an open
// page can check for news with one cheap query (listStamp) and load everything only when it differs.
const STAMP_SQL = `SELECT l.id || ':' || l.version || ':' ||
    (SELECT COUNT(*) FROM invitations WHERE username = ?1) AS stamp
  FROM members m JOIN lists l ON l.id = m.list_id WHERE m.username = ?1`;

export async function listStamp(db, username) {
  const row = await db.prepare(STAMP_SQL).bind(username).first();
  return row ? row.stamp : null;
}

function itemFromRow(row) {
  const item = { id: row.id, text: row.text, done: row.done === 1 };
  for (const field of ["store", "price", "detail"]) if (row[field] !== null) item[field] = row[field];
  return item;
}

/** Everything a page shows about the person's list: items, members, who is invited and their own invitations. */
export async function listState(db, kv, username) {
  const { listId, role } = await ensureMembership(db, kv, username);
  const [stamp, members, invited, invitations, items] = await db.batch([
    db.prepare(STAMP_SQL).bind(username),
    db.prepare("SELECT username, role FROM members WHERE list_id = ? ORDER BY role DESC, username").bind(listId),
    db.prepare("SELECT username FROM invitations WHERE list_id = ? ORDER BY created").bind(listId),
    db.prepare("SELECT list_id AS listId, invited_by AS invitedBy FROM invitations WHERE username = ? ORDER BY created")
      .bind(username),
    db.prepare("SELECT id, text, store, price, detail, done FROM items WHERE list_id = ? ORDER BY position").bind(listId),
  ]);
  return {
    id: listId,
    stamp: stamp.results[0].stamp,
    role,
    members: members.results,
    invited: invited.results.map((row) => row.username),
    invitations: invitations.results,
    items: items.results.map(itemFromRow),
  };
}

// ---------- changing items ----------
const CHANGES = {
  add: {
    problem: (c) => listItemProblem(c.item),
    statement: (db, listId, c) => insertItem(db, listId, c.item),
  },
  done: {
    problem: (c) => (isListItemId(c.id) && typeof c.done === "boolean" ? null : "done needs an id and done: true or false"),
    statement: (db, listId, c) =>
      db.prepare("UPDATE items SET done = ? WHERE list_id = ? AND id = ?").bind(c.done ? 1 : 0, listId, c.id),
  },
  remove: {
    problem: (c) => (isListItemId(c.id) ? null : "remove needs an id"),
    statement: (db, listId, c) => db.prepare("DELETE FROM items WHERE list_id = ? AND id = ?").bind(listId, c.id),
  },
  clearDone: {
    problem: () => null,
    statement: (db, listId) => db.prepare("DELETE FROM items WHERE list_id = ? AND done = 1").bind(listId),
  },
};

function changeProblem(change) {
  if (change === null || typeof change !== "object" || !Object.hasOwn(CHANGES, change.type)) {
    return `each change needs a type: ${Object.keys(CHANGES).join(", ")}`;
  }
  return CHANGES[change.type].problem(change);
}

async function roomFor(db, listId, changes) {
  const adds = changes.filter((c) => c.type === "add").length;
  if (!adds) return true;
  const { count } = await db.prepare("SELECT COUNT(*) AS count FROM items WHERE list_id = ?").bind(listId).first();
  return count + adds <= LIST_ITEM_LIMIT;
}

/** Applies a page's queued changes to the person's list, all together. */
export async function applyChanges(db, kv, username, changes) {
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_CHANGES) {
    return fail(400, `Send { changes: [...] } with 1 to ${MAX_CHANGES} changes.`);
  }
  const problem = changes.map(changeProblem).find(Boolean);
  if (problem) return fail(400, `Can't save: ${problem}.`);
  const { listId } = await ensureMembership(db, kv, username);
  if (!(await roomFor(db, listId, changes))) return fail(400, `Lists can hold ${LIST_ITEM_LIMIT} items.`);
  await db.batch([...changes.map((c) => CHANGES[c.type].statement(db, listId, c)), bumpVersion(db, listId)]);
  return ok();
}

// ---------- sharing ----------
export async function invite(db, kv, username, invitee) {
  const name = normalizeUsername(invitee);
  if (!name) return fail(400, "Enter the username of the person to invite.");
  if (name === username) return fail(400, "That's your own username.");
  const { listId, role } = await ensureMembership(db, kv, username);
  if (role !== "owner") return fail(403, OWNER_ONLY);
  if (!(await accountExists(kv, name))) {
    return fail(404, `There's no account called ${name}. Ask them to create one first, then invite them.`);
  }
  const already = await db.prepare("SELECT 1 FROM members WHERE list_id = ? AND username = ?").bind(listId, name).first();
  if (already) return fail(409, `${name} already shares this list.`);
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO invitations (list_id, username, invited_by, created) VALUES (?, ?, ?, ?)")
      .bind(listId, name, username, now()),
    bumpVersion(db, listId),
  ]);
  return ok();
}

/** The owner removes a member or cancels an invitation; a member names themselves to leave. */
export async function removeFromList(db, kv, username, target) {
  const name = normalizeUsername(target);
  const { listId, role } = await ensureMembership(db, kv, username);
  if (name === username) {
    if (role === "owner") return fail(400, "You own this list, so you can't leave it. Remove the others instead.");
    await db.batch([
      db.prepare("DELETE FROM members WHERE list_id = ? AND username = ?").bind(listId, username),
      bumpVersion(db, listId),
    ]);
    return ok();
  }
  if (role !== "owner") return fail(403, OWNER_ONLY);
  const [invitation, member] = await db.batch([
    db.prepare("DELETE FROM invitations WHERE list_id = ? AND username = ?").bind(listId, name),
    db.prepare("DELETE FROM members WHERE list_id = ? AND username = ? AND role = 'member'").bind(listId, name),
    bumpVersion(db, listId),
  ]);
  if (invitation.meta.changes + member.meta.changes === 0) return fail(404, `${name} isn't on this list.`);
  return ok();
}

/** What leaving the current list takes: an owner's own list moves into the new one; a member just leaves. */
async function leaveForNewList(db, current, username, newListId) {
  if (current.role === "member") {
    return [db.prepare("DELETE FROM members WHERE username = ?").bind(username), bumpVersion(db, current.listId)];
  }
  const { last } = await db.prepare("SELECT COALESCE(MAX(position), 0) AS last FROM items WHERE list_id = ?")
    .bind(newListId).first();
  return [
    db.prepare(`INSERT OR IGNORE INTO items (list_id, id, text, store, price, detail, done, position)
        SELECT ?1, id, text, store, price, detail, done, position + ?2 FROM items WHERE list_id = ?3`)
      .bind(newListId, last, current.listId),
    ...deleteList(db, current.listId),
  ];
}

/** Joins or declines an invitation. Joining brings the person's own items along. */
export async function answerInvitation(db, kv, username, { listId, accept } = {}) {
  if (typeof listId !== "string" || typeof accept !== "boolean") {
    return fail(400, "Expected { listId, accept: true or false }.");
  }
  const open = await db.prepare("SELECT 1 FROM invitations WHERE list_id = ? AND username = ?").bind(listId, username).first();
  if (!open) return fail(404, "That invitation is no longer open.");
  const close = [
    db.prepare("DELETE FROM invitations WHERE list_id = ? AND username = ?").bind(listId, username),
    bumpVersion(db, listId),
  ];
  if (!accept) {
    await db.batch(close);
    return ok();
  }

  const current = await ensureMembership(db, kv, username);
  if (current.listId === listId) {
    await db.batch(close); // already on that list: nothing to move
    return ok();
  }
  if (current.role === "owner" && (await otherMembers(db, current.listId, username)) > 0) {
    return fail(409, "You already share your own list with others. Remove them first, then join.");
  }
  await db.batch([
    ...(await leaveForNewList(db, current, username, listId)),
    db.prepare("INSERT INTO members (list_id, username, role) VALUES (?, ?, 'member')").bind(listId, username),
    ...close,
  ]);
  return ok();
}
