# BiteMap Lite — Software Project Proposal

**Document Type:** Software Project Proposal  
**Product:** BiteMap Lite, a lightweight geolocated food-logging web application  
**Architecture Approach:** Lean MVP architecture (single-page client, single-table data model, replaceable persistence interface, zero operational overhead)  
**Version:** 1.0 (Prototype Baseline)

---

## 1. Purpose & Core Problem

### 1.1 Product Objective
**BiteMap Lite** is a single-page web application that enables an individual to log each meal as a geolocated pin on an interactive map. Every entry captures a venue or dish name, a five-point sentiment rating (stored numerically and displayed as an emoji), an optional dining-companion field, free-text notes, and the meal date. Over time, these records form a private, spatially organized dining journal that can be browsed, filtered, edited, and exported with minimal friction.

### 1.2 Problem Statement
| ID | Problem | Description | BiteMap Lite Response |
|----|---------|-------------|-----------------------|
| P1 | Recall degradation | Diners forget which venues they visited, how the food was, and who joined them. | Each meal is persisted with coordinates, rating, companion, notes, and date. |
| P2 | Lack of spatial context | General note-taking apps store text without geographic anchoring. | Every record is bound to latitude and longitude and rendered on an interactive map. |
| P3 | Excessive input overhead | Review platforms and food diary apps demand long forms, photos, or account creation. | A streamlined five-field form lets users log a typical meal in under 20 seconds. |
| P4 | Public-first design | Mainstream review apps optimize for public scores and social feeds. | BiteMap Lite is private-by-default and built strictly for personal memory. |
| P5 | Rating friction | Numeric or star scales feel abstract when logging casual meals. | A five-point emoji scale provides immediate, intuitive sentiment capture. |

### 1.3 Lean Design Principles
1. **Single responsibility:** Map meals with sentiment and personal context—nothing more.
2. **Minimal surface area:** One screen, one data entity (`meals`), one map library, one controlled form.
3. **Zero operational overhead:** Runs on static hosting with `localStorage` in Phase 1 and optional free-tier PostgreSQL (Supabase) in Phase 2.
4. **Clean data semantics:** Ratings are stored as integers (`1`–`5`); presentation (emoji and accessible labels) is derived in the UI layer.
5. **Incremental extensibility:** Persistence is isolated behind a four-method async interface (`listMeals`, `createMeal`, `updateMeal`, `deleteMeal`).
6. **Graceful degradation:** Geolocation denials, tile failures, or storage restrictions never block core workflows.

### 1.4 Success Criteria
| Criterion | Target |
|-----------|--------|
| Time to log a meal | ≤ 20 seconds for a typical entry |
| CRUD completeness | Create, read, update, and delete all functional from the map UI |
| Initial load (mobile, 4G) | ≤ 3 seconds to interactive map |
| Operational cost | \$0 on free tiers |
| Persistence reliability | Zero data loss across page reloads; JSON export/import backup |

---

## 2. Target Users & Usage Scenarios

### 2.1 User Segments
| Segment | Profile | Primary Need |
|---------|---------|--------------|
| U1. Individual diners | People who dine out regularly and want a private log. | Remember venues, dishes, and impressions. |
| U2. Social diners | Couples and friend groups who frequently share meals. | Recall "where we ate and who was there." |
| U3. Local explorers | Users intentionally discovering new neighborhoods and spots. | Visualize explored areas and revisit favorites. |
| U4. Travelers | Short-term visitors exploring unfamiliar cities. | Build a lightweight, location-anchored food journal. |

### 2.2 Primary Usage Flows
- **Flow A — Create a meal log:** Tap anywhere on the map or click **+ Add Meal** in the header to place a draggable draft marker, enter the meal name, pick an emoji rating (`1`–`5`), optionally add companions, notes, and date, and save.
- **Flow B — View meal details:** Click any pin on the map to open a popup showing the meal name, emoji rating + label, companion, notes, date, and **Edit** / **Delete** actions.
- **Flow C — Edit a meal log:** Select **Edit** inside a marker popup to open the form pre-filled with existing values, update any fields, and save.
- **Flow D — Delete a meal log:** Select **Delete** inside a marker popup, confirm in the accessible confirmation dialog, and optionally restore via a brief **Undo** toast.
- **Flow E — First-time empty state:** When no meals exist, an instructional overlay prompts: *"Tap the map to log your first meal."* (with an optional one-click sample dataset loader for evaluation).

---

## 3. Feature Requirements

### 3.1 Functional Requirements (MVP)
| ID | Requirement | Description | Priority |
|----|-------------|-------------|----------|
| FR-01 | Interactive map | Pan, zoom, and display all saved meals as markers. | Must |
| FR-02 | Add meal | Create a record at a user-selected or dragged map coordinate. | Must |
| FR-03 | Emoji rating | Select one of five emoji values; persist as integer `1`–`5`. | Must |
| FR-04 | Companion field | Single-line text input for dining companions. | Must |
| FR-05 | Notes field | Multi-line text area with 500-character limit and live counter. | Must |
| FR-06 | Pin popup | Selecting a marker displays sanitized record details. | Must |
| FR-07 | Edit meal | Modify any field of an existing record. | Must |
| FR-08 | Delete meal | Remove a record after confirmation (with Undo toast). | Must |
| FR-09 | Geolocation assist | Optional **Locate** action using the browser Geolocation API. | Should |
| FR-10 | Persistence | Records persist across sessions and reloads via `localStorage`. | Must |
| FR-11 | Validation | Inline validation errors and double-submit guard (`saving` state). | Must |
| FR-12 | Empty-state guidance | Clear onboarding prompt when zero records exist. | Should |

