/* =====================================================
   CARBON WALLET - js/dashboard.js
   Runs only on index.html (the Dashboard).
   Needs: js/common.js (loaded first by the HTML page).

   What this file does:
    1. Loads all commutes
    2. Fills the four statistic cards
    3. Draws the "Last 7 Days" overview
    4. Shows progress towards the monthly eco goal
    5. Lists the five most recent commutes
    6. Shows the empty state when there are no commutes
===================================================== */

(function () {
    "use strict";

    // Stop quietly if common.js is missing or this is not the Dashboard
    if (typeof CW === "undefined") {
        console.error("Carbon Wallet: common.js must load before dashboard.js");
        return;
    }

    if (!CW.byId("overview")) {
        return;
    }

    const RECENT_COUNT = 5;


    // =====================================
    // 1. STATISTIC CARDS
    // =====================================

    function showTotals(records) {
        const totals = CW.calculateTotals(records);

        CW.setText("totalEmissions", CW.formatKg(totals.emissions, 3));
        CW.setText("carbonSaved", CW.formatKg(totals.carbonSaved, 3));
        CW.setText("rewardPoints", totals.points + " points");
        CW.setText("totalCommutes", String(totals.count));
    }


    // =====================================
    // 2. LAST 7 DAYS
    // =====================================

    // Makes one row: day label + bar + value
    function makeWeeklyRow(dateText, emissions, maxEmissions) {
        const row = document.createElement("div");
        row.className = "weekly-row";

        const label = document.createElement("span");
        label.className = "weekly-label";
        label.textContent = CW.formatShortDate(dateText);

        const track = document.createElement("div");
        track.className = "weekly-track";

        const fill = document.createElement("div");
        fill.className = "weekly-fill";
        fill.style.width = (maxEmissions > 0 ? (emissions / maxEmissions) * 100 : 0) + "%";
        track.appendChild(fill);

        const value = document.createElement("span");
        value.className = "weekly-value";
        value.textContent = CW.formatKg(emissions, 3);

        row.appendChild(label);
        row.appendChild(track);
        row.appendChild(value);

        return row;
    }

    function showWeekly(records) {
        const days = CW.getLastNDates(7);
        const weekRecords = CW.filterByDateRange(records, days[0], days[days.length - 1]);
        const totals = CW.calculateTotals(weekRecords);
        const perDay = CW.sumEmissionsByDay(weekRecords);

        CW.setText("weeklyEmissions", CW.formatKg(totals.emissions, 3));
        CW.setText("weeklyCommutes", String(totals.count));

        const container = CW.byId("weeklyBars");
        const hasJourneys = weekRecords.length > 0;

        CW.setHidden("weeklyEmpty", hasJourneys);

        if (!container) {
            return;
        }

        container.innerHTML = "";
        container.hidden = !hasJourneys;

        if (!hasJourneys) {
            return;
        }

        const maxEmissions = Math.max.apply(null, days.map(function (day) {
            return perDay[day] || 0;
        }));

        days.forEach(function (day) {
            container.appendChild(makeWeeklyRow(day, perDay[day] || 0, maxEmissions));
        });
    }


    // =====================================
    // 3. MONTHLY ECO GOAL
    // =====================================

    function showGoal(records) {
        const monthKey = CW.getMonthKey(CW.getToday());
        const target = CW.MONTHLY_GOAL_TARGET;

        const monthRecords = records.filter(function (record) {
            return CW.getMonthKey(record.date) === monthKey;
        });

        const done = CW.calculateTotals(monthRecords).sustainableCount;
        const percent = Math.min(100, (done / target) * 100);

        CW.setText("goalTitle", "Sustainable journeys in " + CW.formatMonth(monthKey));
        CW.setText("goalSummary", done + " of " + target + " sustainable journeys");
        CW.setProgress("goalProgress", "goalFill", percent);

        if (done >= target) {
            CW.setText("goalStatus", "🎉 Goal reached! Great work this month.");
        } else if (done === 0) {
            CW.setText("goalStatus",
                "Record a walking, bicycle, metro, bus or carpool journey to start your goal.");
        } else {
            const left = target - done;
            CW.setText("goalStatus",
                left + " more sustainable " + (left === 1 ? "journey" : "journeys") +
                " to reach this month's goal.");
        }
    }


    // =====================================
    // 4. RECENT COMMUTES
    // =====================================

    function makeCell(text) {
        const cell = document.createElement("td");
        cell.textContent = text;
        return cell;
    }

    function showRecent(records) {
        const body = CW.byId("recentCommutesBody");
        if (!body) {
            return;
        }

        body.innerHTML = "";

        if (records.length === 0) {
            const row = document.createElement("tr");
            const cell = makeCell("No commute records available yet.");
            cell.colSpan = 5;
            row.appendChild(cell);
            body.appendChild(row);
            return;
        }

        // records are already sorted newest first by CW.store.getAll()
        records.slice(0, RECENT_COUNT).forEach(function (record) {
            const row = document.createElement("tr");

            row.appendChild(makeCell(CW.formatDate(record.date)));
            row.appendChild(makeCell(CW.getTransportLabelWithIcon(record.transport)));
            row.appendChild(makeCell(CW.formatKm(record.distance)));
            row.appendChild(makeCell(CW.formatKg(record.emissions, 3)));
            row.appendChild(makeCell(String(record.points)));

            body.appendChild(row);
        });
    }


    // =====================================
    // 5. START UP
    // =====================================

    async function loadDashboard() {
        CW.showMessage("dashboardMessage", "Loading your data...", "info");

        try {
            const records = await CW.store.getAll();

            CW.clearMessage("dashboardMessage");
            CW.setHidden("dashboardEmptyState", records.length > 0);

            showTotals(records);
            showWeekly(records);
            showGoal(records);
            showRecent(records);
        }
        catch (error) {
            console.error("Carbon Wallet: could not load the dashboard.", error);
            CW.showMessage("dashboardMessage",
                "Sorry, your commute data could not be loaded. Please refresh the page.",
                "error");
        }
    }

    loadDashboard();

    // If the user changes data in another tab, update this page too
    window.addEventListener("storage", loadDashboard);

    // When the user comes back to this page with the Back button
    window.addEventListener("pageshow", function (event) {
        if (event.persisted) {
            loadDashboard();
        }
    });

})();