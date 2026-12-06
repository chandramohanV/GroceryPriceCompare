// The grocery list panel: offers added from the cards plus your own items, grouped per store.
// Ticking off the last item of a shop sets off confetti (confetti.js).
(() => {
  "use strict";

  const STORE_NAMES = window.STORE_NAMES;
  const OWN_ITEMS = "Any shop"; // same wording as the shop picker's "no shop" option
  const user = window.userState;
  const dialog = document.getElementById("list-dialog");
  const items = document.getElementById("list-items");
  const count = document.getElementById("list-count");
  const eur = (n) => "€" + n.toFixed(2).replace(".", ",");

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // The heading an item is listed under: its shop's name, or "Any shop".
  const shopOf = (item) => STORE_NAMES[item.store] || OWN_ITEMS;

  function groupByStore(list) {
    const groups = new Map();
    for (const item of list) {
      const shop = shopOf(item);
      if (!groups.has(shop)) groups.set(shop, []);
      groups.get(shop).push(item);
    }
    return groups;
  }

  const isShopDone = (list, shop) => list.every((i) => shopOf(i) !== shop || i.done);

  function sayDone(text) {
    const message = document.getElementById("list-message");
    message.textContent = text;
    message.classList.remove("bad");
  }

  // Confetti in the shop's own colour when its last item is ticked off, from where the tick was.
  function celebrateIfShopDone(item, from) {
    const shop = shopOf(item);
    if (!isShopDone(user.list, shop)) return;
    const shopColor = STORE_NAMES[item.store] ? `var(--${item.store})` : "var(--md-primary)";
    window.confetti.burst(from, [shopColor, "var(--md-primary)", "var(--lime, #bef264)", "#f4b400"]);
    sayDone(shop === OWN_ITEMS ? "Everything for any shop is ticked off." : `Everything from ${shop} is ticked off.`);
  }

  function itemRow(item) {
    const li = el("li", "list-item" + (item.done ? " done" : ""));
    const check = el("label", "list-check");
    const box = el("input");
    box.type = "checkbox";
    box.checked = item.done;
    box.addEventListener("change", () => {
      const from = box.getBoundingClientRect(); // ticking redraws the list, so measure first
      user.toggleItem(item.id);
      if (box.checked) celebrateIfShopDone(item, from);
    });
    check.append(box, el("span", "list-text", item.text));
    if (item.detail) check.append(el("span", "small", item.detail));
    li.append(check);
    li.append(el("span", "list-price", item.price != null ? eur(item.price) : ""));
    const remove = el("button", "icon-btn");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${item.text}`);
    remove.title = "Remove";
    const removeIcon = el("span", "material-symbols-outlined", "close");
    removeIcon.setAttribute("aria-hidden", "true");
    remove.append(removeIcon);
    remove.addEventListener("click", () => user.removeItem(item.id));
    li.append(remove);
    return li;
  }

  function renderItems(list) {
    items.textContent = "";
    for (const [store, storeItems] of groupByStore(list)) {
      const section = el("li", "list-group");
      section.append(el("h3", null, store));
      const ul = el("ul");
      storeItems.forEach((item) => ul.append(itemRow(item)));
      section.append(ul);
      items.append(section);
    }
    document.getElementById("list-empty").hidden = list.length > 0;
  }

  // Shows what's still to buy: prices are per pack and only known for offers.
  function renderTotal(list) {
    const toBuy = list.filter((i) => !i.done && i.price != null);
    const total = toBuy.reduce((sum, i) => sum + i.price, 0);
    document.getElementById("list-total").textContent =
      toBuy.length ? `Still to buy: about ${eur(total)} for ${toBuy.length} offer(s)` : "";
  }

  // Where the list lives, who shares it, and any invitation waiting for an answer.
  function whereSaved() {
    const household = user.household;
    if (!user.username) return "Kept in this browser only. Sign in to save it and share it with your household.";
    if (household?.invitations.length) {
      return `${household.invitations[0].invitedBy} invited you to share their list. Press Share to answer.`;
    }
    const others = (household?.members || []).map((m) => m.username).filter((name) => name !== user.username);
    if (others.length) return `Shared with ${others.join(", ")}. Everyone's changes show up within a few seconds.`;
    return `Saved to your account (${user.username}), on every device you sign in on.`;
  }

  function renderWhereSaved() {
    document.getElementById("list-saved").textContent = whereSaved();
  }

  function show({ saveError } = {}) {
    const list = user.list;
    const open = list.filter((i) => !i.done).length;
    count.textContent = open;
    count.hidden = open === 0;
    renderItems(list);
    renderTotal(list);
    renderWhereSaved();
    const message = document.getElementById("list-message");
    message.textContent = saveError ? `Couldn't save: ${saveError}` : "";
    message.classList.toggle("bad", Boolean(saveError));
  }

  function fillShopPicker(select) {
    for (const [store, name] of Object.entries(STORE_NAMES)) {
      const option = el("option", null, name);
      option.value = store;
      select.append(option);
    }
  }

  const addForm = document.getElementById("list-add");
  fillShopPicker(addForm.elements.store);
  addForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = addForm.elements.text; // not "item": forms already have an item() method
    const text = input.value.trim();
    if (!text) return;
    // The shop stays selected, so several items for one shop can be added in a row.
    const store = addForm.elements.store.value || undefined;
    user.addItem({ id: `own:${Date.now()}`, text, store });
    input.value = "";
    input.focus();
  });
  document.getElementById("list-clear").addEventListener("click", () => user.clearDone());
  // Sharing is managed in the account dialog (share.js); signed out, it opens on the sign-in form.
  document.getElementById("list-share").addEventListener("click", () => {
    dialog.close();
    document.getElementById("account-btn").click();
  });
  document.getElementById("list-btn").addEventListener("click", () => dialog.showModal());
  dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());

  user.subscribe(show);
  show();
})();
