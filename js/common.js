/* =====================================================
   CARBON WALLET - js/common.js
   Shared code used by ALL pages. Loaded first on every page.
   Everything is stored in one global object called CW,
   so other scripts call things like CW.calculateEmissions(...)

   VERSION 2: commutes are now saved on the Flask server
   (in MySQL), per logged-in user. The page scripts did not
   change, because they only talk to CW.store.

   Sections:
    1. Constants (emission factors, points, rules)
    2. Calculations
    3. Date helpers
    4. Formatting helpers
    5. Validation
    6. Login session (CW.auth) and server calls (CW.api)
    7. Data storage (CW.store, now talks to the server)
    8. Totals and grouping helpers
    9. Page helpers (safe DOM functions, login check, user bar)
   10. Public object CW
===================================================== */

(function () {
    "use strict";


    // =====================================
    // 1. CONSTANTS
    // =====================================

    // Estimated emissions in kg CO2e per passenger-kilometre
    const EMISSION_FACTORS = {
        walking: 0,
        bicycle: 0,
        bus: 0.0138,
        metro: 0.0059,
        motorcycle: 0.0345,
        car: 0.0643,
        carpool: 0.03215
    };

    // Reward points earned per journey
    const REWARD_POINTS = {
        walking: 20,
        bicycle: 20,
        metro: 15,
        bus: 10,
        carpool: 8,
        motorcycle: 0,
        car: 0
    };

    // Carbon-saved baseline = the same journey made by car
    const CAR_FACTOR = EMISSION_FACTORS.car;

    const TRANSPORT_LABELS = {
        walking: "Walking",
        bicycle: "Bicycle",
        bus: "Bus",
        metro: "Metro / Train",
        motorcycle: "Motorcycle",
        car: "Car",
        carpool: "Carpool"
    };

    const TRANSPORT_ICONS = {
        walking: "🚶",
        bicycle: "🚲",
        bus: "🚌",
        metro: "🚇",
        motorcycle: "🏍️",
        car: "🚗",
        carpool: "🚘"
    };

    // Green journey = walking or bicycle
    const GREEN_MODES = ["walking", "bicycle"];

    // Sustainable journey = any mode that earns reward points
    const SUSTAINABLE_MODES = ["walking", "bicycle", "metro", "bus", "carpool"];

    const MIN_DISTANCE = 0.1;
    const MAX_DISTANCE = 1000;
    const SHORT_TRIP_KM = 5;          // used by Smart Insights
    const MONTHLY_GOAL_TARGET = 20;   // sustainable journeys per month

    // Where the Flask server lives.
    // On your Mac (localhost) the local server is used.
    // PRODUCTION_API_URL stays empty until the backend is deployed (Phase 6).
    const LOCAL_API_URL = "http://127.0.0.1:5001/api";
    const PRODUCTION_API_URL = "https://carbon-wallet-production.up.railway.app/api";
    const API_TIMEOUT_MS = 30000;

    const TOKEN_KEY = "carbonWallet.token";
    const USER_KEY = "carbonWallet.user";
    const LOGIN_PAGE = "login.html";
    const HOME_PAGE = "index.html";


    // =====================================
    // 2. CALCULATIONS
    // =====================================

    function isValidTransport(transport) {
        return Object.prototype.hasOwnProperty.call(EMISSION_FACTORS, transport);
    }

    // Rounds to a number of decimal places (avoids 0.30000000000000004)
    function roundTo(value, decimals) {
        const factor = Math.pow(10, decimals);
        return Math.round((value + Number.EPSILON) * factor) / factor;
    }

    // Emissions = Distance x Emission Factor
    function calculateEmissions(distance, transport) {
        if (!isValidTransport(transport)) {
            return 0;
        }
        return roundTo(Number(distance) * EMISSION_FACTORS[transport], 6);
    }

    function calculateRewardPoints(transport) {
        if (!isValidTransport(transport)) {
            return 0;
        }
        return REWARD_POINTS[transport];
    }

    // Carbon saved = max(0, distance x 0.0643 - actual emissions)
    // This is an ESTIMATE compared with a car journey, not a measured value.
    function calculateCarbonSaved(distance, transport) {
        const baseline = Number(distance) * CAR_FACTOR;
        const actual = calculateEmissions(distance, transport);
        return roundTo(Math.max(0, baseline - actual), 6);
    }

    function isGreenMode(transport) {
        return GREEN_MODES.indexOf(transport) !== -1;
    }

    function isSustainableMode(transport) {
        return SUSTAINABLE_MODES.indexOf(transport) !== -1;
    }


    // =====================================
    // 3. DATE HELPERS
    // Dates are always text like "2026-12-02" (local date, no time zones).
    // =====================================

    function pad(number) {
        return String(number).padStart(2, "0");
    }

    function dateToString(dateObject) {
        return dateObject.getFullYear() + "-" +
            pad(dateObject.getMonth() + 1) + "-" +
            pad(dateObject.getDate());
    }

    function getToday() {
        return dateToString(new Date());
    }

    // "2026-12-02" -> Date object at local midnight
    function parseDate(text) {
        const parts = text.split("-");
        return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    }

    // True only for real calendar dates in YYYY-MM-DD format
    function isValidDateString(text) {
        if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
            return false;
        }
        return dateToString(parseDate(text)) === text;
    }

    function addDays(text, days) {
        const d = parseDate(text);
        d.setDate(d.getDate() + days);
        return dateToString(d);
    }

    // The last n dates ending today, oldest first
    function getLastNDates(n, endDate) {
        const end = endDate || getToday();
        const dates = [];
        for (let i = n - 1; i >= 0; i--) {
            dates.push(addDays(end, -i));
        }
        return dates;
    }

    // "2026-12-02" -> "2026-12"
    function getMonthKey(text) {
        return text.slice(0, 7);
    }

    // "2026-12-02" -> "02 Dec 2026"
    function formatDate(text) {
        return parseDate(text).toLocaleDateString("en-IN",
            { day: "2-digit", month: "short", year: "numeric" });
    }

    // "2026-12-02" -> "02 Dec"
    function formatShortDate(text) {
        return parseDate(text).toLocaleDateString("en-IN",
            { day: "2-digit", month: "short" });
    }

    // "2026-12" -> "Dec 2026"
    function formatMonth(monthKey) {
        const parts = monthKey.split("-");
        return new Date(Number(parts[0]), Number(parts[1]) - 1, 1)
            .toLocaleDateString("en-IN", { month: "short", year: "numeric" });
    }

    // Date object -> "02 Dec 2026, 3:45 pm" (for "generated at" messages)
    function formatTimestamp(dateObject) {
        return dateObject.toLocaleString("en-IN", {
            day: "2-digit", month: "short", year: "numeric",
            hour: "numeric", minute: "2-digit"
        });
    }


    // =====================================
    // 4. FORMATTING HELPERS
    // =====================================

    function formatKg(value, decimals) {
        const places = decimals === undefined ? 3 : decimals;
        return Number(value).toFixed(places) + " kg";
    }

    function formatKm(value) {
        return roundTo(Number(value), 2) + " km";
    }

    function getTransportLabel(transport) {
        return TRANSPORT_LABELS[transport] || transport;
    }

    // "🚌 Bus"
    function getTransportLabelWithIcon(transport) {
        return (TRANSPORT_ICONS[transport] || "") + " " + getTransportLabel(transport);
    }

    // Makes text safe to put inside innerHTML
    function escapeHtml(text) {
        return String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }


    // =====================================
    // 5. VALIDATION
    // One function used by the Track page AND the History edit form.
    // (The server checks the same rules again: never trust the browser alone.)
    // Returns { valid: true/false, errors: { date, distance, transport } }
    // =====================================

    function validateCommute(input) {
        const errors = {};

        // Date
        if (!input || !input.date) {
            errors.date = "Please choose the travel date.";
        } else if (!isValidDateString(input.date)) {
            errors.date = "Please enter a valid date.";
        } else if (input.date > getToday()) {
            errors.date = "The travel date cannot be in the future.";
        }

        // Distance
        const rawDistance = input ? input.distance : "";
        const distance = Number(rawDistance);

        if (rawDistance === "" || rawDistance === null || rawDistance === undefined) {
            errors.distance = "Please enter the travel distance.";
        } else if (!Number.isFinite(distance)) {
            errors.distance = "Distance must be a number.";
        } else if (distance < MIN_DISTANCE) {
            errors.distance = "Distance must be at least " + MIN_DISTANCE + " km.";
        } else if (distance > MAX_DISTANCE) {
            errors.distance = "Distance cannot be more than " + MAX_DISTANCE + " km.";
        }

        // Transport
        const transport = input ? String(input.transport || "").toLowerCase() : "";
        if (transport === "") {
            errors.transport = "Please choose a transport mode.";
        } else if (!isValidTransport(transport)) {
            errors.transport = "Please choose a transport mode from the list.";
        }

        return { valid: Object.keys(errors).length === 0, errors: errors };
    }


    // =====================================
    // 6. LOGIN SESSION (CW.auth) AND SERVER CALLS (CW.api)
    // =====================================

    // The token proves who you are. It is kept in the browser's localStorage.
    let memoryToken = "";     // used only if the browser blocks localStorage
    let memoryUser = null;
    let redirecting = false;  // true once we have started moving to the login page

    // A promise that never finishes. Used while the browser is moving to the
    // login page, so page scripts do not show confusing error messages.
    function neverFinishes() {
        return new Promise(function () {});
    }

    // Reads the expiry time stored inside the token (no secret is needed to read it)
    function tokenIsFresh(token) {
        try {
            const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
            const exp = JSON.parse(atob(payload)).exp;
            return typeof exp === "number" && exp * 1000 > Date.now() + 5000;
        } catch (error) {
            return false;
        }
    }

    function readStored(key) {
        try {
            return localStorage.getItem(key);
        } catch (error) {
            return null;
        }
    }

    function writeStored(key, value) {
        try {
            if (value === null) {
                localStorage.removeItem(key);
            } else {
                localStorage.setItem(key, value);
            }
        } catch (error) {
            // storage blocked: the in-memory copy below is used instead
        }
    }

    const auth = {

        getToken: function () {
            return readStored(TOKEN_KEY) || memoryToken || "";
        },

        getUser: function () {
            try {
                const text = readStored(USER_KEY);
                return text ? JSON.parse(text) : memoryUser;
            } catch (error) {
                return memoryUser;
            }
        },

        isLoggedIn: function () {
            const token = auth.getToken();
            return token !== "" && tokenIsFresh(token);
        },

        saveSession: function (token, user) {
            memoryToken = token;
            memoryUser = user;
            writeStored(TOKEN_KEY, token);
            writeStored(USER_KEY, JSON.stringify(user));
        },

        clearSession: function () {
            memoryToken = "";
            memoryUser = null;
            writeStored(TOKEN_KEY, null);
            writeStored(USER_KEY, null);
        },

        logout: function () {
            auth.clearSession();
            redirecting = true;
            window.location.replace(LOGIN_PAGE);
        }
    };

    function redirectToLogin() {
        if (redirecting) {
            return;
        }
        auth.clearSession();
        redirecting = true;
        window.location.replace(LOGIN_PAGE);
    }

    // Which server address to use
    function getApiBase() {
        const host = window.location.hostname;
        const onThisMac = host === "localhost" || host === "127.0.0.1" || host === "";
        return onThisMac ? LOCAL_API_URL : PRODUCTION_API_URL;
    }

    // Talks to the Flask server.
    //   CW.api("/commutes")                               -> GET
    //   CW.api("/commutes", { method: "POST", body: {} }) -> POST with JSON
    // Returns the server's JSON. On failure it throws an Error with:
    //   error.message  (a friendly sentence)
    //   error.errors   (field messages, if the server sent them)
    //   error.status   (HTTP status number; 0 = could not reach the server)
    async function api(path, options) {
        const settings = options || {};
        const needsLogin = settings.auth !== false;

        if (redirecting) {
            return neverFinishes();
        }

        if (needsLogin && !auth.isLoggedIn()) {
            redirectToLogin();
            return neverFinishes();
        }

        const base = getApiBase();
        if (!base) {
            const notReady = new Error("The server address has not been set up yet.");
            notReady.status = 0;
            throw notReady;
        }

        const headers = { "Accept": "application/json" };
        if (settings.body !== undefined) {
            headers["Content-Type"] = "application/json";
        }
        if (needsLogin) {
            headers["Authorization"] = "Bearer " + auth.getToken();
        }

        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, settings.timeout || API_TIMEOUT_MS);
        let response;
        try {
            response = await fetch(base + path, {
                method: settings.method || "GET",
                headers: headers,
                body: settings.body !== undefined ? JSON.stringify(settings.body) : undefined,
                signal: controller.signal
            });
        } catch (error) {
            const offline = new Error(
                "Could not reach the server. Check your internet connection and try again.");
            offline.status = 0;
            throw offline;
        } finally {
            clearTimeout(timer);
        }

        let data = {};
        try {
            data = await response.json();
        } catch (error) {
            data = {};
        }

        if (!response.ok) {
            // Logged in but the server says the token is bad or expired
            if (response.status === 401 && needsLogin) {
                redirectToLogin();
                return neverFinishes();
            }

            const failure = new Error(data.error || "Something went wrong. Please try again.");
            failure.status = response.status;
            failure.errors = data.errors || null;
            throw failure;
        }

        return data;
    }


    // =====================================
    // 7. DATA STORAGE (CW.store)
    // Same functions as before, but now they call the Flask server.
    // Every function is async (returns a Promise).
    // =====================================

    // Cleans one record from the server. Emissions and points are ALWAYS
    // recalculated from distance + transport, so every page uses the same rules.
    function normalizeRecord(raw) {
        if (!raw || typeof raw !== "object") {
            return null;
        }
        const transport = String(raw.transport || "").toLowerCase();
        const distance = Number(raw.distance);

        if (!isValidDateString(raw.date) || !Number.isFinite(distance) || !isValidTransport(transport)) {
            return null;
        }

        return {
            id: String(raw.id),
            date: raw.date,
            transport: transport,
            distance: distance,
            emissions: calculateEmissions(distance, transport),
            points: calculateRewardPoints(transport),
            createdAt: raw.createdAt || ""
        };
    }

    function makeValidationError(errors) {
        const error = new Error("Invalid commute details");
        error.errors = errors;
        return error;
    }

    // What we send to the server (it recalculates emissions and points itself)
    function toServerBody(input) {
        return {
            date: input.date,
            distance: Number(input.distance),
            transport: String(input.transport).toLowerCase()
        };
    }

    const store = {

        // "server" = saved on the Flask server in MySQL
        mode: "server",

        // All of this user's commutes, newest first
        async getAll() {
            const data = await api("/commutes");
            const records = (data.commutes || []).map(normalizeRecord).filter(Boolean);
            records.sort(function (a, b) {
                return b.date.localeCompare(a.date) ||
                    String(b.createdAt).localeCompare(String(a.createdAt));
            });
            return records;
        },

        // input = { date, distance, transport }
        async add(input) {
            const check = validateCommute(input);
            if (!check.valid) {
                throw makeValidationError(check.errors);
            }

            const data = await api("/commutes", { method: "POST", body: toServerBody(input) });
            return normalizeRecord(data.commute);
        },

        // Changes date / distance / transport of an existing commute
        async update(id, input) {
            const check = validateCommute(input);
            if (!check.valid) {
                throw makeValidationError(check.errors);
            }

            const data = await api("/commutes/" + encodeURIComponent(id),
                { method: "PUT", body: toServerBody(input) });
            return normalizeRecord(data.commute);
        },

        async remove(id) {
            await api("/commutes/" + encodeURIComponent(id), { method: "DELETE" });
        },

        // For testing only: deletes EVERY commute of the logged-in user
        async clearAll() {
            const records = await store.getAll();
            for (let i = 0; i < records.length; i++) {
                await store.remove(records[i].id);
            }
        }
    };


    // =====================================
    // 8. TOTALS AND GROUPING HELPERS
    // All take an array of records (from store.getAll()).
    // =====================================

    function calculateTotals(records) {
        const totals = {
            count: 0,
            distance: 0,
            emissions: 0,
            carbonSaved: 0,
            points: 0,
            greenCount: 0,
            sustainableCount: 0
        };

        records.forEach(function (record) {
            totals.count += 1;
            totals.distance += record.distance;
            totals.emissions += record.emissions;
            totals.carbonSaved += calculateCarbonSaved(record.distance, record.transport);
            totals.points += record.points;
            if (isGreenMode(record.transport)) {
                totals.greenCount += 1;
            }
            if (isSustainableMode(record.transport)) {
                totals.sustainableCount += 1;
            }
        });

        return totals;
    }

    // from / to are "YYYY-MM-DD" text or "" (empty = no limit). Both inclusive.
    function filterByDateRange(records, from, to) {
        return records.filter(function (record) {
            if (from && record.date < from) {
                return false;
            }
            if (to && record.date > to) {
                return false;
            }
            return true;
        });
    }

    // { "2026-12-01": 0.52, ... }
    function sumEmissionsByDay(records) {
        const result = {};
        records.forEach(function (record) {
            result[record.date] = (result[record.date] || 0) + record.emissions;
        });
        return result;
    }

    // { bus: 1.2, car: 3.4, ... }
    function sumEmissionsByMode(records) {
        const result = {};
        records.forEach(function (record) {
            result[record.transport] = (result[record.transport] || 0) + record.emissions;
        });
        return result;
    }

    // { "2026-12": 4.5, ... }
    function sumEmissionsByMonth(records) {
        const result = {};
        records.forEach(function (record) {
            const key = getMonthKey(record.date);
            result[key] = (result[key] || 0) + record.emissions;
        });
        return result;
    }

    // { bus: 4, car: 2, ... }  (number of journeys per mode)
    function countByMode(records) {
        const result = {};
        records.forEach(function (record) {
            result[record.transport] = (result[record.transport] || 0) + 1;
        });
        return result;
    }


    // =====================================
    // 9. PAGE HELPERS
    // Safe to call even if an element is missing from the page.
    // =====================================

    function byId(id) {
        return document.getElementById(id);
    }

    // Sets the text of an element. Returns false if the element is missing.
    function setText(id, text) {
        const element = byId(id);
        if (!element) {
            return false;
        }
        element.textContent = text;
        return true;
    }

    // Shows or hides an element using the HTML "hidden" attribute
    function setHidden(id, hidden) {
        const element = byId(id);
        if (element) {
            element.hidden = hidden;
        }
    }

    // type = "success", "error" or "info" (styled in style.css)
    function showMessage(id, text, type) {
        const element = byId(id);
        if (!element) {
            return;
        }
        element.textContent = text;
        element.className = text ? "message-" + (type || "info") : "";
    }

    function clearMessage(id) {
        showMessage(id, "", "info");
    }

    // Updates a progress bar: track = the bar with role="progressbar",
    // fill = the coloured part inside it. Returns the rounded percent.
    function setProgress(trackId, fillId, percent) {
        const safe = Math.max(0, Math.min(100, Math.round(percent)));
        const fill = byId(fillId);
        const track = byId(trackId);
        if (fill) {
            fill.style.width = safe + "%";
        }
        if (track) {
            track.setAttribute("aria-valuenow", String(safe));
        }
        return safe;
    }

    // login.html and register.html are the only pages that need no login
    function isPublicPage() {
        return Boolean(byId("loginForm") || byId("registerForm"));
    }

    // Footer note telling the user where the data is stored
    function showStorageNotice() {
        const element = byId("storageNotice");
        if (!element) {
            return;
        }
        element.textContent =
            "Your commutes are saved securely to your Carbon Wallet account.";
    }

    // "Hi, Name   [Log out]" under the navigation bar
    function showUserBar() {
        const header = document.querySelector("header");
        const user = auth.getUser();
        if (!header || !user || byId("userBar")) {
            return;
        }

        const bar = document.createElement("div");
        bar.className = "user-bar";
        bar.id = "userBar";

        const greeting = document.createElement("span");
        greeting.appendChild(document.createTextNode("Hi, "));
        const name = document.createElement("span");
        name.className = "user-name";
        name.textContent = user.name || "there";
        greeting.appendChild(name);

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Log out";
        button.addEventListener("click", auth.logout);

        bar.appendChild(greeting);
        bar.appendChild(button);
        header.appendChild(bar);
    }

    // Runs on every page once the HTML is ready
    function initPage() {
        showStorageNotice();

        if (isPublicPage()) {
            return;
        }

        // Every other page needs a login
        if (!auth.isLoggedIn()) {
            redirectToLogin();
            return;
        }

        showUserBar();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initPage);
    } else {
        initPage();
    }


    // =====================================
    // 10. PUBLIC OBJECT: window.CW
    // =====================================

    window.CW = {
        // constants
        EMISSION_FACTORS: EMISSION_FACTORS,
        REWARD_POINTS: REWARD_POINTS,
        CAR_FACTOR: CAR_FACTOR,
        TRANSPORT_LABELS: TRANSPORT_LABELS,
        GREEN_MODES: GREEN_MODES,
        SUSTAINABLE_MODES: SUSTAINABLE_MODES,
        MIN_DISTANCE: MIN_DISTANCE,
        MAX_DISTANCE: MAX_DISTANCE,
        SHORT_TRIP_KM: SHORT_TRIP_KM,
        MONTHLY_GOAL_TARGET: MONTHLY_GOAL_TARGET,

        // calculations
        calculateEmissions: calculateEmissions,
        calculateRewardPoints: calculateRewardPoints,
        calculateCarbonSaved: calculateCarbonSaved,
        isGreenMode: isGreenMode,
        isSustainableMode: isSustainableMode,
        isValidTransport: isValidTransport,
        roundTo: roundTo,

        // dates
        getToday: getToday,
        parseDate: parseDate,
        isValidDateString: isValidDateString,
        addDays: addDays,
        getLastNDates: getLastNDates,
        getMonthKey: getMonthKey,
        formatDate: formatDate,
        formatShortDate: formatShortDate,
        formatMonth: formatMonth,
        formatTimestamp: formatTimestamp,

        // formatting
        formatKg: formatKg,
        formatKm: formatKm,
        getTransportLabel: getTransportLabel,
        getTransportLabelWithIcon: getTransportLabelWithIcon,
        escapeHtml: escapeHtml,

        // validation, login, server calls and storage
        validateCommute: validateCommute,
        auth: auth,
        api: api,
        store: store,

        // totals and grouping
        calculateTotals: calculateTotals,
        filterByDateRange: filterByDateRange,
        sumEmissionsByDay: sumEmissionsByDay,
        sumEmissionsByMode: sumEmissionsByMode,
        sumEmissionsByMonth: sumEmissionsByMonth,
        countByMode: countByMode,

        // page helpers
        byId: byId,
        setText: setText,
        setHidden: setHidden,
        showMessage: showMessage,
        clearMessage: clearMessage,
        setProgress: setProgress
    };

})();
