// The account dialog's "Share your list" panel: who is on the household list, invitations both
// ways, and inviting someone by username (the list's owner only). Joining someone's list brings
// your own items along. The list itself is kept in sync by shared-list.js.
(() => {
  "use strict";

  const user = window.userState;
  const panel = document.getElementById("share-panel");
  const invitations = document.getElementById("share-invitations");
  const people = document.getElementById("share-people");
  const form = document.getElementById("share-form");
  const message = document.getElementById("share-message");

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function button(label, cls, onClick) {
    const b = el("button", `btn ${cls}`, label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function say(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("bad", isError);
  }

  /** Runs a sharing action with the panel's buttons disabled, then says how it went. */
  async function run(action, done) {
    const controls = panel.querySelectorAll("button, input");
    controls.forEach((c) => { c.disabled = true; });
    say("One moment…");
    try {
      await action();
      say(done);
    } catch (e) {
      say(e.message, true);
    } finally {
      controls.forEach((c) => { c.disabled = false; });
    }
  }

  function invitationCard({ listId, invitedBy }) {
    const card = el("div", "share-invite");
    card.append(el("p", null, `${invitedBy} invited you to share their list. Your items will move to it.`));
    const actions = el("div", "share-actions");
    actions.append(
      button("Join", "filled", () => run(() => user.answerInvitation(listId, true), `You now share ${invitedBy}'s list.`)),
      button("Decline", "text", () => run(() => user.answerInvitation(listId, false), "Invitation declined.")),
    );
    card.append(actions);
    return card;
  }

  function personRow(label, action) {
    const li = el("li", "share-person");
    li.append(el("span", "who", label));
    if (action) li.append(action);
    return li;
  }

  function memberRow({ username, role }, household) {
    const isMe = username === user.username;
    const label = `${username}${isMe ? " (you)" : ""}${role === "owner" ? " · owner" : ""}`;
    if (isMe && role === "member") {
      return personRow(label, button("Leave", "text", () =>
        run(() => user.removeMember(username), "You left the list. You have a list of your own again.")));
    }
    if (household.role === "owner" && role === "member") {
      return personRow(label, button("Remove", "text", () =>
        run(() => user.removeMember(username), `${username} no longer shares your list.`)));
    }
    return personRow(label);
  }

  function invitedRow(username, household) {
    const cancel = household.role === "owner"
      ? button("Cancel", "text", () => run(() => user.removeMember(username), `Invitation to ${username} cancelled.`))
      : null;
    return personRow(`${username} · invited`, cancel);
  }

  function render() {
    const household = user.household;
    panel.hidden = !household;
    if (!household) return;
    invitations.replaceChildren(...household.invitations.map(invitationCard));
    people.replaceChildren(
      ...household.members.map((m) => memberRow(m, household)),
      ...household.invited.map((name) => invitedRow(name, household)),
    );
    form.hidden = household.role !== "owner";
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = form.elements.username.value.trim();
    run(async () => {
      await user.invite(name);
      form.reset();
    }, `Invited ${name}. They can join from their grocery list or account.`);
  });

  user.subscribe(render);
  render();
})();
