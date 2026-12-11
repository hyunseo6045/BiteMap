/**
 * Leaflet map initialization, custom emoji markers, coordinate-group popups,
 * and draggable draft pin management.
 */

(function (BiteMap) {
  "use strict";

  const { getRatingMeta } = BiteMap.ratings;

  const DEFAULT_CENTER = [37.5665, 126.978];
  const DEFAULT_ZOOM = 13;

  let mapInstance = null;
  let mealLayerGroup = null;
  let draftMarker = null;

  /**
   * Group meals that share identical or nearly identical coordinates (~11 meters)
   * so overlapping pins remain accessible in a single popup (Edge case E8).
   */
  function groupMealsByLocation(meals) {
    const groups = new Map();

    for (const meal of meals) {
      const key = `${Number(meal.latitude).toFixed(4)},${Number(meal.longitude).toFixed(4)}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(meal);
    }

    return Array.from(groups.values());
  }

  /**
   * Build safe DOM content for a meal popup using textContent (no raw HTML injection).
   */
  function buildPopupElement(groupMeals, { onEdit, onDelete }) {
    const container = document.createElement("div");
    container.className = "meal-popup-list";

    groupMeals.forEach((meal, idx) => {
      if (idx > 0) {
        const divider = document.createElement("hr");
        divider.className = "popup-group-divider";
        container.appendChild(divider);
      }

      const item = document.createElement("article");
      item.className = "meal-popup-item";

      const header = document.createElement("div");
      header.className = "meal-popup-header";

      const title = document.createElement("h3");
      title.className = "meal-popup-title";
      title.textContent = meal.name;

      const meta = getRatingMeta(meal.rating);
      const ratingPill = document.createElement("span");
      ratingPill.className = "meal-popup-rating";
      ratingPill.setAttribute("aria-label", `Rating ${meal.rating} of 5: ${meta.label}`);
      ratingPill.textContent = `${meta.emoji} ${meta.label}`;

      header.appendChild(title);
      header.appendChild(ratingPill);
      item.appendChild(header);

      const details = document.createElement("div");
      details.className = "meal-popup-meta";

      if (meal.companion) {
        const withRow = document.createElement("div");
        withRow.textContent = `With: ${meal.companion}`;
        details.appendChild(withRow);
      }

      if (meal.eaten_at) {
        const dateRow = document.createElement("div");
        dateRow.textContent = `Date: ${meal.eaten_at}`;
        details.appendChild(dateRow);
      }

      item.appendChild(details);

      if (meal.notes) {
        const notesEl = document.createElement("p");
        notesEl.className = "meal-popup-notes";
        notesEl.textContent = meal.notes;
        item.appendChild(notesEl);
      }

      const actions = document.createElement("div");
      actions.className = "meal-popup-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "popup-btn";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => {
        if (mapInstance) mapInstance.closePopup();
        onEdit(meal, editBtn);
      });

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "popup-btn popup-btn-danger";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", () => {
        if (mapInstance) mapInstance.closePopup();
        onDelete(meal, deleteBtn);
      });

      actions.appendChild(editBtn);
      actions.appendChild(deleteBtn);
      item.appendChild(actions);

      container.appendChild(item);
    });

    return container;
  }

  function createMealIcon(groupMeals) {
    const L = window.L;
    const primary = groupMeals[0];
    const meta = getRatingMeta(primary.rating);
    const count = groupMeals.length;

    const badgeHtml =
      count > 1 ? `<span class="bitemap-marker-count" aria-hidden="true">${count}</span>` : "";

    return L.divIcon({
      className: "bitemap-marker-wrap",
      iconSize: [38, 38],
      iconAnchor: [19, 38],
      popupAnchor: [0, -36],
      html: `<div class="bitemap-marker ${count > 1 ? "bitemap-marker-cluster" : ""}">
        <span class="bitemap-marker-emoji" aria-hidden="true">${meta.emoji}</span>
        ${badgeHtml}
      </div>`,
    });
  }

  function createDraftIcon() {
    return window.L.divIcon({
      className: "bitemap-marker-wrap",
      iconSize: [38, 38],
      iconAnchor: [19, 38],
      html: `<div class="bitemap-draft-marker" title="Drag to adjust location"><span>＋</span></div>`,
    });
  }

  /**
   * Initialize the Leaflet map and bind click & tile-error listeners.
   */
  function initMap({ onMapClick, onTileError, onTileLoad }) {
    const L = window.L;
    if (!L) {
      return { ok: false, error: "Map library (Leaflet) could not be loaded." };
    }

    mapInstance = L.map("map", {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
    });

    const tileLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    });

    tileLayer.on("tileerror", () => {
      if (onTileError) onTileError();
    });

    tileLayer.on("tileload", () => {
      if (onTileLoad) onTileLoad();
    });

    tileLayer.addTo(mapInstance);

    mealLayerGroup = L.layerGroup().addTo(mapInstance);

    mapInstance.on("click", (event) => {
      if (onMapClick) onMapClick(event.latlng.lat, event.latlng.lng);
    });

    mapInstance.on("popupopen", (event) => {
      const topLeft = getAutoPanTopLeft();
      if (event.popup && topLeft) {
        event.popup.options.autoPanPaddingTopLeft = topLeft;
        event.popup.update();
      }
    });

    return { ok: true };
  }

  function getAutoPanTopLeft() {
    const L = window.L;
    const mapEl = document.getElementById("map");
    const controlsEl = document.getElementById("map-controls");
    if (!mapEl || !controlsEl || !L) {
      return L ? L.point(20, 120) : null;
    }
    const mapRect = mapEl.getBoundingClientRect();
    const controlsRect = controlsEl.getBoundingClientRect();
    const topOffset = Math.max(80, Math.ceil(controlsRect.bottom - mapRect.top + 16));
    return L.point(24, topOffset);
  }

  /**
   * Render all visible meals as markers on the map.
   */
  function renderMealMarkers(meals, handlers, { fitBounds = false } = {}) {
    const L = window.L;
    if (!mapInstance || !mealLayerGroup || !L) return;

    mealLayerGroup.clearLayers();
    const groups = groupMealsByLocation(meals);

    for (const group of groups) {
      const anchor = group[0];
      const marker = L.marker([anchor.latitude, anchor.longitude], {
        icon: createMealIcon(group),
        title: group.length > 1 ? `${anchor.name} (+${group.length - 1} more)` : anchor.name,
      });

      marker.bindPopup(() => buildPopupElement(group, handlers), {
        maxWidth: 300,
        autoPanPaddingTopLeft: getAutoPanTopLeft(),
        autoPanPaddingBottomRight: L.point(24, 24),
      });

      marker.addTo(mealLayerGroup);
    }

    if (fitBounds && groups.length > 0) {
      if (groups.length === 1) {
        mapInstance.setView([groups[0][0].latitude, groups[0][0].longitude], 14);
      } else {
        const bounds = L.latLngBounds(groups.map((g) => [g[0].latitude, g[0].longitude]));
        mapInstance.fitBounds(bounds, { padding: [56, 56], maxZoom: 15 });
      }
    }
  }

  /**
   * Place or move the draggable draft pin used during add/relocate flows.
   */
  function setDraftMarker(lat, lng, onDragEnd) {
    const L = window.L;
    if (!mapInstance || !L) return;

    if (!draftMarker) {
      draftMarker = L.marker([lat, lng], {
        icon: createDraftIcon(),
        draggable: true,
        zIndexOffset: 1000,
      }).addTo(mapInstance);

      draftMarker.on("dragend", () => {
        const pos = draftMarker.getLatLng();
        if (onDragEnd) onDragEnd(pos.lat, pos.lng);
      });
    } else {
      draftMarker.setLatLng([lat, lng]);
    }
  }

  function clearDraftMarker() {
    if (draftMarker && mapInstance) {
      mapInstance.removeLayer(draftMarker);
      draftMarker = null;
    }
  }

  function panToLocation(lat, lng, zoom = 15) {
    if (!mapInstance) return;
    mapInstance.flyTo([lat, lng], zoom, { duration: 0.5 });
  }

  function invalidateMapSize() {
    if (!mapInstance) return;
    window.requestAnimationFrame(() => {
      mapInstance.invalidateSize({ animate: false });
    });
  }

  BiteMap.map = {
    initMap,
    renderMealMarkers,
    setDraftMarker,
    clearDraftMarker,
    panToLocation,
    invalidateMapSize,
  };
})((window.BiteMap = window.BiteMap || {}));
