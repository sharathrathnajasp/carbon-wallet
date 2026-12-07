"""
CARBON WALLET - backend/app.py
Step 3: database check + register + login + who-am-I + COMMUTE routes
        (list, add, edit, delete).
Every commute route needs a login token and only touches the
logged-in user's own commutes.
"""

import math
import os
import re
import ssl
from datetime import date, datetime, timedelta, timezone
from functools import wraps

import jwt
import pymysql
from dotenv import load_dotenv
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash
import time

from ai_insights import AiInsightError, get_ai_recommendations

# Read the private settings (passwords etc.) from the .env file
load_dotenv()

JWT_SECRET = os.getenv("JWT_SECRET")
if not JWT_SECRET:
    raise RuntimeError("JWT_SECRET is missing. Add it to backend/.env")

TOKEN_DAYS = 7   # how long a login stays valid
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# -----------------------------------------------------
# CALCULATION RULES
# These are the SAME numbers as js/common.js in the frontend.
# The server is the one that calculates emissions and points,
# so nobody can cheat by sending their own values.
# -----------------------------------------------------

# Estimated kg CO2e per passenger-kilometre
EMISSION_FACTORS = {
    "walking": 0,
    "bicycle": 0,
    "bus": 0.0138,
    "metro": 0.0059,
    "motorcycle": 0.0345,
    "car": 0.0643,
    "carpool": 0.03215,
}

# Reward points per journey
REWARD_POINTS = {
    "walking": 20,
    "bicycle": 20,
    "metro": 15,
    "bus": 10,
    "carpool": 8,
    "motorcycle": 0,
    "car": 0,
}

MIN_DISTANCE = 0.1
MAX_DISTANCE = 1000

app = Flask(__name__)

# CORS decides which websites may call this API from a browser.
# For now: pages running on this Mac, plus your Netlify site.
CORS(app, origins=[
    r"http://localhost:\d+",
    r"http://127\.0\.0\.1:\d+",
    "https://carbonwallet-srsp.netlify.app",
    "https://carbonwalletsrsp.netlify.app",
])


# -----------------------------------------------------
# HELPERS
# -----------------------------------------------------

def get_db():
    """Opens a new connection to MySQL using the settings in .env"""
    settings = {
        "host": os.getenv("DB_HOST", "localhost"),
        "port": int(os.getenv("DB_PORT", "3306")),
        "user": os.getenv("DB_USER"),
        "password": os.getenv("DB_PASSWORD"),
        "database": os.getenv("DB_NAME"),
        "charset": "utf8mb4",
        "connect_timeout": 15,
        "cursorclass": pymysql.cursors.DictCursor,  # rows come back as dictionaries
    }

    # Hosted databases: encrypt the connection. DB_SSL=require turns it on.
    # (This encrypts the traffic but does not check the server's certificate.)
    if os.getenv("DB_SSL", "").lower() == "require":
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        settings["ssl"] = context

    return pymysql.connect(**settings)


def db_run(sql, params=(), fetch=None):
    """
    Runs ONE query safely and closes the connection.
    The %s placeholders are filled in by the database driver, never by
    gluing text together, so nobody can inject SQL (SQL injection).

    fetch="all"    -> returns a list of rows
    fetch="one"    -> returns one row (or None)
    fetch="insert" -> returns the new row's id
    fetch=None     -> returns how many rows were changed (UPDATE / DELETE)
    """
    connection = get_db()
    try:
        with connection.cursor() as cursor:
            cursor.execute(sql, params)
            if fetch == "all":
                result = cursor.fetchall()
            elif fetch == "one":
                result = cursor.fetchone()
            elif fetch == "insert":
                result = cursor.lastrowid
            else:
                result = cursor.rowcount
        connection.commit()
        return result
    finally:
        connection.close()


def json_error(message, status, errors=None):
    """Every error from this API has the same shape: {"error": "...", "errors": {...}}"""
    body = {"error": message}
    if errors:
        body["errors"] = errors
    return jsonify(body), status


def read_json():
    """The JSON body of the request, or an empty dictionary if it is missing or wrong."""
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def public_user(row):
    """The only user details we ever send to the browser (never the password hash)."""
    return {"id": row["id"], "name": row["name"], "email": row["email"]}


