// The app bar's account button and the sign-in / create-account dialog, including the one-time
// step after a first "Continue with Google" (functions/api/auth/google/ sends people back to
// /?google=<outcome>). Accounts are invite-only: creating one needs the invite code
// (INVITE_CODE secret on Cloudflare), with a password or with Google.
(() => {
  "use strict";

  const user = window.userState;
  const dialog = document.getElementById("account-dialog");
  const button = document.getElementById("account-btn");
  const label = document.getElementById("account-label");
  const message = document.getElementById("account-message");
  const views = {
    signin: document.getElementById("signin-form"),
    signup: document.getElementById("signup-form"),
    signedIn: document.getElementById("signed-in"),
    googleFinish: document.getElementById("google-finish"),
  };
  const googleForms = {
    create: document.getElementById("google-create-form"),
    link: document.getElementById("google-link-form"),
  };

  // What to tell people when a Google sign-in comes back without signing them in.
  const GOOGLE_PROBLEMS = {
    cancelled: "Google sign-in was cancelled.",
    expired: "That Google sign-in took too long or was opened in another browser. Please try again.",
    failed: "Google sign-in didn't work. Please try again.",
    unavailable: "Google sign-in isn't set up on this site yet.",
  };

  function say(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("bad", isError);
  }

  function showView(name) {
    for (const [key, view] of Object.entries(views)) view.hidden = key !== name;
    say("");
  }

  function show() {
    const name = user.username;
    label.textContent = name || "Sign in";
    button.title = name ? `Signed in as ${name}` : "Sign in to save your list on every device";
    document.getElementById("signed-in-name").textContent = name || "";
  }

  // The account API only exists on the Cloudflare site, not on a plain local server.
  function friendly(error) {
    return /HTTP 40[45]/.test(error.message)
      ? "Accounts only work on the Cloudflare site." : error.message;
  }

  async function submit(form, action) {
    const submitButton = form.querySelector("button[type=submit]");
    submitButton.disabled = true;
    say("One moment…");
    try {
      await action(new FormData(form));
      form.reset();
      dialog.close();
    } catch (e) {
      say(friendly(e), true);
    } finally {
      submitButton.disabled = false;
    }
  }

  googleForms.create.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(googleForms.create, (f) =>
      user.finishGoogle({ mode: "create", username: f.get("username"), invite: f.get("invite") }));
  });
  googleForms.link.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(googleForms.link, (f) =>
      user.finishGoogle({ mode: "link", username: f.get("username"), password: f.get("password") }));
  });

  views.signin.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(views.signin, (f) => user.signIn(f.get("username"), f.get("password")));
  });
  views.signup.addEventListener("submit", (e) => {
    e.preventDefault();
    submit(views.signup, (f) => user.signUp(f.get("username"), f.get("password"), f.get("invite")));
  });
  document.getElementById("sign-out").addEventListener("click", async () => {
    await user.signOut();
    dialog.close();
  });
  document.getElementById("to-signup").addEventListener("click", () => showView("signup"));
  document.getElementById("to-signin").addEventListener("click", () => showView("signin"));
  dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());

  button.addEventListener("click", () => {
    showView(user.username ? "signedIn" : "signin");
    dialog.showModal();
  });

  async function showGoogleFinish() {
    showView("googleFinish");
    dialog.showModal();
    try {
      const { email, suggestion } = await user.googleSignUpInfo();
      document.getElementById("google-email").textContent = email;
      document.getElementById("google-username").value = suggestion;
    } catch (e) {
      showView("signin");
      say(friendly(e), true);
    }
  }

  /** Acts on the /?google=<outcome> a Google sign-in returns with, then removes it from the address. */
  function handleGoogleOutcome() {
    const url = new URL(location.href);
    const outcome = url.searchParams.get("google");
    if (!outcome) return;
    url.searchParams.delete("google");
    history.replaceState(null, "", url);
    if (outcome === "finish") {
      showGoogleFinish();
    } else if (Object.hasOwn(GOOGLE_PROBLEMS, outcome)) {
      showView("signin");
      dialog.showModal();
      say(GOOGLE_PROBLEMS[outcome], true);
    }
  }

  user.subscribe(show);
  show();
  user.restore();
  handleGoogleOutcome();
})();
