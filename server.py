"""BiteMap Lite local backend server (Python stdlib + SQLite).

Serves static frontend files and provides cookie-authenticated REST endpoints
for username/password accounts and per-user meal persistence.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent
DATA_DIR = ROOT_DIR / "data"
DB_PATH = DATA_DIR / "bitemap.db"
SESSION_COOKIE = "bitemap_session"
SESSION_TTL_DAYS = 30
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_-]{3,30}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

BLOCKED_PREFIXES = ("/data/", "/supabase/", "/.git/", "/server.py", "/.env")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return salt.hex(), derived.hex()


def verify_password(password: str, salt_hex: str, expected_hex: str) -> bool:
    _, actual_hex = hash_password(password, salt_hex)
    return hmac.compare_digest(actual_hex, expected_hex)


def hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def get_db() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    with get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                username_lower TEXT NOT NULL UNIQUE,
                password_salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS meals (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
                companion TEXT,
                notes TEXT,
                eaten_at TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS meals_user_eaten_idx
                ON meals (user_id, eaten_at DESC, created_at DESC);
            """
        )

        # Seed a ready-to-use demo account on first initialization
        demo_row = conn.execute(
            "SELECT id FROM users WHERE username_lower = ?", ("demo",)
        ).fetchone()
        if demo_row is None:
            demo_id = str(uuid.uuid4())
            now = utc_now_iso()
            salt, pw_hash = hash_password("demo1234")
            conn.execute(
                """
                INSERT INTO users (id, username, username_lower, password_salt, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (demo_id, "demo", "demo", salt, pw_hash, now),
            )
            demo_meals = [
                (
                    str(uuid.uuid4()),
                    demo_id,
                    "Ramen Ichiban",
                    37.5665,
                    126.9780,
                    5,
                    "Jisoo",
                    "Rich tonkotsu broth, long line, worth every minute.",
                    "2026-11-20",
                    now,
                    now,
                ),
                (
                    str(uuid.uuid4()),
                    demo_id,
                    "Seochon Bakery & Espresso",
                    37.5796,
                    126.9712,
                    4,
                    "Alex",
                    "Flaky cardamom bun and bright pour-over. Cozy window seat.",
                    "2026-11-24",
                    now,
                    now,
                ),
                (
                    str(uuid.uuid4()),
                    demo_id,
                    "Euljiro Alley Tacos",
                    37.5662,
                    126.9918,
                    4,
                    "Minho, Clara",
                    "Great birria tacos; slightly loud on Friday night.",
                    "2026-11-27",
                    now,
                    now,
                ),
                (
                    str(uuid.uuid4()),
                    demo_id,
                    "Station Quick Noodles",
                    37.5547,
                    126.9707,
                    2,
                    "Solo",
                    "Convenient before the train, but broth tasted overly salty.",
                    "2026-11-29",
                    now,
                    now,
                ),
                (
                    str(uuid.uuid4()),
                    demo_id,
                    "Gwangjang Dumpling Stall",
                    37.5701,
                    126.9996,
                    5,
                    "Jisoo",
                    "Steaming kimchi mandu right off the steamer. Unbeatable value.",
                    "2026-12-01",
                    now,
                    now,
                ),
                (
                    str(uuid.uuid4()),
                    demo_id,
                    "Gwangjang Bindaetteok Corner",
                    37.5701,
                    126.9996,
                    3,
                    "Jisoo",
                    "Crispy mung bean pancake—fun atmosphere, a bit oily.",
                    "2026-12-01",
                    now,
                    now,
                ),
            ]
            conn.executemany(
                """
                INSERT INTO meals (
                    id, user_id, name, latitude, longitude, rating,
                    companion, notes, eaten_at, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                demo_meals,
            )


def row_to_meal(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "rating": row["rating"],
        "companion": row["companion"],
        "notes": row["notes"],
        "eaten_at": row["eaten_at"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def validate_meal_payload(payload: dict) -> tuple[dict | None, str | None]:
    name = str(payload.get("name") or "").strip()
    if not name or len(name) > 100:
        return None, "Please enter a meal name (1–100 characters)."

    try:
        lat = float(payload.get("latitude"))
        lng = float(payload.get("longitude"))
    except (TypeError, ValueError):
        return None, "Valid coordinates are required."

    if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
        return None, "Coordinates out of valid range."

    try:
        rating = int(payload.get("rating"))
    except (TypeError, ValueError):
        return None, "Rating must be an integer between 1 and 5."

    if not (1 <= rating <= 5):
        return None, "Rating must be between 1 and 5."

    raw_companion = payload.get("companion")
    companion = str(raw_companion).strip() if raw_companion is not None else ""
    if len(companion) > 100:
        return None, "Companion must be 100 characters or fewer."

    raw_notes = payload.get("notes")
    notes = str(raw_notes).strip() if raw_notes is not None else ""
    if len(notes) > 500:
        return None, "Notes must be 500 characters or fewer."

    eaten_at = str(payload.get("eaten_at") or "").strip()
    if not DATE_RE.match(eaten_at):
        return None, "Please enter a valid date (YYYY-MM-DD)."

    return {
        "name": name,
        "latitude": lat,
        "longitude": lng,
        "rating": rating,
        "companion": companion or None,
        "notes": notes or None,
        "eaten_at": eaten_at,
    }, None


class BiteMapHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def log_message(self, format: str, *args) -> None:
        # Keep daemon stdout concise
        pass

    def end_headers(self) -> None:
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status: int, body: dict | list, cookies: list[str] | None = None) -> None:
        encoded = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        if cookies:
            for c in cookies:
                self.send_header("Set-Cookie", c)
        self.end_headers()
        self.wfile.write(encoded)

    def read_json_body(self) -> dict | list | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0 or length > 2_000_000:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def get_session_token(self) -> str | None:
        cookie_header = self.headers.get("Cookie")
        if not cookie_header:
            return None
        cookie = SimpleCookie()
        cookie.load(cookie_header)
        morsel = cookie.get(SESSION_COOKIE)
        return morsel.value if morsel else None

    def get_authenticated_user(self) -> dict | None:
        raw_token = self.get_session_token()
        if not raw_token:
            return None
        token_hash = hash_session_token(raw_token)
        now_iso = utc_now_iso()
        with get_db() as conn:
            row = conn.execute(
                """
                SELECT u.id, u.username, s.expires_at
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ?
                """,
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            if row["expires_at"] < now_iso:
                conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
                return None
            return {"id": row["id"], "username": row["username"]}

    def build_session_cookie(self, raw_token: str, max_age: int) -> str:
        return (
            f"{SESSION_COOKIE}={raw_token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}"
        )

    def create_session_cookie_for_user(self, conn: sqlite3.Connection, user_id: str) -> str:
        raw_token = secrets.token_urlsafe(32)
        token_hash = hash_session_token(raw_token)
        now = datetime.now(timezone.utc).replace(microsecond=0)
        expires = now + timedelta(days=SESSION_TTL_DAYS)
        conn.execute(
            """
            INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                token_hash,
                user_id,
                now.isoformat().replace("+00:00", "Z"),
                expires.isoformat().replace("+00:00", "Z"),
            ),
        )
        return self.build_session_cookie(raw_token, SESSION_TTL_DAYS * 86400)

    def is_blocked_static_path(self, path: str) -> bool:
        norm = path.lower()
        return any(norm.startswith(prefix) for prefix in BLOCKED_PREFIXES)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self.send_json(HTTPStatus.OK, {"ok": True, "mode": "sqlite"})
            return

        if path == "/api/auth/me":
            user = self.get_authenticated_user()
            self.send_json(HTTPStatus.OK, {"user": user})
            return

        if path == "/api/meals":
            user = self.get_authenticated_user()
            if not user:
                self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required."})
                return
            with get_db() as conn:
                rows = conn.execute(
                    """
                    SELECT * FROM meals
                    WHERE user_id = ?
                    ORDER BY eaten_at DESC, created_at DESC
                    """,
                    (user["id"],),
                ).fetchall()
            self.send_json(HTTPStatus.OK, {"meals": [row_to_meal(r) for r in rows]})
            return

        if self.is_blocked_static_path(path):
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return

        super().do_GET()

    def do_POST(self) -> None:
        path = urlparse(self.path).path

        if path == "/api/auth/register":
            body = self.read_json_body()
            if not isinstance(body, dict):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body."})
                return

            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "")
            if not USERNAME_RE.match(username):
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Username must be 3–30 characters (letters, numbers, _ or -)."},
                )
                return
            if len(password) < 4 or len(password) > 128:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Password must be at least 4 characters."},
                )
                return

            username_lower = username.lower()
            user_id = str(uuid.uuid4())
            now = utc_now_iso()
            salt_hex, hash_hex = hash_password(password)

            with get_db() as conn:
                existing = conn.execute(
                    "SELECT id FROM users WHERE username_lower = ?", (username_lower,)
                ).fetchone()
                if existing is not None:
                    self.send_json(
                        HTTPStatus.CONFLICT,
                        {"error": "That username is already taken."},
                    )
                    return

                conn.execute(
                    """
                    INSERT INTO users (id, username, username_lower, password_salt, password_hash, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (user_id, username, username_lower, salt_hex, hash_hex, now),
                )
                cookie_header = self.create_session_cookie_for_user(conn, user_id)

            self.send_json(
                HTTPStatus.CREATED,
                {"user": {"id": user_id, "username": username}},
                cookies=[cookie_header],
            )
            return

        if path == "/api/auth/login":
            body = self.read_json_body()
            if not isinstance(body, dict):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body."})
                return

            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "")
            if not username or not password:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "Please enter both username and password."},
                )
                return

            with get_db() as conn:
                user_row = conn.execute(
                    "SELECT id, username, password_salt, password_hash FROM users WHERE username_lower = ?",
                    (username.lower(),),
                ).fetchone()
                if user_row is None or not verify_password(
                    password, user_row["password_salt"], user_row["password_hash"]
                ):
                    self.send_json(
                        HTTPStatus.UNAUTHORIZED,
                        {"error": "Invalid username or password."},
                    )
                    return

                cookie_header = self.create_session_cookie_for_user(conn, user_row["id"])

            self.send_json(
                HTTPStatus.OK,
                {"user": {"id": user_row["id"], "username": user_row["username"]}},
                cookies=[cookie_header],
            )
            return

        if path == "/api/auth/logout":
            raw_token = self.get_session_token()
            if raw_token:
                with get_db() as conn:
                    conn.execute(
                        "DELETE FROM sessions WHERE token_hash = ?",
                        (hash_session_token(raw_token),),
                    )
            self.send_json(
                HTTPStatus.OK,
                {"ok": True},
                cookies=[self.build_session_cookie("", 0)],
            )
            return

        if path == "/api/meals":
            user = self.get_authenticated_user()
            if not user:
                self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required."})
                return

            body = self.read_json_body()
            if not isinstance(body, dict):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body."})
                return

            cleaned, err = validate_meal_payload(body)
            if err:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": err})
                return

            meal_id = str(body.get("id") or uuid.uuid4())
            now = utc_now_iso()
            created_at = str(body.get("created_at") or now)

            with get_db() as conn:
                existing = conn.execute(
                    "SELECT * FROM meals WHERE id = ? AND user_id = ?",
                    (meal_id, user["id"]),
                ).fetchone()
                if existing is not None:
                    self.send_json(HTTPStatus.OK, {"meal": row_to_meal(existing)})
                    return

                conn.execute(
                    """
                    INSERT INTO meals (
                        id, user_id, name, latitude, longitude, rating,
                        companion, notes, eaten_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        meal_id,
                        user["id"],
                        cleaned["name"],
                        cleaned["latitude"],
                        cleaned["longitude"],
                        cleaned["rating"],
                        cleaned["companion"],
                        cleaned["notes"],
                        cleaned["eaten_at"],
                        created_at,
                        now,
                    ),
                )
                row = conn.execute(
                    "SELECT * FROM meals WHERE id = ? AND user_id = ?",
                    (meal_id, user["id"]),
                ).fetchone()

            self.send_json(HTTPStatus.CREATED, {"meal": row_to_meal(row)})
            return

        if path == "/api/meals/import":
            user = self.get_authenticated_user()
            if not user:
                self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required."})
                return

            body = self.read_json_body()
            if not isinstance(body, dict) or not isinstance(body.get("meals"), list):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Expected { meals: [...] }."})
                return

            records = body["meals"]
            valid_items: list[tuple[str, dict, str, str]] = []
            now = utc_now_iso()

            for item in records:
                if not isinstance(item, dict):
                    continue
                cleaned, err = validate_meal_payload(item)
                if err or cleaned is None:
                    continue
                meal_id = str(item.get("id") or uuid.uuid4())
                # Namespace imported IDs if they collide with another user's ID
                created_at = str(item.get("created_at") or now)
                updated_at = str(item.get("updated_at") or now)
                valid_items.append((meal_id, cleaned, created_at, updated_at))

            if records and not valid_items:
                self.send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "No valid meal records were found in the imported JSON."},
                )
                return

            with get_db() as conn:
                for meal_id, cleaned, created_at, updated_at in valid_items:
                    owner_row = conn.execute(
                        "SELECT user_id FROM meals WHERE id = ?", (meal_id,)
                    ).fetchone()
                    target_id = (
                        str(uuid.uuid4())
                        if owner_row is not None and owner_row["user_id"] != user["id"]
                        else meal_id
                    )
                    conn.execute(
                        """
                        INSERT INTO meals (
                            id, user_id, name, latitude, longitude, rating,
                            companion, notes, eaten_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                            name = excluded.name,
                            latitude = excluded.latitude,
                            longitude = excluded.longitude,
                            rating = excluded.rating,
                            companion = excluded.companion,
                            notes = excluded.notes,
                            eaten_at = excluded.eaten_at,
                            updated_at = excluded.updated_at
                        WHERE meals.user_id = excluded.user_id
                        """,
                        (
                            target_id,
                            user["id"],
                            cleaned["name"],
                            cleaned["latitude"],
                            cleaned["longitude"],
                            cleaned["rating"],
                            cleaned["companion"],
                            cleaned["notes"],
                            cleaned["eaten_at"],
                            created_at,
                            updated_at,
                        ),
                    )
                total = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM meals WHERE user_id = ?", (user["id"],)
                ).fetchone()["cnt"]

            self.send_json(
                HTTPStatus.OK,
                {"addedOrUpdated": len(valid_items), "total": total},
            )
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        if not path.startswith("/api/meals/"):
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})
            return

        user = self.get_authenticated_user()
        if not user:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required."})
            return

        meal_id = path[len("/api/meals/") :].strip("/")
        if not meal_id:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Meal ID is required."})
            return

        body = self.read_json_body()
        if not isinstance(body, dict):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body."})
            return

        cleaned, err = validate_meal_payload(body)
        if err or cleaned is None:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": err or "Invalid input."})
            return

        now = utc_now_iso()
        with get_db() as conn:
            cur = conn.execute(
                """
                UPDATE meals
                SET name = ?, latitude = ?, longitude = ?, rating = ?,
                    companion = ?, notes = ?, eaten_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (
                    cleaned["name"],
                    cleaned["latitude"],
                    cleaned["longitude"],
                    cleaned["rating"],
                    cleaned["companion"],
                    cleaned["notes"],
                    cleaned["eaten_at"],
                    now,
                    meal_id,
                    user["id"],
                ),
            )
            if cur.rowcount == 0:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Meal record could not be found."})
                return
            row = conn.execute(
                "SELECT * FROM meals WHERE id = ? AND user_id = ?", (meal_id, user["id"])
            ).fetchone()

        self.send_json(HTTPStatus.OK, {"meal": row_to_meal(row)})

    def do_DELETE(self) -> None:
        path = urlparse(self.path).path
        user = self.get_authenticated_user()
        if not user:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required."})
            return

        if path == "/api/meals":
            with get_db() as conn:
                conn.execute("DELETE FROM meals WHERE user_id = ?", (user["id"],))
            self.send_json(HTTPStatus.OK, {"ok": True})
            return

        if path.startswith("/api/meals/"):
            meal_id = path[len("/api/meals/") :].strip("/")
            with get_db() as conn:
                conn.execute(
                    "DELETE FROM meals WHERE id = ? AND user_id = ?", (meal_id, user["id"])
                )
            self.send_json(HTTPStatus.OK, {"ok": True})
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})


def main() -> None:
    init_db()
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), BiteMapHandler)
    print(f"BiteMap Lite server running at http://127.0.0.1:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