def create_token(user_id):
    """A login token: proof of who you are, signed with JWT_SECRET, expires in 7 days."""
    payload = {
        "sub": str(user_id),
        "exp": datetime.now(timezone.utc) + timedelta(days=TOKEN_DAYS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def login_required(view):
    """Put @login_required above a route to make it need a valid login token."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return json_error("Please log in first.", 401)

        token = header[7:].strip()
        try:
            data = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
            g.user_id = int(data["sub"])
        except jwt.ExpiredSignatureError:
            return json_error("Your session has expired. Please log in again.", 401)
        except (jwt.InvalidTokenError, KeyError, ValueError):
            return json_error("Invalid login. Please log in again.", 401)

        return view(*args, **kwargs)
    return wrapper


# -----------------------------------------------------
# TEST ROUTES
# -----------------------------------------------------

@app.get("/api/health")
def health():
    """Is the server running?"""
    return jsonify({"status": "ok", "service": "Carbon Wallet API"})


@app.get("/api/db-check")
def db_check():
    """Can the server reach MySQL and see our two tables?"""
    try:
        users = db_run("SELECT COUNT(*) AS total FROM users", fetch="one")["total"]
        commutes = db_run("SELECT COUNT(*) AS total FROM commutes", fetch="one")["total"]

        return jsonify({
            "status": "ok",
            "database": os.getenv("DB_NAME"),
            "users": users,
            "commutes": commutes,
        })

    except Exception as error:
        # The real reason is printed in the Terminal, not sent to the browser
        print("Database check failed:", error)
        return jsonify({
            "status": "error",
            "message": "Could not connect to the database. See the Terminal for details.",
        }), 500


# -----------------------------------------------------
# REGISTER
# POST /api/register   body: {"name": "...", "email": "...", "password": "..."}
# -----------------------------------------------------

@app.post("/api/register")
def register():
    data = read_json()

    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    # Check the input
    errors = {}
    if not 1 <= len(name) <= 100:
        errors["name"] = "Please enter your name (up to 100 characters)."
    if len(email) > 255 or not EMAIL_PATTERN.match(email):
        errors["email"] = "Please enter a valid email address."
    if len(password) < 8:
        errors["password"] = "Password must be at least 8 characters."
    elif len(password) > 128:
        errors["password"] = "Password must be at most 128 characters."

    if errors:
        return json_error("Please correct the highlighted fields.", 400, errors)

    # Only a scrambled hash of the password is ever stored
    password_hash = generate_password_hash(password)

    try:
        user_id = db_run(
            "INSERT INTO users (name, email, password_hash) VALUES (%s, %s, %s)",
            (name, email, password_hash),
            fetch="insert",
        )

    except pymysql.err.IntegrityError:
        # The email column is UNIQUE, so MySQL refuses a duplicate
        return json_error("Please correct the highlighted fields.", 409,
                          {"email": "An account with this email already exists."})

    except Exception as error:
        print("Register failed:", error)
        return json_error("Sorry, we could not create your account. Please try again.", 500)

    user = {"id": user_id, "name": name, "email": email}
    return jsonify({"token": create_token(user_id), "user": user}), 201


# -----------------------------------------------------
# LOGIN
# POST /api/login   body: {"email": "...", "password": "..."}
# -----------------------------------------------------

@app.post("/api/login")
def login():
    data = read_json()

    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if not email or not password:
        return json_error("Please enter your email and password.", 400)

    try:
        row = db_run(
            "SELECT id, name, email, password_hash FROM users WHERE email = %s",
            (email,),
            fetch="one",
        )
    except Exception as error:
        print("Login failed:", error)
        return json_error("Sorry, we could not log you in. Please try again.", 500)

    # Same message for "no such email" and "wrong password",
    # so nobody can use this form to find out which emails are registered
    if row is None or not check_password_hash(row["password_hash"], password):
        return json_error("Incorrect email or password.", 401)

    return jsonify({"token": create_token(row["id"]), "user": public_user(row)})


# -----------------------------------------------------
# WHO AM I   (needs a valid login token)
# GET /api/me
# -----------------------------------------------------

@app.get("/api/me")
@login_required
def me():
    try:
        row = db_run("SELECT id, name, email FROM users WHERE id = %s",
                     (g.user_id,), fetch="one")
    except Exception as error:
        print("Me failed:", error)
        return json_error("Sorry, something went wrong. Please try again.", 500)

    if row is None:
        return json_error("This account no longer exists.", 401)

    return jsonify({"user": public_user(row)})


# -----------------------------------------------------
# COMMUTES: checking and formatting
# -----------------------------------------------------

def validate_commute(data):
    """
    Checks date, distance and transport from the browser.
    Returns (clean_values, errors). If errors is not empty, do not save.
    clean_values includes the emissions and points calculated HERE on the server.
    """
    errors = {}

    # ---- date ----
    travel_date = None
    raw_date = str(data.get("date", "")).strip()

    if not raw_date:
        errors["date"] = "Please choose the travel date."
    elif not DATE_PATTERN.match(raw_date):
        errors["date"] = "Please enter a valid date."
    else:
        try:
            travel_date = datetime.strptime(raw_date, "%Y-%m-%d").date()
        except ValueError:
            errors["date"] = "Please enter a valid date."
        else:
            # "+1 day" because the server's clock can be a few hours behind the
            # user's local date (for example a server on UTC and a user in India).
            if travel_date > date.today() + timedelta(days=1):
                errors["date"] = "The travel date cannot be in the future."

    # ---- distance ----
    distance = None
    raw_distance = data.get("distance")

    if raw_distance is None or raw_distance == "" or isinstance(raw_distance, bool):
        errors["distance"] = "Please enter the travel distance."
    else:
        try:
            distance = float(raw_distance)
        except (TypeError, ValueError):
            errors["distance"] = "Distance must be a number."
        else:
            if not math.isfinite(distance):
                errors["distance"] = "Distance must be a number."
            elif distance < MIN_DISTANCE:
                errors["distance"] = f"Distance must be at least {MIN_DISTANCE} km."
            elif distance > MAX_DISTANCE:
                errors["distance"] = f"Distance cannot be more than {MAX_DISTANCE} km."
            else:
                distance = round(distance, 3)

    # ---- transport ----
    transport = str(data.get("transport", "")).strip().lower()

    if transport == "":
        errors["transport"] = "Please choose a transport mode."
    elif transport not in EMISSION_FACTORS:
        errors["transport"] = "Please choose a transport mode from the list."

    if errors:
        return None, errors

    clean = {
        "date": travel_date,
        "distance": distance,
        "transport": transport,
        # Emissions = Distance x Emission Factor
        "emissions": round(distance * EMISSION_FACTORS[transport], 6),
        "points": REWARD_POINTS[transport],
    }
    return clean, {}


def commute_to_json(row):
    """Turns a database row into the same shape the frontend (common.js) uses."""
    return {
        "id": str(row["id"]),
        "date": row["travel_date"].isoformat(),
        "transport": row["transport"],
        "distance": float(row["distance"]),
        "emissions": float(row["emissions"]),
        "points": row["points"],
        "createdAt": row["created_at"].isoformat() if row["created_at"] else "",
    }


def get_own_commute(commute_id):
    """Loads one commute, but ONLY if it belongs to the logged-in user."""
    return db_run(
        "SELECT id, travel_date, transport, distance, emissions, points, created_at "
        "FROM commutes WHERE id = %s AND user_id = %s",
        (commute_id, g.user_id),
        fetch="one",
    )


# -----------------------------------------------------
# LIST MY COMMUTES
# GET /api/commutes
# -----------------------------------------------------

@app.get("/api/commutes")
@login_required
def list_commutes():
    try:
        rows = db_run(
            "SELECT id, travel_date, transport, distance, emissions, points, created_at "
            "FROM commutes WHERE user_id = %s "
            "ORDER BY travel_date DESC, created_at DESC, id DESC",
            (g.user_id,),
            fetch="all",
        )
    except Exception as error:
        print("List commutes failed:", error)
        return json_error("Sorry, your commutes could not be loaded. Please try again.", 500)

    return jsonify({"commutes": [commute_to_json(row) for row in rows]})


# -----------------------------------------------------
# ADD A COMMUTE
# POST /api/commutes   body: {"date": "2026-12-06", "distance": 5.5, "transport": "bus"}
# -----------------------------------------------------

@app.post("/api/commutes")
@login_required
def add_commute():
    clean, errors = validate_commute(read_json())
    if errors:
        return json_error("Please correct the highlighted fields.", 400, errors)

    try:
        new_id = db_run(
            "INSERT INTO commutes (user_id, travel_date, transport, distance, emissions, points) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (g.user_id, clean["date"], clean["transport"], clean["distance"],
             clean["emissions"], clean["points"]),
            fetch="insert",
        )
        row = get_own_commute(new_id)
    except Exception as error:
        print("Add commute failed:", error)
        return json_error("Sorry, your commute could not be saved. Please try again.", 500)

    return jsonify({"commute": commute_to_json(row)}), 201


# -----------------------------------------------------
# EDIT A COMMUTE
# PUT /api/commutes/<id>   body: same as adding
# -----------------------------------------------------

@app.put("/api/commutes/<int:commute_id>")
@login_required
def update_commute(commute_id):
    clean, errors = validate_commute(read_json())
    if errors:
        return json_error("Please correct the highlighted fields.", 400, errors)

    try:
        # Must exist AND belong to this user, otherwise "not found"
        if get_own_commute(commute_id) is None:
            return json_error("Commute not found.", 404)

        db_run(
            "UPDATE commutes SET travel_date = %s, transport = %s, distance = %s, "
            "emissions = %s, points = %s WHERE id = %s AND user_id = %s",
            (clean["date"], clean["transport"], clean["distance"],
             clean["emissions"], clean["points"], commute_id, g.user_id),
        )
        row = get_own_commute(commute_id)
    except Exception as error:
        print("Update commute failed:", error)
        return json_error("Sorry, your changes could not be saved. Please try again.", 500)

    return jsonify({"commute": commute_to_json(row)})


# -----------------------------------------------------
# DELETE A COMMUTE
# DELETE /api/commutes/<id>
# -----------------------------------------------------

@app.delete("/api/commutes/<int:commute_id>")
@login_required
def delete_commute(commute_id):
    try:
        deleted = db_run(
            "DELETE FROM commutes WHERE id = %s AND user_id = %s",
            (commute_id, g.user_id),
        )
    except Exception as error:
        print("Delete commute failed:", error)
        return json_error("Sorry, that commute could not be deleted. Please try again.", 500)

    if deleted == 0:
        return json_error("Commute not found.", 404)

    return jsonify({"deleted": str(commute_id)})

# -----------------------------------------------------
# AI RECOMMENDATIONS (Google Gemini, key stays on the server)
# POST /api/insights/ai   (needs a valid login token)
# -----------------------------------------------------

AI_LIMIT_PER_HOUR = 10    # protects the free Gemini quota
ai_calls = {}             # user_id -> times of recent requests


def ai_rate_limited(user_id):
    """True if this user already asked the AI too many times in the last hour."""
    now = time.time()
    recent = [t for t in ai_calls.get(user_id, []) if now - t < 3600]
    if len(recent) >= AI_LIMIT_PER_HOUR:
        ai_calls[user_id] = recent
        return True
    recent.append(now)
    ai_calls[user_id] = recent
    return False


@app.post("/api/insights/ai")
@login_required
def ai_insights():
    if ai_rate_limited(g.user_id):
        return json_error(
            "You have asked the AI coach a lot in the last hour. Please try again later.", 429)

    try:
        rows = db_run(
            "SELECT travel_date, transport, distance, emissions, points "
            "FROM commutes WHERE user_id = %s ORDER BY travel_date",
            (g.user_id,),
            fetch="all",
        )
    except Exception as error:
        print("AI insights: could not load commutes:", error)
        return json_error("Sorry, your commutes could not be loaded. Please try again.", 500)

    if not rows:
        return json_error("Record at least one commute first, then ask the AI coach.", 400)

    try:
        result = get_ai_recommendations(rows, EMISSION_FACTORS, REWARD_POINTS)
    except AiInsightError as error:
        return json_error(error.message, error.status)
    except Exception as error:
        print("AI insights failed:", error)
        return json_error("Sorry, the AI coach could not answer. Please try again.", 500)

    return jsonify(result)

# -----------------------------------------------------
# ERROR PAGES (always JSON, never an HTML error page)
# -----------------------------------------------------

@app.errorhandler(404)
def not_found(error):
    return json_error("That address does not exist.", 404)


@app.errorhandler(405)
def method_not_allowed(error):
    return json_error("That method is not allowed here.", 405)


@app.errorhandler(500)
def server_error(error):
    return json_error("Sorry, something went wrong on our side.", 500)

# TEMPORARY DIAGNOSTIC - delete after the Gemini location problem is solved
@app.route("/api/where-am-i")
def where_am_i():
    import requests

    result = {}

    for name, url in (("ipv4_only", "https://api.ipify.org"),
                      ("default_route", "https://api64.ipify.org")):
        try:
            result[name] = requests.get(url, timeout=8).text.strip()
        except Exception as error:
            result[name] = "failed: " + type(error).__name__

    try:
        info = requests.get("https://ipinfo.io/json", timeout=8).json()
        result["country"] = info.get("country")
        result["region"] = info.get("region")
        result["city"] = info.get("city")
        result["org"] = info.get("org")
    except Exception as error:
        result["geo"] = "failed: " + type(error).__name__

    return jsonify(result)

# -----------------------------------------------------
# START THE SERVER
# -----------------------------------------------------

if __name__ == "__main__":
    # Port 5001 (not 5000): newer Macs use 5000 for AirPlay.
    # debug=True restarts the server automatically when you save this file.
    app.run(host="127.0.0.1", port=5001, debug=True)
