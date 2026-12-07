/* =====================================================
   CARBON WALLET - js/analytics.js
   Runs only on analytics.html.
   Needs: Chart.js and js/common.js (both loaded first by the HTML page).

   What this file does:
    1. Loads all commutes and applies the chosen time period
    2. Fills the four statistic cards
    3. Draws three charts: daily line, transport doughnut, monthly bar
    4. Shows empty states when there is nothing to draw
===================================================== */

(function () {
    "use strict";

    // Stop quietly if common.js is missing or this is not the Analytics page
    if (typeof CW === "undefined") {
        console.error("Carbon Wallet: common.js must load before analytics.js");
        return;
    }

    if (!CW.byId("analyticsOverview")) {
        return;
    }

    const rangeSelect = CW.byId("analyticsRange");
    const fromInput = CW.byId("analyticsFrom");
    const toInput = CW.byId("analyticsTo");

    let allRecords = [];                                   // every saved commute
    const charts = { daily: null, transport: null, monthly: null };

    // One fixed colour per transport mode so colours never change between filters
    const MODE_COLORS = {
        walking: "#84cc16",
        bicycle: "#65a30d",
        metro: "#0e7490",
        bus: "#2e8b57",
        carpool: "#7c3aed",
        motorcycle: "#f59e0b",
        car: "#b91c1c"
    };

    const GREEN = "#166534";


    // =====================================
    // 1. TIME PERIOD
    // Returns { from, to, label } or { error }
    // from / to are "YYYY-MM-DD" text, or "" for "no limit"
    // =====================================

    function getRange() {
        const choice = rangeSelect.value;
        const today = CW.getToday();

        if (choice === "all") {
            return { from: "", to: "", label: "Showing all recorded journeys." };
        }

        if (choice === "custom") {
            const from = fromInput.value;
            const to = toInput.value;

            if (from && to && from > to) {
                return { error: "The start date must be on or before the end date." };
            }
            if ((from && from > today) || (to && to > today)) {
                return { error: "Dates in the future cannot contain any journeys." };
            }

            if (from && to) {
                return { from: from, to: to,
                    label: "Showing journeys from " + CW.formatDate(from) +
                        " to " + CW.formatDate(to) + "." };
            }
            if (from) {
                return { from: from, to: "",
                    label: "Showing journeys from " + CW.formatDate(from) + " onwards." };
            }
            if (to) {
                return { from: "", to: to,
                    label: "Showing journeys up to " + CW.formatDate(to) + "." };
            }
            return { from: "", to: "",
                label: "Showing all recorded journeys. Choose a start and/or end date to narrow the range." };
        }

        // "7", "30" or "90" = last N days including today
        const days = Number(choice);
        const from = CW.addDays(today, -(days - 1));
        return { from: from, to: today,
            label: "Showing the last " + days + " days (" +
                CW.formatDate(from) + " to " + CW.formatDate(today) + ")." };
    }


    // =====================================
    // 2. STATISTIC CARDS
    // =====================================

    function showTotals(records) {
        const totals = CW.calculateTotals(records);

        CW.setText("analyticsEmissions", CW.formatKg(totals.emissions, 3));
        CW.setText("analyticsCarbonSaved", CW.formatKg(totals.carbonSaved, 3));
        CW.setText("analyticsDistance", CW.formatKm(totals.distance));
        CW.setText("analyticsCommutes", String(totals.count));
    }


    // =====================================
    // 3. CHART HELPERS
    // =====================================

    function destroyChart(name) {
        if (charts[name]) {
            charts[name].destroy();
            charts[name] = null;
        }
    }

    // Shows the chart (hides its empty message) or the opposite
    function showChartArea(canvasId, emptyId, hasData) {
        const canvas = CW.byId(canvasId);
        if (canvas && canvas.parentElement) {
            canvas.parentElement.hidden = !hasData;
        }
        CW.setHidden(emptyId, hasData);
    }

    function setCanvasLabel(canvasId, text) {
        const canvas = CW.byId(canvasId);
        if (canvas) {
            canvas.setAttribute("aria-label", text);
        }
    }

    // Axis settings shared by the line and bar charts
    function makeScales() {
        return {
            y: {
                beginAtZero: true,
                title: { display: true, text: "kg CO₂e" }
            }
        };
    }

    function makeKgTooltip() {
        return {
            callbacks: {
                label: function (context) {
                    return " " + CW.formatKg(context.parsed.y, 3);
                }
            }
        };
    }


    // =====================================
    // 4. THE THREE CHARTS
    // =====================================

    // Line chart: emissions on each day that has journeys
    function drawDailyChart(records) {
        destroyChart("daily");

        const perDay = CW.sumEmissionsByDay(records);
        const days = Object.keys(perDay).sort();
        const hasData = days.length > 0;

        showChartArea("dailyEmissionsChart", "dailyChartEmpty", hasData);

        if (!hasData) {
            setCanvasLabel("dailyEmissionsChart", "Line chart of daily carbon emissions: no data.");
            return;
        }

        const values = days.map(function (day) {
            return CW.roundTo(perDay[day], 4);
        });

        const highestIndex = values.indexOf(Math.max.apply(null, values));
        setCanvasLabel("dailyEmissionsChart",
            "Line chart of daily carbon emissions for " + days.length +
            " days. Highest day: " + CW.formatDate(days[highestIndex]) +
            " with " + CW.formatKg(values[highestIndex], 3) + ".");

        charts.daily = new Chart(CW.byId("dailyEmissionsChart"), {
            type: "line",
            data: {
                labels: days.map(CW.formatShortDate),
                datasets: [{
                    label: "Daily CO₂ emissions (kg)",
                    data: values,
                    borderColor: GREEN,
                    backgroundColor: "rgba(22, 101, 52, 0.15)",
                    fill: true,
                    tension: 0.3,
                    pointRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: makeScales(),
                plugins: { tooltip: makeKgTooltip() }
            }
        });
    }

    // Doughnut: emissions share of each transport mode
    function drawTransportChart(records) {
        destroyChart("transport");

        const perMode = CW.sumEmissionsByMode(records);

        // Walking and bicycle have 0 emissions, so they have no slice
        const modes = Object.keys(perMode)
            .filter(function (mode) { return perMode[mode] > 0; })
            .sort(function (a, b) { return perMode[b] - perMode[a]; });

        const hasData = modes.length > 0;

        // Say WHY the chart is empty
        CW.setText("transportChartEmpty", records.length === 0
            ? "No data available for the transport chart."
            : "All journeys in this period were walking or bicycle, so there are no emissions to show. Great job!");

        showChartArea("transportEmissionsChart", "transportChartEmpty", hasData);

        if (!hasData) {
            setCanvasLabel("transportEmissionsChart",
                "Doughnut chart of emissions by transport mode: no emissions to show.");
            return;
        }

        const values = modes.map(function (mode) {
            return CW.roundTo(perMode[mode], 4);
        });
        const total = values.reduce(function (sum, value) { return sum + value; }, 0);

        setCanvasLabel("transportEmissionsChart",
            "Doughnut chart of emissions by transport mode. Largest source: " +
            CW.getTransportLabel(modes[0]) + " with " + CW.formatKg(values[0], 3) + ".");

        charts.transport = new Chart(CW.byId("transportEmissionsChart"), {
            type: "doughnut",
            data: {
                labels: modes.map(CW.getTransportLabel),
                datasets: [{
                    data: values,
                    backgroundColor: modes.map(function (mode) { return MODE_COLORS[mode]; }),
                    borderColor: "#ffffff",
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: "bottom" },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                const percent = Math.round((context.parsed / total) * 100);
                                return " " + context.label + ": " +
                                    CW.formatKg(context.parsed, 3) + " (" + percent + "%)";
                            }
                        }
                    }
                }
            }
        });
    }

    // Bar chart: emissions in each month
    function drawMonthlyChart(records) {
        destroyChart("monthly");

        const perMonth = CW.sumEmissionsByMonth(records);
        const months = Object.keys(perMonth).sort();
        const hasData = months.length > 0;

        showChartArea("monthlyEmissionsChart", "monthlyChartEmpty", hasData);

        if (!hasData) {
            setCanvasLabel("monthlyEmissionsChart", "Bar chart of monthly carbon emissions: no data.");
            return;
        }

        const values = months.map(function (month) {
            return CW.roundTo(perMonth[month], 4);
        });

        setCanvasLabel("monthlyEmissionsChart",
            "Bar chart of monthly carbon emissions for " + months.length +
            (months.length === 1 ? " month." : " months."));

        charts.monthly = new Chart(CW.byId("monthlyEmissionsChart"), {
            type: "bar",
            data: {
                labels: months.map(CW.formatMonth),
                datasets: [{
                    label: "Monthly CO₂ emissions (kg)",
                    data: values,
                    backgroundColor: "#2e8b57",
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: makeScales(),
                plugins: { tooltip: makeKgTooltip() }
            }
        });
    }


    // =====================================
    // 5. DRAW EVERYTHING
    // =====================================

    function render() {
        const range = getRange();

        if (range.error) {
            CW.showMessage("analyticsMessage", range.error, "error");
            return;   // keep showing the previous results
        }

        CW.clearMessage("analyticsMessage");

        const records = CW.filterByDateRange(allRecords, range.from, range.to);

        CW.setText("analyticsRangeLabel",
            range.label + " (" + records.length +
            (records.length === 1 ? " journey)" : " journeys)"));

        CW.setHidden("analyticsEmptyState", records.length > 0);

        showTotals(records);

        // If Chart.js could not load (for example no internet), still show the numbers
        if (typeof Chart === "undefined") {
            showChartArea("dailyEmissionsChart", "dailyChartEmpty", false);
            showChartArea("transportEmissionsChart", "transportChartEmpty", false);
            showChartArea("monthlyEmissionsChart", "monthlyChartEmpty", false);
            CW.showMessage("analyticsMessage",
                "The chart library could not be loaded. Check your internet connection and refresh the page.",
                "error");
            return;
        }

        drawDailyChart(records);
        drawTransportChart(records);
        drawMonthlyChart(records);
    }

    async function loadAndRender() {
        try {
            allRecords = await CW.store.getAll();
            render();
        }
        catch (error) {
            console.error("Carbon Wallet: could not load analytics.", error);
            CW.showMessage("analyticsMessage",
                "Sorry, your commute data could not be loaded. Please refresh the page.",
                "error");
        }
    }


    // =====================================
    // 6. CONTROLS
    // =====================================

    function updateDateLimits() {
        const today = CW.getToday();
        fromInput.max = today;
        toInput.max = today;
    }

    function updateCustomVisibility() {
        CW.setHidden("customRange", rangeSelect.value !== "custom");
    }

    rangeSelect.addEventListener("change", function () {
        updateCustomVisibility();
        render();
    });

    fromInput.addEventListener("change", render);
    toInput.addEventListener("change", render);

    // Pressing Enter inside the filter must not reload the page
    CW.byId("rangeForm").addEventListener("submit", function (event) {
        event.preventDefault();
    });

    CW.byId("resetRange").addEventListener("click", function () {
        rangeSelect.value = "all";
        fromInput.value = "";
        toInput.value = "";
        updateCustomVisibility();
        render();
    });


    // =====================================
    // 7. START UP
    // =====================================

    updateDateLimits();
    updateCustomVisibility();
    loadAndRender();

    // Update if the data changes in another tab, or after the Back button
    window.addEventListener("storage", loadAndRender);

    window.addEventListener("pageshow", function (event) {
        if (event.persisted) {
            loadAndRender();
        }
    });

})();