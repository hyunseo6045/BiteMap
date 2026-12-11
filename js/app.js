/**
 * BiteMap Lite — Main Application Controller
 * Coordinates map, controlled form state machine, authentication,
 * storage abstraction, filtering, geolocation, modal dialogs, and toasts.
 */

(function (BiteMap) {
  "use strict";

  const { fetchCurrentUser, logoutUser, createAuthModalController } = BiteMap.auth;
  const {
    getStorageStatus,
    listMeals,
    createMeal,
    updateMeal,
    deleteMeal,
    restoreMeal,
    clearAllMeals,
    replaceOrMergeImportedMeals,
    getSampleMeals,
  } = BiteMap.storage;
  const {
    initMap,
    renderMealMarkers,
    setDraftMarker,
    clearDraftMarker,
    panToLocation,
    invalidateMapSize,
  } = BiteMap.map;
  const { createMealFormController } = BiteMap.form;
  const { createReceiptModalController } = BiteMap.receipt;

  const state = {
    user: null,
    meals: [],
    formMode: "closed", // "closed" | "add" | "edit" | "saving"
    previousFormMode: "add",
    draft: null, // { lat, lng }
    editingId: null,
    isPickingLocation: false,
    ratingFilter: "all", // "all" | 1..5
    searchQuery: "",
    error: null,
  };

  // DOM references
  const accountChipEl = document.getElementById("account-chip");
  const accountUsernameEl = document.getElementById("account-username");
  const logoutBtn = document.getElementById("logout-btn");
  const mapSectionEl = document.querySelector(".map-section");
  const mealCountBadgeEl = document.getElementById("meal-count-badge");
  const systemBannerEl = document.getElementById("system-banner");
  const systemBannerTextEl = document.getElementById("system-banner-text");
  const systemBannerCloseEl = document.getElementById("system-banner-close");
  const tileWarningEl = document.getElementById("tile-warning");

  const emptyStateEl = document.getElementById("empty-state");
  const emptyAddBtn = document.getElementById("empty-add-btn");
  const emptySamplesBtn = document.getElementById("empty-samples-btn");

  const pickBannerEl = document.getElementById("pick-banner");
  const pickBannerTextEl = document.getElementById("pick-banner-text");
  const pickLocateBtn = document.getElementById("pick-locate-btn");
  const pickCancelBtn = document.getElementById("pick-cancel-btn");

  const addMealBtn = document.getElementById("add-meal-btn");
  const locateBtn = document.getElementById("locate-btn");
  const receiptBtn = document.getElementById("receipt-btn");

  const searchInput = document.getElementById("search-input");
  const searchClearBtn = document.getElementById("search-clear-btn");
  const filterButtons = Array.from(document.querySelectorAll("[data-rating-filter]"));
  const filterEmptyPillEl = document.getElementById("filter-empty-pill");
  const resetFiltersBtn = document.getElementById("reset-filters-btn");

  // Data dropdown
  const dataMenuBtn = document.getElementById("data-menu-btn");
  const dataMenuEl = document.getElementById("data-menu");
  const exportJsonBtn = document.getElementById("export-json-btn");
  const importJsonBtn = document.getElementById("import-json-btn");
  const loadSamplesBtn = document.getElementById("load-samples-btn");
  const clearAllBtn = document.getElementById("clear-all-btn");
  const importFileInput = document.getElementById("import-file-input");

  // Confirmation modal
  const confirmBackdropEl = document.getElementById("confirm-dialog-backdrop");
  const confirmTitleEl = document.getElementById("confirm-dialog-title");
  const confirmDescEl = document.getElementById("confirm-dialog-desc");
  const confirmCancelBtn = document.getElementById("confirm-cancel-btn");
  const confirmDeleteBtn = document.getElementById("confirm-delete-btn");

  const toastContainerEl = document.getElementById("toast-container");

  let pendingConfirmAction = null;
  let confirmReturnFocusEl = null;

  function showToast(
    message,
    { isError = false, actionLabel = null, onAction = null, duration = 4000 } = {}
  ) {
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " is-error" : ""}`;

    const textSpan = document.createElement("span");
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      toast.remove();
    };

    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action";
      btn.textContent = actionLabel;
      btn.addEventListener("click", () => {
        dismiss();
        onAction();
      });
      toast.appendChild(btn);
    }

    toastContainerEl.appendChild(toast);
    window.setTimeout(dismiss, duration);
  }

  function showSystemBanner(message) {
    systemBannerTextEl.textContent = message;
    systemBannerEl.hidden = false;
  }

  systemBannerCloseEl.addEventListener("click", () => {
    systemBannerEl.hidden = true;
  });

  function getFilteredMeals() {
    const query = state.searchQuery.trim().toLowerCase();
    return state.meals.filter((meal) => {
      if (state.ratingFilter !== "all" && Number(meal.rating) !== Number(state.ratingFilter)) {
        return false;
      }
      if (!query) return true;
      const haystack = [meal.name, meal.companion || "", meal.notes || ""]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  function updateMealCountBadge() {
    const total = state.meals.length;
    mealCountBadgeEl.textContent = total === 1 ? "1 meal" : `${total} meals`;
  }

  function syncView({ fitBounds = false } = {}) {
    updateMealCountBadge();

    const filtered = getFilteredMeals();
    renderMealMarkers(
      filtered,
      {
        onEdit: (meal, triggerEl) => startEditMeal(meal, triggerEl),
        onDelete: (meal, triggerEl) => requestDeleteMeal(meal, triggerEl),
      },
      { fitBounds }
    );

    const isEmpty = Boolean(state.user) && state.meals.length === 0;
    emptyStateEl.hidden = !(
      isEmpty &&
      state.formMode === "closed" &&
      !state.isPickingLocation
    );

    const isFilteredEmpty =
      !isEmpty &&
      filtered.length === 0 &&
      (state.ratingFilter !== "all" || state.searchQuery.trim().length > 0);
    filterEmptyPillEl.hidden = !isFilteredEmpty;
  }

  const formController = createMealFormController({
    onSubmit: handleFormSubmit,
    onCancel: cancelFormOrPicking,
    onPickLocation: () => {
      enterLocationPickMode(
        state.formMode === "edit"
          ? "Tap the map to move this meal's pin."
          : "Tap anywhere on the map to move your draft pin."
      );
    },
    onUseMyLocation: () => {
      requestUserLocation(({ lat, lng }) => {
        state.draft = { lat, lng };
        formController.setCoordinates(lat, lng);
        setDraftMarker(lat, lng, handleDraftDrag);
        panToLocation(lat, lng, 16);
        showToast("Location updated to your current position.");
      });
    },
  });

  function handleDraftDrag(lat, lng) {
    state.draft = { lat, lng };
    formController.setCoordinates(lat, lng);
  }

  function enterLocationPickMode(message) {
    state.isPickingLocation = true;
    mapSectionEl.classList.add("is-picking");
    pickBannerTextEl.textContent = message;
    pickBannerEl.hidden = false;
    syncView();
  }

  function exitLocationPickMode() {
    state.isPickingLocation = false;
    mapSectionEl.classList.remove("is-picking");
    pickBannerEl.hidden = true;
  }

  function startAddMealAt(lat, lng, triggerEl = null) {
    exitLocationPickMode();
    state.formMode = "add";
    state.editingId = null;
    state.draft = { lat, lng };

    setDraftMarker(lat, lng, handleDraftDrag);
    formController.openAdd({ lat, lng, triggerEl });
    invalidateMapSize();
    syncView();
  }

  function startEditMeal(meal, triggerEl = null) {
    exitLocationPickMode();
    state.formMode = "edit";
    state.editingId = meal.id;
    state.draft = { lat: meal.latitude, lng: meal.longitude };

    setDraftMarker(meal.latitude, meal.longitude, handleDraftDrag);
    panToLocation(meal.latitude, meal.longitude, 15);
    formController.openEdit(meal, { triggerEl });
    invalidateMapSize();
    syncView();
  }

  function cancelFormOrPicking() {
    exitLocationPickMode();
    clearDraftMarker();
    state.formMode = "closed";
    state.editingId = null;
    state.draft = null;
    formController.close({ restoreFocus: true });
    invalidateMapSize();
    syncView();
  }

  async function handleFormSubmit(values) {
    const modeBeforeSaving = state.formMode;
    state.previousFormMode = modeBeforeSaving;
    state.formMode = "saving";
    formController.setSaving();

    try {
      if (modeBeforeSaving === "edit" && state.editingId) {
        const updated = await updateMeal(state.editingId, values);
        state.meals = state.meals.map((m) => (m.id === updated.id ? updated : m));
        showToast("Meal updated.");
      } else {
        const created = await createMeal(values);
        state.meals = [created, ...state.meals];
        showToast("Meal saved.");
      }

      clearDraftMarker();
      state.formMode = "closed";
      state.editingId = null;
      state.draft = null;
      formController.close({ restoreFocus: true });
      invalidateMapSize();
      syncView();
    } catch (err) {
      state.formMode = modeBeforeSaving;
      formController.restoreFromSavingError(modeBeforeSaving);
      showToast(err && err.message ? err.message : "Failed to save meal. Please try again.", {
        isError: true,
        actionLabel: "Retry",
        onAction: () => handleFormSubmit(formController.getValues()),
        duration: 6000,
      });
    }
  }

  function openConfirmDialog({ title, description, confirmLabel, onConfirm, triggerEl }) {
    confirmReturnFocusEl = triggerEl || document.activeElement;
    confirmTitleEl.textContent = title;
    confirmDescEl.textContent = description;
    confirmDeleteBtn.textContent = confirmLabel || "Delete";
    pendingConfirmAction = onConfirm;
    confirmBackdropEl.hidden = false;
    confirmCancelBtn.focus();
  }

  function closeConfirmDialog() {
    confirmBackdropEl.hidden = true;
    pendingConfirmAction = null;
    if (confirmReturnFocusEl && typeof confirmReturnFocusEl.focus === "function") {
      if (document.body.contains(confirmReturnFocusEl)) {
        confirmReturnFocusEl.focus();
      }
    }
    confirmReturnFocusEl = null;
  }

  confirmCancelBtn.addEventListener("click", closeConfirmDialog);
  confirmBackdropEl.addEventListener("click", (event) => {
    if (event.target === confirmBackdropEl) {
      closeConfirmDialog();
    }
  });

  confirmDeleteBtn.addEventListener("click", async () => {
    const action = pendingConfirmAction;
    closeConfirmDialog();
    if (action) {
      await action();
    }
  });

  function requestDeleteMeal(meal, triggerEl = null) {
    openConfirmDialog({
      title: "Delete meal?",
      description: `Are you sure you want to delete "${meal.name}" from your map?`,
      confirmLabel: "Delete",
      triggerEl,
      onConfirm: async () => {
        try {
          await deleteMeal(meal.id);
          state.meals = state.meals.filter((m) => m.id !== meal.id);

          if (state.editingId === meal.id) {
            clearDraftMarker();
            state.formMode = "closed";
            state.editingId = null;
            formController.close({ restoreFocus: false });
            invalidateMapSize();
          }

          syncView();

          showToast("Meal deleted.", {
            actionLabel: "Undo",
            duration: 5500,
            onAction: async () => {
              await restoreMeal(meal);
              state.meals = await listMeals();
              syncView();
              showToast("Meal restored.");
            },
          });
        } catch (err) {
          showToast(err && err.message ? err.message : "Unable to delete meal.", {
            isError: true,
          });
        }
      },
    });
  }

  function requestUserLocation(onSuccess) {
    if (!("geolocation" in navigator)) {
      showToast("Geolocation is not supported in this browser. Tap the map instead.", {
        isError: true,
      });
      return;
    }

    locateBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locateBtn.disabled = false;
        onSuccess({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      (err) => {
        locateBtn.disabled = false;
        const msg =
          err.code === err.PERMISSION_DENIED
            ? "Location permission denied. Tap the map to choose a spot manually."
            : "Unable to get your current location. Tap the map instead.";
        showToast(msg, { isError: false, duration: 4500 });
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      }
    );
  }

  addMealBtn.addEventListener("click", () => {
    if (state.formMode === "saving") return;
    if (state.formMode !== "closed") {
      cancelFormOrPicking();
    }
    enterLocationPickMode("Tap anywhere on the map to drop your meal pin.");
  });

  emptyAddBtn.addEventListener("click", () => {
    enterLocationPickMode("Tap anywhere on the map to log your first meal.");
  });

  locateBtn.addEventListener("click", () => {
    requestUserLocation(({ lat, lng }) => {
      panToLocation(lat, lng, 15);
      showToast("Centered on your current location.");
    });
  });

  pickLocateBtn.addEventListener("click", () => {
    requestUserLocation(({ lat, lng }) => {
      panToLocation(lat, lng, 16);
      if (state.formMode === "edit") {
        exitLocationPickMode();
        state.draft = { lat, lng };
        formController.setCoordinates(lat, lng);
        setDraftMarker(lat, lng, handleDraftDrag);
      } else {
        startAddMealAt(lat, lng, addMealBtn);
      }
    });
  });

  pickCancelBtn.addEventListener("click", () => {
    exitLocationPickMode();
    syncView();
  });

  searchInput.addEventListener("input", () => {
    state.searchQuery = searchInput.value;
    searchClearBtn.hidden = searchInput.value.length === 0;
    syncView();
  });

  searchClearBtn.addEventListener("click", () => {
    searchInput.value = "";
    state.searchQuery = "";
    searchClearBtn.hidden = true;
    searchInput.focus();
    syncView();
  });

  filterButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.ratingFilter;
      state.ratingFilter = val === "all" ? "all" : Number(val);

      filterButtons.forEach((other) => {
        const active = other === btn;
        other.classList.toggle("is-active", active);
        other.setAttribute("aria-pressed", active ? "true" : "false");
      });

      syncView();
    });
  });

  function resetFiltersState() {
    state.ratingFilter = "all";
    state.searchQuery = "";
    searchInput.value = "";
    searchClearBtn.hidden = true;
    filterButtons.forEach((btn) => {
      const active = btn.dataset.ratingFilter === "all";
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  resetFiltersBtn.addEventListener("click", () => {
    resetFiltersState();
    syncView();
  });

  function closeDataMenu() {
    dataMenuEl.hidden = true;
    dataMenuBtn.setAttribute("aria-expanded", "false");
  }

  dataMenuBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const willOpen = dataMenuEl.hidden;
    dataMenuEl.hidden = !willOpen;
    dataMenuBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });

  document.addEventListener("click", (event) => {
    if (!dataMenuEl.hidden && !dataMenuEl.contains(event.target) && event.target !== dataMenuBtn) {
      closeDataMenu();
    }
  });

  exportJsonBtn.addEventListener("click", () => {
    closeDataMenu();
    const payload = JSON.stringify(state.meals, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dateStr = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `bitemap-meals-${dateStr}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${state.meals.length} meal(s) as JSON.`);
  });

  importJsonBtn.addEventListener("click", () => {
    closeDataMenu();
    importFileInput.value = "";
    importFileInput.click();
  });

  importFileInput.addEventListener("change", async () => {
    const file = importFileInput.files && importFileInput.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { addedOrUpdated } = await replaceOrMergeImportedMeals(parsed);
      state.meals = await listMeals();
      syncView({ fitBounds: true });
      showToast(`Imported ${addedOrUpdated} meal record(s).`);
    } catch (err) {
      showToast(err && err.message ? err.message : "Failed to import JSON file.", {
        isError: true,
      });
    }
  });

  async function handleLoadSamples() {
    closeDataMenu();
    try {
      const samples = getSampleMeals();
      await replaceOrMergeImportedMeals(samples);
      state.meals = await listMeals();
      syncView({ fitBounds: true });
      if (state.meals.length > 0) {
        panToLocation(state.meals[0].latitude, state.meals[0].longitude, 13);
      }
      showToast("Sample meals loaded.");
    } catch (err) {
      showToast(err && err.message ? err.message : "Unable to load sample meals.", {
        isError: true,
      });
    }
  }

  loadSamplesBtn.addEventListener("click", handleLoadSamples);
  emptySamplesBtn.addEventListener("click", handleLoadSamples);

  clearAllBtn.addEventListener("click", () => {
    closeDataMenu();
    if (state.meals.length === 0) {
      showToast("No meals to clear.");
      return;
    }
    openConfirmDialog({
      title: "Clear all meals?",
      description: `This will permanently remove all ${state.meals.length} meal(s) from this account.`,
      confirmLabel: "Clear All",
      triggerEl: dataMenuBtn,
      onConfirm: async () => {
        await clearAllMeals();
        state.meals = [];
        if (state.formMode !== "closed") {
          cancelFormOrPicking();
        }
        syncView();
        showToast("All meals cleared.");
      },
    });
  });

  const receiptModal =
    typeof createReceiptModalController === "function"
      ? createReceiptModalController({
          getMeals: () => state.meals,
          getUsername: () => (state.user ? state.user.username : "guest"),
          onDownloaded: () => {
            showToast("Receipt image downloaded.");
          },
        })
      : null;

  if (receiptBtn) {
    receiptBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      closeDataMenu();
      if (!receiptModal) {
        showToast("Receipt summary is unavailable. Please reload the page.", { isError: true });
        return;
      }
      receiptModal.open(receiptBtn);
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    if (!confirmBackdropEl.hidden) {
      closeConfirmDialog();
      return;
    }
    if (receiptModal && receiptModal.isOpen()) {
      receiptModal.close();
      return;
    }
    if (!dataMenuEl.hidden) {
      closeDataMenu();
      dataMenuBtn.focus();
      return;
    }
    if (state.isPickingLocation) {
      exitLocationPickMode();
      syncView();
      return;
    }
    if (state.formMode !== "closed" && state.formMode !== "saving") {
      cancelFormOrPicking();
    }
  });

  window.addEventListener("resize", () => {
    invalidateMapSize();
  });

  function updateAccountHeader(user) {
    if (user) {
      accountUsernameEl.textContent = `@${user.username}`;
      accountChipEl.hidden = false;
    } else {
      accountUsernameEl.textContent = "";
      accountChipEl.hidden = true;
    }
  }

  async function loadMealsForCurrentUser() {
    if (!state.user) {
      state.meals = [];
      syncView();
      return;
    }

    const storageStatus = getStorageStatus();
    if (storageStatus.warning) {
      showSystemBanner(storageStatus.warning);
    }

    try {
      state.meals = await listMeals();
    } catch (err) {
      state.meals = [];
      showSystemBanner(err && err.message ? err.message : "Failed to load saved meals.");
    }

    syncView({ fitBounds: true });
  }

  const authModal = createAuthModalController({
    onAuthenticated: async (user) => {
      state.user = user;
      updateAccountHeader(user);
      resetFiltersState();
      await loadMealsForCurrentUser();
      showToast(`Signed in as @${user.username}.`);
    },
  });

  logoutBtn.addEventListener("click", async () => {
    if (state.formMode !== "closed") {
      cancelFormOrPicking();
    }
    if (receiptModal && receiptModal.isOpen()) {
      receiptModal.close();
    }
    closeDataMenu();
    await logoutUser();
    state.user = null;
    state.meals = [];
    updateAccountHeader(null);
    resetFiltersState();
    syncView();
    authModal.open("signin");
    showToast("Signed out.");
  });

  async function bootstrap() {
    const mapResult = initMap({
      onMapClick: (lat, lng) => {
        if (!state.user) return;
        if (state.formMode === "saving") return;

        if (state.formMode === "edit" && state.isPickingLocation) {
          exitLocationPickMode();
          state.draft = { lat, lng };
          formController.setCoordinates(lat, lng);
          setDraftMarker(lat, lng, handleDraftDrag);
          return;
        }

        if (state.formMode === "add") {
          exitLocationPickMode();
          state.draft = { lat, lng };
          formController.setCoordinates(lat, lng);
          setDraftMarker(lat, lng, handleDraftDrag);
          return;
        }

        startAddMealAt(lat, lng, mapSectionEl);
      },
      onTileError: () => {
        tileWarningEl.hidden = false;
      },
      onTileLoad: () => {
        tileWarningEl.hidden = true;
      },
    });

    if (!mapResult.ok) {
      showSystemBanner(mapResult.error);
    }

    state.user = await fetchCurrentUser();
    updateAccountHeader(state.user);

    if (state.user) {
      await loadMealsForCurrentUser();
    } else {
      syncView();
      authModal.open("signin");
    }
  }

  bootstrap();
})((window.BiteMap = window.BiteMap || {}));
