/**
 * Controlled meal form, five-point emoji RatingPicker, inline validation,
 * and form state transitions ("closed" | "add" | "edit" | "saving").
 */

(function (BiteMap) {
  "use strict";

  const { RATINGS, RATING_VALUES } = BiteMap.ratings;

  function todayIsoDate() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function isValidIsoDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return (
      date.getUTCFullYear() === y &&
      date.getUTCMonth() === m - 1 &&
      date.getUTCDate() === d
    );
  }

  /**
   * Pure validation function matching Proposal Section 4.6.
   */
  function validateMealInput(values) {
    const errors = {};

    const trimmedName = String(values.name || "").trim();
    if (!trimmedName || trimmedName.length > 100) {
      errors.name = "Please enter a meal name.";
    }

    const ratingNum = Number(values.rating);
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      errors.rating = "Please select a rating.";
    }

    const lat = Number(values.latitude);
    const lng = Number(values.longitude);
    if (
      values.latitude === null ||
      values.longitude === null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      errors.location = "Tap the map to choose a location.";
    }

    const companion = String(values.companion || "");
    if (companion.length > 100) {
      errors.companion = "Companion must be 100 characters or fewer.";
    }

    const notes = String(values.notes || "");
    if (notes.length > 500) {
      errors.notes = "Notes must be 500 characters or fewer.";
    }

    const eatenAt = String(values.eaten_at || "").trim();
    if (!isValidIsoDate(eatenAt)) {
      errors.eaten_at = "Please enter a valid date.";
    } else {
      const today = new Date(`${todayIsoDate()}T00:00:00Z`);
      const entered = new Date(`${eatenAt}T00:00:00Z`);
      const maxFutureMs = 366 * 24 * 60 * 60 * 1000;
      if (entered.getTime() - today.getTime() > maxFutureMs) {
        errors.eaten_at = "Please enter a valid date.";
      }
    }

    return {
      valid: Object.keys(errors).length === 0,
      errors,
    };
  }

  function createMealFormController({
    onSubmit,
    onCancel,
    onPickLocation,
    onUseMyLocation,
  }) {
    const panelEl = document.getElementById("meal-panel");
    const titleEl = document.getElementById("form-title");
    const formEl = document.getElementById("meal-form");
    const closeBtn = document.getElementById("form-close-btn");
    const cancelBtn = document.getElementById("form-cancel-btn");
    const saveBtn = document.getElementById("form-save-btn");

    const nameInput = document.getElementById("meal-name");
    const companionInput = document.getElementById("meal-companion");
    const notesInput = document.getElementById("meal-notes");
    const notesCounter = document.getElementById("notes-counter");
    const dateInput = document.getElementById("meal-date");
    const futureWarningEl = document.getElementById("date-future-warning");

    const ratingPickerEl = document.getElementById("rating-picker");
    const coordsTextEl = document.getElementById("location-coords-text");
    const pickMapBtn = document.getElementById("form-pick-map-btn");
    const useLocationBtn = document.getElementById("form-use-location-btn");

    const errorEls = {
      name: document.getElementById("error-name"),
      rating: document.getElementById("error-rating"),
      companion: document.getElementById("error-companion"),
      notes: document.getElementById("error-notes"),
      eaten_at: document.getElementById("error-eaten_at"),
      location: document.getElementById("error-location"),
    };

    let selectedRating = null;
    let currentCoords = null;
    let currentMode = "closed";
    let returnFocusEl = null;

    const ratingButtons = new Map();

    function renderRatingPicker() {
      ratingPickerEl.innerHTML = "";
      ratingButtons.clear();

      RATING_VALUES.forEach((value, index) => {
        const meta = RATINGS[value];
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rating-option";
        btn.dataset.value = String(value);
        btn.setAttribute("role", "radio");
        btn.setAttribute("aria-checked", "false");
        btn.setAttribute("aria-pressed", "false");
        btn.setAttribute("aria-label", `${value} – ${meta.label}`);

        const emojiSpan = document.createElement("span");
        emojiSpan.className = "rating-emoji";
        emojiSpan.setAttribute("aria-hidden", "true");
        emojiSpan.textContent = meta.emoji;

        const labelSpan = document.createElement("span");
        labelSpan.className = "rating-label";
        labelSpan.textContent = meta.label;

        btn.appendChild(emojiSpan);
        btn.appendChild(labelSpan);

        btn.addEventListener("click", () => {
          if (currentMode === "saving") return;
          setRating(value);
          clearFieldError("rating");
        });

        btn.addEventListener("keydown", (event) => {
          if (currentMode === "saving") return;
          let nextIndex = null;
          if (event.key === "ArrowRight" || event.key === "ArrowDown") {
            nextIndex = (index + 1) % RATING_VALUES.length;
          } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
            nextIndex = (index - 1 + RATING_VALUES.length) % RATING_VALUES.length;
          }
          if (nextIndex !== null) {
            event.preventDefault();
            const nextValue = RATING_VALUES[nextIndex];
            setRating(nextValue);
            clearFieldError("rating");
            const nextBtn = ratingButtons.get(nextValue);
            if (nextBtn) nextBtn.focus();
          }
        });

        ratingPickerEl.appendChild(btn);
        ratingButtons.set(value, btn);
      });
    }

    function setRating(value) {
      selectedRating = value ? Number(value) : null;
      for (const [val, btn] of ratingButtons.entries()) {
        const active = val === selectedRating;
        btn.classList.toggle("is-selected", active);
        btn.setAttribute("aria-checked", active ? "true" : "false");
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      }
    }

    function updateNotesCounter() {
      const len = notesInput.value.length;
      notesCounter.textContent = `${len} / 500`;
      notesCounter.classList.toggle("is-near-limit", len >= 450);
    }

    function updateFutureDateWarning() {
      const val = dateInput.value;
      if (isValidIsoDate(val) && val > todayIsoDate()) {
        futureWarningEl.hidden = false;
      } else {
        futureWarningEl.hidden = true;
      }
    }

    function setCoordinates(lat, lng) {
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        currentCoords = { lat: Number(lat), lng: Number(lng) };
        coordsTextEl.textContent = `${currentCoords.lat.toFixed(5)}, ${currentCoords.lng.toFixed(5)}`;
        clearFieldError("location");
      } else {
        currentCoords = null;
        coordsTextEl.textContent = "Tap the map to choose a location";
      }
    }

    function clearFieldError(field) {
      const el = errorEls[field];
      if (el) {
        el.textContent = "";
        el.hidden = true;
      }
      if (field === "name") nameInput.removeAttribute("aria-invalid");
      if (field === "companion") companionInput.removeAttribute("aria-invalid");
      if (field === "notes") notesInput.removeAttribute("aria-invalid");
      if (field === "eaten_at") dateInput.removeAttribute("aria-invalid");
    }

    function clearAllErrors() {
      Object.keys(errorEls).forEach(clearFieldError);
    }

    function showErrors(errors) {
      clearAllErrors();
      for (const [field, message] of Object.entries(errors)) {
        const el = errorEls[field];
        if (el) {
          el.textContent = message;
          el.hidden = false;
        }
        if (field === "name") nameInput.setAttribute("aria-invalid", "true");
        if (field === "companion") companionInput.setAttribute("aria-invalid", "true");
        if (field === "notes") notesInput.setAttribute("aria-invalid", "true");
        if (field === "eaten_at") dateInput.setAttribute("aria-invalid", "true");
      }

      if (errors.name) nameInput.focus();
      else if (errors.rating) {
        const firstBtn = ratingButtons.get(RATING_VALUES[0]);
        if (firstBtn) firstBtn.focus();
      } else if (errors.companion) companionInput.focus();
      else if (errors.notes) notesInput.focus();
      else if (errors.eaten_at) dateInput.focus();
      else if (errors.location) pickMapBtn.focus();
    }

    function setControlsDisabled(disabled) {
      const elements = formEl.querySelectorAll("input, textarea, button");
      elements.forEach((el) => {
        el.disabled = disabled;
      });
      closeBtn.disabled = disabled;
      saveBtn.textContent = disabled ? "Saving..." : "Save Meal";
    }

    function getValues() {
      return {
        name: nameInput.value,
        rating: selectedRating,
        companion: companionInput.value,
        notes: notesInput.value,
        eaten_at: dateInput.value,
        latitude: currentCoords ? currentCoords.lat : null,
        longitude: currentCoords ? currentCoords.lng : null,
      };
    }

    function openAdd({ lat, lng, triggerEl = null } = {}) {
      returnFocusEl = triggerEl || document.activeElement;
      currentMode = "add";
      titleEl.textContent = "Add Meal";
      formEl.reset();
      clearAllErrors();
      setRating(null);
      dateInput.value = todayIsoDate();
      updateNotesCounter();
      updateFutureDateWarning();
      setCoordinates(lat, lng);
      setControlsDisabled(false);

      panelEl.hidden = false;
      panelEl.setAttribute("aria-hidden", "false");
      window.requestAnimationFrame(() => {
        nameInput.focus();
      });
    }

    function openEdit(meal, { triggerEl = null } = {}) {
      returnFocusEl = triggerEl || document.activeElement;
      currentMode = "edit";
      titleEl.textContent = "Edit Meal";
      clearAllErrors();

      nameInput.value = meal.name || "";
      companionInput.value = meal.companion || "";
      notesInput.value = meal.notes || "";
      dateInput.value = meal.eaten_at || todayIsoDate();
      setRating(meal.rating);
      setCoordinates(meal.latitude, meal.longitude);
      updateNotesCounter();
      updateFutureDateWarning();
      setControlsDisabled(false);

      panelEl.hidden = false;
      panelEl.setAttribute("aria-hidden", "false");
      window.requestAnimationFrame(() => {
        nameInput.focus();
      });
    }

    function setSaving() {
      currentMode = "saving";
      setControlsDisabled(true);
    }

    function restoreFromSavingError(mode) {
      currentMode = mode;
      setControlsDisabled(false);
    }

    function close({ restoreFocus = true } = {}) {
      currentMode = "closed";
      panelEl.hidden = true;
      panelEl.setAttribute("aria-hidden", "true");
      setControlsDisabled(false);
      clearAllErrors();

      if (restoreFocus && returnFocusEl && typeof returnFocusEl.focus === "function") {
        if (document.body.contains(returnFocusEl)) {
          returnFocusEl.focus();
        }
      }
      returnFocusEl = null;
    }

    renderRatingPicker();

    nameInput.addEventListener("input", () => clearFieldError("name"));
    companionInput.addEventListener("input", () => clearFieldError("companion"));
    notesInput.addEventListener("input", () => {
      clearFieldError("notes");
      updateNotesCounter();
    });
    dateInput.addEventListener("change", () => {
      clearFieldError("eaten_at");
      updateFutureDateWarning();
    });

    [nameInput, companionInput, notesInput, dateInput].forEach((input) => {
      input.addEventListener("focus", () => {
        window.setTimeout(() => {
          input.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }, 180);
      });
    });

    pickMapBtn.addEventListener("click", () => {
      if (currentMode === "saving") return;
      if (onPickLocation) onPickLocation();
    });

    useLocationBtn.addEventListener("click", () => {
      if (currentMode === "saving") return;
      if (onUseMyLocation) onUseMyLocation();
    });

    closeBtn.addEventListener("click", () => {
      if (onCancel) onCancel();
    });
    cancelBtn.addEventListener("click", () => {
      if (onCancel) onCancel();
    });

    formEl.addEventListener("submit", (event) => {
      event.preventDefault();
      if (currentMode === "saving") return;

      const values = getValues();
      const { valid, errors } = validateMealInput(values);
      if (!valid) {
        showErrors(errors);
        return;
      }

      if (onSubmit) onSubmit(values);
    });

    return {
      openAdd,
      openEdit,
      close,
      setSaving,
      restoreFromSavingError,
      setCoordinates,
      getValues,
    };
  }

  BiteMap.form = {
    validateMealInput,
    createMealFormController,
  };
})((window.BiteMap = window.BiteMap || {}));
