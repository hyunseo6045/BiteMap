/**
 * Per-user meal persistence interface.
 * Uses the SQLite backend (/api/meals/*) when server.py is running,
 * and falls back to per-user localStorage namespaces on file:// or static hosts.
 */

(function (BiteMap) {
  "use strict";

  const { getActiveUser, getBackendMode } = BiteMap.auth;
  const STORAGE_KEY_PREFIX = "bitemap.meals.";

  const memoryFallbackByUser = new Map();
  let storageChecked = false;
  let storageAvailable = true;
  let startupWarning = null;

  function generateId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
      }
    } catch {
      // Fall through to timestamp/random fallback
    }
    return "meal-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function getLocalKey() {
    const user = getActiveUser();
    const suffix = user ? user.id : "anonymous";
    return `${STORAGE_KEY_PREFIX}${suffix}`;
  }

  function checkStorageHealth() {
    if (storageChecked) {
      return { available: storageAvailable, warning: startupWarning };
    }
    storageChecked = true;

    try {
      const testKey = "__bitemap_test__";
      window.localStorage.setItem(testKey, "1");
      window.localStorage.removeItem(testKey);
      storageAvailable = true;
    } catch {
      storageAvailable = false;
      startupWarning =
        "Local storage is unavailable (private mode or blocked). Changes are kept in memory only — use Data → Export as JSON to back up.";
    }

    return { available: storageAvailable, warning: startupWarning };
  }

  function readLocalMeals() {
    const key = getLocalKey();
    const { available } = checkStorageHealth();
    if (!available) {
      return [...(memoryFallbackByUser.get(key) || [])];
    }

    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error("Stored meals payload is not an array.");
      }
      return parsed;
    } catch {
      try {
        window.localStorage.setItem(`${key}.corrupt_${Date.now()}`, raw);
        window.localStorage.removeItem(key);
      } catch {
        // Ignore secondary backup errors
      }
      startupWarning =
        "Saved meal data was corrupted and has been reset to keep the app running. The raw backup was preserved in localStorage.";
      return [];
    }
  }

  function writeLocalMeals(meals) {
    const key = getLocalKey();
    const { available } = checkStorageHealth();
    if (!available) {
      memoryFallbackByUser.set(key, [...meals]);
      return;
    }

    try {
      window.localStorage.setItem(key, JSON.stringify(meals));
    } catch (err) {
      if (err && (err.name === "QuotaExceededError" || err.code === 22)) {
        throw new Error(
          "Browser storage quota exceeded. Export your meals as JSON and clear older entries."
        );
      }
      throw new Error("Unable to save meal data to localStorage.");
    }
  }

  function sortMealsDesc(meals) {
    return [...meals].sort((a, b) => {
      const dateCmp = String(b.eaten_at || "").localeCompare(String(a.eaten_at || ""));
      if (dateCmp !== 0) return dateCmp;
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
  }

  function normalizeMealInput(data) {
    return {
      name: String(data.name || "").trim(),
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      rating: Number(data.rating),
      companion:
        data.companion && String(data.companion).trim() ? String(data.companion).trim() : null,
      notes: data.notes && String(data.notes).trim() ? String(data.notes).trim() : null,
      eaten_at: String(data.eaten_at || "").trim(),
    };
  }

  async function apiRequest(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload.error || `Request failed (${res.status}).`);
    }
    return payload;
  }

  function getStorageStatus() {
    if (getBackendMode() === "sqlite") {
      return { available: true, warning: null };
    }
    checkStorageHealth();
    return { available: storageAvailable, warning: startupWarning };
  }

  async function listMeals() {
    if (getBackendMode() === "sqlite") {
      const data = await apiRequest("/api/meals", { method: "GET" });
      return sortMealsDesc(data.meals || []);
    }
    return sortMealsDesc(readLocalMeals());
  }

  async function createMeal(data) {
    const normalized = normalizeMealInput(data);

    if (getBackendMode() === "sqlite") {
      const payload = { ...normalized };
      if (data.id) payload.id = data.id;
      if (data.created_at) payload.created_at = data.created_at;
      const res = await apiRequest("/api/meals", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return res.meal;
    }

    const meals = readLocalMeals();
    const now = new Date().toISOString();
    const id = data.id || generateId();
    const existing = meals.find((m) => m.id === id);
    if (existing) {
      return existing;
    }

    const newMeal = {
      id,
      ...normalized,
      created_at: data.created_at || now,
      updated_at: now,
    };

    meals.push(newMeal);
    writeLocalMeals(meals);
    return newMeal;
  }

  async function updateMeal(id, data) {
    const normalized = normalizeMealInput(data);

    if (getBackendMode() === "sqlite") {
      const res = await apiRequest(`/api/meals/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify(normalized),
      });
      return res.meal;
    }

    const meals = readLocalMeals();
    const index = meals.findIndex((m) => m.id === id);
    if (index === -1) {
      throw new Error("Meal record could not be found.");
    }

    const updated = {
      ...meals[index],
      ...normalized,
      updated_at: new Date().toISOString(),
    };

    meals[index] = updated;
    writeLocalMeals(meals);
    return updated;
  }

  async function deleteMeal(id) {
    if (getBackendMode() === "sqlite") {
      await apiRequest(`/api/meals/${encodeURIComponent(id)}`, { method: "DELETE" });
      return;
    }

    const meals = readLocalMeals();
    writeLocalMeals(meals.filter((m) => m.id !== id));
  }

  async function restoreMeal(meal) {
    if (getBackendMode() === "sqlite") {
      return createMeal(meal);
    }

    const meals = readLocalMeals();
    if (!meals.some((m) => m.id === meal.id)) {
      meals.push(meal);
      writeLocalMeals(meals);
    }
    return meal;
  }

  async function clearAllMeals() {
    if (getBackendMode() === "sqlite") {
      await apiRequest("/api/meals", { method: "DELETE" });
      return;
    }
    writeLocalMeals([]);
  }

  async function replaceOrMergeImportedMeals(records) {
    if (!Array.isArray(records)) {
      throw new Error("Imported JSON must be an array of meal records.");
    }

    if (getBackendMode() === "sqlite") {
      return apiRequest("/api/meals/import", {
        method: "POST",
        body: JSON.stringify({ meals: records }),
      });
    }

    const valid = records.filter(
      (item) =>
        item &&
        typeof item.name === "string" &&
        item.name.trim().length > 0 &&
        Number.isFinite(Number(item.latitude)) &&
        Number.isFinite(Number(item.longitude)) &&
        Number.isInteger(Number(item.rating)) &&
        Number(item.rating) >= 1 &&
        Number(item.rating) <= 5
    );

    if (valid.length === 0 && records.length > 0) {
      throw new Error("No valid meal records were found in the selected JSON file.");
    }

    const existing = readLocalMeals();
    const byId = new Map(existing.map((m) => [m.id, m]));
    const now = new Date().toISOString();

    for (const item of valid) {
      const id = item.id || generateId();
      byId.set(id, {
        id,
        name: item.name.trim().slice(0, 100),
        latitude: Number(item.latitude),
        longitude: Number(item.longitude),
        rating: Number(item.rating),
        companion: item.companion ? String(item.companion).trim().slice(0, 100) : null,
        notes: item.notes ? String(item.notes).trim().slice(0, 500) : null,
        eaten_at: item.eaten_at || now.slice(0, 10),
        created_at: item.created_at || now,
        updated_at: item.updated_at || now,
      });
    }

    const merged = sortMealsDesc(Array.from(byId.values()));
    writeLocalMeals(merged);
    return { addedOrUpdated: valid.length, total: merged.length };
  }

  function getSampleMeals() {
    const now = new Date().toISOString();
    return [
      {
        name: "Ramen Ichiban",
        latitude: 37.5665,
        longitude: 126.978,
        rating: 5,
        companion: "Jisoo",
        notes: "Rich tonkotsu broth, long line, worth every minute.",
        eaten_at: "2026-11-20",
        created_at: now,
        updated_at: now,
      },
      {
        name: "Seochon Bakery & Espresso",
        latitude: 37.5796,
        longitude: 126.9712,
        rating: 4,
        companion: "Alex",
        notes: "Flaky cardamom bun and bright pour-over. Cozy window seat.",
        eaten_at: "2026-11-24",
        created_at: now,
        updated_at: now,
      },
      {
        name: "Euljiro Alley Tacos",
        latitude: 37.5662,
        longitude: 126.9918,
        rating: 4,
        companion: "Minho, Clara",
        notes: "Great birria tacos; slightly loud on Friday night.",
        eaten_at: "2026-11-27",
        created_at: now,
        updated_at: now,
      },
      {
        name: "Station Quick Noodles",
        latitude: 37.5547,
        longitude: 126.9707,
        rating: 2,
        companion: "Solo",
        notes: "Convenient before the train, but broth tasted overly salty.",
        eaten_at: "2026-11-29",
        created_at: now,
        updated_at: now,
      },
      {
        name: "Gwangjang Dumpling Stall",
        latitude: 37.5701,
        longitude: 126.9996,
        rating: 5,
        companion: "Jisoo",
        notes: "Steaming kimchi mandu right off the steamer. Unbeatable value.",
        eaten_at: "2026-12-01",
        created_at: now,
        updated_at: now,
      },
      {
        name: "Gwangjang Bindaetteok Corner",
        latitude: 37.5701,
        longitude: 126.9996,
        rating: 3,
        companion: "Jisoo",
        notes: "Crispy mung bean pancake—fun atmosphere, a bit oily.",
        eaten_at: "2026-12-01",
        created_at: now,
        updated_at: now,
      },
    ];
  }

  BiteMap.storage = {
    getStorageStatus,
    listMeals,
    createMeal,
    updateMeal,
    deleteMeal,
    restoreMeal,
    clearAllMeals,
    replaceOrMergeImportedMeals,
    getSampleMeals,
  };
})((window.BiteMap = window.BiteMap || {}));