### 3.2 Emoji Rating Mapping
| Stored Value | Emoji | Label | Semantic Meaning |
|--------------|-------|-------|------------------|
| `1` | 🤢 | Awful | Would not return. |
| `2` | 😕 | Poor | Below expectations. |
| `3` | 😐 | Okay | Acceptable, unremarkable. |
| `4` | 😋 | Good | Enjoyable, would return. |
| `5` | 🤩 | Amazing | Exceptional, highly recommended. |

### 3.3 Prototype Enhancements Included
- **Lightweight User Accounts & Per-User Data Isolation:** Users can create an account or sign in with a simple username (ID) and password (or try the pre-seeded `demo` account). A zero-dependency Python + SQLite backend (`server.py`) hashes passwords with `scrypt`, issues `HttpOnly` session cookies, and scopes every meal record to `user_id` (with automatic per-user `localStorage` fallback on static hosts).
- **Emoji Map Markers (`L.divIcon`):** Displays each meal's rating emoji directly on its map pin for instant visual scanning.
- **Rating Filter & Text Search:** Lightweight floating filter bar on the map canvas to filter pins by rating (`1`–`5`) or search venue names, companions, and notes.
- **Data Portability:** Built-in **Export JSON** and **Import JSON** controls for backup and Phase 1 → Phase 2 migration.
- **Overlapping Pin Handling:** Automatically groups identical/near-identical coordinates so users can browse all meals at a shared venue without hiding pins.

### 3.4 Explicitly Out of Scope (v1)
- Photo uploads and media storage
- AI-generated summaries or recommendations
- Social feeds, public profiles, or following
- Real-time multi-user collaboration
- Native mobile apps or external restaurant database APIs

---

## 4. Data Model & Application Workflows

### 4.1 Relational Schema (`users`, `sessions`, `meals`)
In the local prototype (`server.py`), SQLite stores user accounts, hashed session tokens, and per-user meals (`user_id` foreign key):

**Table: `meals`**
| Column | Type | Nullable | Constraints / Notes |
|--------|------|----------|---------------------|
| `id` | `uuid` | No | Primary key (`uuid4`) |
| `user_id` | `uuid` | No | Foreign key → `users.id` (`ON DELETE CASCADE`) |
| `name` | `text` | No | Trimmed length `1`–`100` |
| `latitude` | `double precision` | No | Range `-90` to `90` |
| `longitude` | `double precision` | No | Range `-180` to `180` |
| `rating` | `smallint` | No | Integer `1`–`5` |
| `companion` | `text` | Yes | Length ≤ `100` |
| `notes` | `text` | Yes | Length ≤ `500` |
| `eaten_at` | `date` | No | ISO date (`YYYY-MM-DD`) |
| `created_at` | `timestamptz` | No | UTC ISO timestamp |
| `updated_at` | `timestamptz` | No | UTC ISO timestamp |

**Table: `users` & `sessions`**
- `users`: `id`, `username`, `username_lower` (unique), `password_salt`, `password_hash` (`scrypt`), `created_at`
- `sessions`: `token_hash` (SHA-256), `user_id`, `created_at`, `expires_at` (`HttpOnly` cookie)

### 4.2 Persistence Interface
All storage operations pass through `js/storage.js`:
- `listMeals() → Promise<Meal[]>`
- `createMeal(data) → Promise<Meal>`
- `updateMeal(id, data) → Promise<Meal>`
- `deleteMeal(id) → Promise<void>`

### 4.3 UI Form State Machine
`closed` → `add` / `edit` → `saving` → `closed` (or back to `add` / `edit` on error, retaining user input).

---

## 5. UX Architecture & Responsive Design

- **Mobile (`≤ 600 px`):** Full `100dvh` map canvas with a scrollable bottom-sheet form occupying up to `70%` viewport height.
- **Tablet (`601–1024 px`):** Centered bottom-sheet form with constrained width.
- **Desktop (`> 1024 px`):** Right-docked side panel (`380 px`) beside the interactive map canvas.
- **Accessibility:** Keyboard-operable controls, visible `:focus-visible` rings, `aria-pressed` states on rating buttons, `44×44 px` minimum touch targets, `16 px` input font sizes (preventing iOS zoom), and escaped user text in all popups.

---

## 6. Technology Stack & Phased Roadmap

| Layer | Phase 1 (Current Prototype) | Phase 2 (Cloud Sync) |
|-------|-----------------------------|----------------------|
| Frontend | Vanilla JS (ES Modules), HTML5, CSS3 | Same (no framework rewrite) |
| Mapping | Leaflet.js + OpenStreetMap tiles | Same |
| Persistence | Browser `localStorage` (`bitemap.meals`) | Supabase PostgreSQL (`meals` table) |
| Hosting | Static hosting (Netlify / Vercel / GitHub Pages) | Same |

### Phased Milestones
1. **M0–M5 (Prototype Complete):** Project setup, Leaflet map, form & rating state machine, `localStorage` persistence, full CRUD, accessibility, validation, and edge-case hardening.
2. **M6 (Cloud Persistence):** Provision Supabase project, apply `supabase/schema.sql`, and swap `js/storage.js` to the Supabase adapter.
3. **M7 (Deployment):** Deploy static bundle via Git-connected hosting over HTTPS.
4. **M8 (Future Enhancements):** Supabase Auth + Row-Level Security, Nominatim place search, PWA offline queue, and area/companion analytics.
