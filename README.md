# BiteMap Lite

A lightweight, private-first, single-page food-logging map web application built with **Vanilla JavaScript**, **Leaflet.js**, **OpenStreetMap**, and **SQLite / `localStorage`**.

See [PROPOSAL.md](./PROPOSAL.md) for the full English project proposal and architecture specification.

## Features
- **Simple Account System (ID & Password):** Create an account or sign in with a username and password (or try the pre-seeded `demo` / `demo1234` account). Each user's meals are stored privately and isolated per account in SQLite (`data/bitemap.db`) when running `server.py`, with automatic per-user `localStorage` fallback on static hosts.
- **Interactive Map:** Pan, zoom, and view saved meals as emoji-badged pins (`L.divIcon`).
- **Fast Meal Logging (< 20s):** Click anywhere on the map or use **+ Add Meal**, drag the draft pin to fine-tune coordinates, enter a name, select a 5-point emoji rating (`🤢` `😕` `😐` `😋` `🤩`), and optionally add dining companions, notes, and date.
- **Full CRUD & Undo:** Inspect meal details in sanitized popups, edit existing entries, and delete with confirmation + a 5-second **Undo** toast.
- **Filter & Search:** Filter map pins by emoji rating and search across venue names, companions, and notes.
- **Geolocation Assist:** Optional **Locate** action (only requested on explicit click) with graceful handling if permission is denied or unavailable.
- **Weekly & Monthly Receipt Settlement:** Click **Receipt Summary** to view a thermal-paper dining receipt for **This Week** or **This Month** (with previous-period navigation), featuring total meals, average rating, solo vs. together ratio, itemized 5-emoji mood breakdown, top 3 favorite spots, top companion, a dynamic foodie summary note, decorative barcode, and **Download Receipt Image (PNG)** via HTML5 Canvas.
- **Data Portability:** Export all meals for the active user as JSON or import a backup JSON file; load or clear sample meals for testing.
- **Responsive & Accessible:** Desktop side panel (`> 1024 px`), tablet/mobile bottom sheet (`≤ 1024 px`), `100dvh` layout, `44×44 px` touch targets, keyboard navigation, and `16 px` form inputs.

## Project Structure
```
BiteMAP/
├── server.py                     # Zero-dependency Python + SQLite auth & meal API server
├── index.html                    # App shell, auth modal, header, map canvas, form panel
├── css/
│   └── style.css                 # Responsive layout, bottom sheet / side panel, markers
├── js/
│   ├── app.js                    # Entry point, auth integration, state machine, CRUD
│   ├── auth.js                   # Sign-in / create-account UI & session management
│   ├── map.js                    # Leaflet initialization, custom emoji markers, popups
│   ├── form.js                   # Controlled meal form, validation, rating picker
│   ├── ratings.js                # RATINGS lookup constant & helper functions
│   ├── storage.js                # Per-user persistence (SQLite API or localStorage fallback)
│   └── storage.supabase.example.js # Reference Supabase adapter (Phase 2)
├── supabase/
│   └── schema.sql                # Reference PostgreSQL table & constraints
├── .env.example                  # Placeholder Supabase environment variables
├── .gitignore
├── PROPOSAL.md                   # English software project proposal
└── README.md
```

## Running Locally

### Option 1: Open Directly in Browser (`file://` — No Server Needed)
Double-click `index.html` to open it directly in your browser. All scripts load as classic `<script>` tags without ES module CORS restrictions, and user accounts + meals are stored per account in `localStorage`.

### Option 2: Run Local Python + SQLite Server
Start the Python + SQLite server (no external dependencies required):

```bash
python server.py
```

Then open `http://127.0.0.1:8080` in your browser.
You can create your own username & password or click **Try Demo Account (`demo`)** (`demo` / `demo1234`).

## Switching to Supabase (Phase 2)
1. Create a Supabase project and run [`supabase/schema.sql`](./supabase/schema.sql) in the SQL Editor.
2. Copy `.env.example` values (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) into your runtime configuration.
3. Replace `js/storage.js` with [`js/storage.supabase.example.js`](./js/storage.supabase.example.js).
4. Use the built-in **Export JSON** / **Import JSON** tools to migrate existing `localStorage` meals.
