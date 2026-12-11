/**
 * Lightweight username + password authentication module.
 * Uses the local Python/SQLite backend (/api/auth/*) when served over HTTP,
 * and falls back cleanly to per-browser localStorage accounts on file:// or static hosts.
 */

(function (BiteMap) {
  "use strict";

  const LOCAL_USERS_KEY = "bitemap.users";
  const LOCAL_SESSION_KEY = "bitemap.session";
  const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,30}$/;

  let backendMode = null; // "sqlite" | "local"
  let currentUser = null;

  function generateId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
      }
    } catch {
      // Fall through to timestamp/random fallback
    }
    return "user-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  async function sha256Hex(text) {
    try {
      if (window.crypto && window.crypto.subtle) {
        const data = new TextEncoder().encode(text);
        const digest = await window.crypto.subtle.digest("SHA-256", data);
        return Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      }
    } catch {
      // Fallback below for file:// or non-secure contexts
    }
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function readLocalUsers() {
    try {
      const raw = window.localStorage.getItem(LOCAL_USERS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalUsers(users) {
    try {
      window.localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
    } catch {
      // Ignore if localStorage is blocked
    }
  }

  async function ensureLocalDemoUser() {
    const users = readLocalUsers();
    if (!users.some((u) => u.usernameLower === "demo")) {
      const salt = "bitemap-demo-salt";
      const passwordHash = await sha256Hex(`${salt}:demo1234`);
      const now = new Date().toISOString();
      users.push({
        id: "demo-user-id",
        username: "demo",
        usernameLower: "demo",
        salt,
        passwordHash,
        createdAt: now,
      });
      writeLocalUsers(users);

      try {
        const demoMealsKey = "bitemap.meals.demo-user-id";
        if (!window.localStorage.getItem(demoMealsKey) && BiteMap.storage) {
          const seeded = BiteMap.storage.getSampleMeals().map((meal, idx) => ({
            id: `demo-meal-${idx + 1}`,
            ...meal,
          }));
          window.localStorage.setItem(demoMealsKey, JSON.stringify(seeded));
        }
      } catch {
        // Ignore if localStorage is blocked
      }
    }
  }

  async function detectBackendMode() {
    if (backendMode) return backendMode;

    // When opened directly via file://, skip /api/health fetch to avoid console errors
    if (window.location.protocol === "file:") {
      backendMode = "local";
      await ensureLocalDemoUser();
      return backendMode;
    }

    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data && data.mode === "sqlite") {
          backendMode = "sqlite";
          return backendMode;
        }
      }
    } catch {
      // Fall back to localStorage auth
    }

    backendMode = "local";
    await ensureLocalDemoUser();
    return backendMode;
  }

  function getBackendMode() {
    return backendMode || "local";
  }

  function getActiveUser() {
    return currentUser;
  }

  async function fetchCurrentUser() {
    const mode = await detectBackendMode();
    if (mode === "sqlite") {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        currentUser = null;
        return null;
      }
      const data = await res.json();
      currentUser = data.user || null;
      return currentUser;
    }

    try {
      const rawSession = window.localStorage.getItem(LOCAL_SESSION_KEY);
      if (!rawSession) {
        currentUser = null;
        return null;
      }
      const session = JSON.parse(rawSession);
      const users = readLocalUsers();
      const matched = users.find((u) => u.id === session.userId);
      currentUser = matched ? { id: matched.id, username: matched.username } : null;
      return currentUser;
    } catch {
      currentUser = null;
      return null;
    }
  }

  async function registerUser(username, password) {
    const trimmed = String(username || "").trim();
    const pw = String(password || "");

    if (!USERNAME_PATTERN.test(trimmed)) {
      throw new Error("Username must be 3–30 characters (letters, numbers, _ or -).");
    }
    if (pw.length < 4 || pw.length > 128) {
      throw new Error("Password must be at least 4 characters.");
    }

    const mode = await detectBackendMode();
    if (mode === "sqlite") {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: trimmed, password: pw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Unable to create account.");
      }
      currentUser = data.user;
      return currentUser;
    }

    const users = readLocalUsers();
    const lower = trimmed.toLowerCase();
    if (users.some((u) => u.usernameLower === lower)) {
      throw new Error("That username is already taken.");
    }

    const salt = generateId();
    const passwordHash = await sha256Hex(`${salt}:${pw}`);
    const userRecord = {
      id: generateId(),
      username: trimmed,
      usernameLower: lower,
      salt,
      passwordHash,
      createdAt: new Date().toISOString(),
    };
    users.push(userRecord);
    writeLocalUsers(users);
    try {
      window.localStorage.setItem(
        LOCAL_SESSION_KEY,
        JSON.stringify({ userId: userRecord.id, username: userRecord.username })
      );
    } catch {
      // Ignore if localStorage is blocked
    }
    currentUser = { id: userRecord.id, username: userRecord.username };
    return currentUser;
  }

  async function loginUser(username, password) {
    const trimmed = String(username || "").trim();
    const pw = String(password || "");

    if (!trimmed || !pw) {
      throw new Error("Please enter both username and password.");
    }

    const mode = await detectBackendMode();
    if (mode === "sqlite") {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: trimmed, password: pw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Invalid username or password.");
      }
      currentUser = data.user;
      return currentUser;
    }

    const users = readLocalUsers();
    const found = users.find((u) => u.usernameLower === trimmed.toLowerCase());
    if (!found) {
      throw new Error("Invalid username or password.");
    }
    const actualHash = await sha256Hex(`${found.salt}:${pw}`);
    if (actualHash !== found.passwordHash) {
      throw new Error("Invalid username or password.");
    }
    try {
      window.localStorage.setItem(
        LOCAL_SESSION_KEY,
        JSON.stringify({ userId: found.id, username: found.username })
      );
    } catch {
      // Ignore if localStorage is blocked
    }
    currentUser = { id: found.id, username: found.username };
    return currentUser;
  }

  async function logoutUser() {
    const mode = await detectBackendMode();
    if (mode === "sqlite") {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    } else {
      try {
        window.localStorage.removeItem(LOCAL_SESSION_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    currentUser = null;
  }

  function createAuthModalController({ onAuthenticated }) {
    const gateEl = document.getElementById("auth-gate");
    const tabSigninEl = document.getElementById("tab-signin");
    const tabSignupEl = document.getElementById("tab-signup");
    const formEl = document.getElementById("auth-form");
    const usernameInput = document.getElementById("auth-username");
    const usernameHintEl = document.getElementById("auth-username-hint");
    const passwordInput = document.getElementById("auth-password");
    const passwordToggleBtn = document.getElementById("auth-password-toggle");
    const confirmGroupEl = document.getElementById("auth-confirm-group");
    const confirmInput = document.getElementById("auth-password-confirm");
    const errorEl = document.getElementById("auth-error");
    const submitBtn = document.getElementById("auth-submit-btn");
    const demoBtn = document.getElementById("demo-login-btn");

    let mode = "signin"; // "signin" | "signup"
    let isBusy = false;

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    }

    function clearError() {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }

    function setMode(nextMode) {
      mode = nextMode;
      const isSignup = mode === "signup";
      tabSigninEl.classList.toggle("is-active", !isSignup);
      tabSigninEl.setAttribute("aria-selected", !isSignup ? "true" : "false");
      tabSignupEl.classList.toggle("is-active", isSignup);
      tabSignupEl.setAttribute("aria-selected", isSignup ? "true" : "false");

      confirmGroupEl.hidden = !isSignup;
      usernameHintEl.hidden = !isSignup;
      passwordInput.setAttribute("autocomplete", isSignup ? "new-password" : "current-password");
      submitBtn.textContent = isSignup ? "Create Account" : "Sign In";
      clearError();
    }

    function setBusy(busy) {
      isBusy = busy;
      submitBtn.disabled = busy;
      demoBtn.disabled = busy;
      submitBtn.textContent = busy
        ? mode === "signup"
          ? "Creating Account..."
          : "Signing In..."
        : mode === "signup"
        ? "Create Account"
        : "Sign In";
    }

    function open(initialMode = "signin") {
      formEl.reset();
      passwordInput.type = "password";
      passwordToggleBtn.textContent = "Show";
      passwordToggleBtn.setAttribute("aria-label", "Show password");
      setMode(initialMode);
      gateEl.hidden = false;
      window.requestAnimationFrame(() => {
        usernameInput.focus();
      });
    }

    function close() {
      gateEl.hidden = true;
      clearError();
    }

    tabSigninEl.addEventListener("click", () => {
      if (!isBusy) setMode("signin");
    });

    tabSignupEl.addEventListener("click", () => {
      if (!isBusy) setMode("signup");
    });

    passwordToggleBtn.addEventListener("click", () => {
      const showing = passwordInput.type === "text";
      passwordInput.type = showing ? "password" : "text";
      passwordToggleBtn.textContent = showing ? "Show" : "Hide";
      passwordToggleBtn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });

    [usernameInput, passwordInput, confirmInput].forEach((el) => {
      el.addEventListener("input", clearError);
    });

    formEl.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (isBusy) return;

      const username = usernameInput.value.trim();
      const password = passwordInput.value;

      if (mode === "signup") {
        if (!USERNAME_PATTERN.test(username)) {
          showError("Username must be 3–30 characters (letters, numbers, _ or -).");
          usernameInput.focus();
          return;
        }
        if (password.length < 4) {
          showError("Password must be at least 4 characters.");
          passwordInput.focus();
          return;
        }
        if (password !== confirmInput.value) {
          showError("Passwords do not match.");
          confirmInput.focus();
          return;
        }
      } else if (!username || !password) {
        showError("Please enter both username and password.");
        if (!username) usernameInput.focus();
        else passwordInput.focus();
        return;
      }

      setBusy(true);
      try {
        const user =
          mode === "signup"
            ? await registerUser(username, password)
            : await loginUser(username, password);
        close();
        await onAuthenticated(user);
      } catch (err) {
        showError(err && err.message ? err.message : "Authentication failed.");
      } finally {
        setBusy(false);
      }
    });

    demoBtn.addEventListener("click", async () => {
      if (isBusy) return;
      setBusy(true);
      clearError();
      try {
        const user = await loginUser("demo", "demo1234");
        close();
        await onAuthenticated(user);
      } catch (err) {
        showError(err && err.message ? err.message : "Unable to sign in to demo account.");
      } finally {
        setBusy(false);
      }
    });

    return { open, close };
  }

  BiteMap.auth = {
    detectBackendMode,
    getBackendMode,
    getActiveUser,
    fetchCurrentUser,
    registerUser,
    loginUser,
    logoutUser,
    createAuthModalController,
  };
})((window.BiteMap = window.BiteMap || {}));
