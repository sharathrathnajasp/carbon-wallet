/* =====================================================
   CARBON WALLET - js/track.js
   Runs only on track.html.
   Needs: js/common.js (loaded first by the HTML page).

   What this file does:
    1. Stops future dates and sets today as the default date
    2. Shows a live preview (emissions, carbon saved, points)
    3. Validates the form and shows messages next to each field
    4. Saves the commute and blocks double submissions
===================================================== */

(function () {
    "use strict";

    // Stop quietly if common.js is missing or this is not the Track page
    if (typeof CW === "undefined") {
        console.error("Carbon Wallet: common.js must load before track.js");
        return;
    }

    const form = CW.byId("commuteForm");
    if (!form) {
        return;
    }

    const dateInput = CW.byId("travel-date");
    const distanceInput = CW.byId("distance");
    const transportInput = CW.byId("transport");
    const saveButton = CW.byId("saveCommute");

    const SAVE_TEXT = "Save My Commute";

    // Which error element belongs to which field
    const FIELDS = {
        date: { input: dateInput, errorId: "dateError" },
        distance: { input: distanceInput, errorId: "distanceError" },
        transport: { input: transportInput, errorId: "transportError" }
    };

    let isSaving = false;   // true while a save is in progress (blocks double clicks)


    // =====================================
    // 1. DATE SETUP
    // =====================================

    function setDateLimits() {
        // Future dates cannot be picked in the calendar
        dateInput.max = CW.getToday();
    }

    function setDefaultDate() {
        dateInput.value = CW.getToday();
    }


    // =====================================
    // 2. READ THE FORM
    // =====================================

    function getValues() {
        return {
            date: dateInput.value,
            distance: distanceInput.value,
            transport: transportInput.value
        };
    }


    // =====================================
    // 3. ERROR MESSAGES
    // =====================================

    function setFieldError(name, message) {
        const field = FIELDS[name];
        CW.setText(field.errorId, message || "");

        if (message) {
            field.input.setAttribute("aria-invalid", "true");
        } else {
            field.input.removeAttribute("aria-invalid");
        }
    }

    // errors = { date: "...", distance: "...", transport: "..." } (any may be missing)
    function showErrors(errors) {
        Object.keys(FIELDS).forEach(function (name) {
            setFieldError(name, errors[name]);
        });
    }

    function clearErrors() {
        showErrors({});
    }

    // Moves the cursor to the first field that has an error
    function focusFirstError(errors) {
        const order = ["date", "distance", "transport"];
        for (let i = 0; i < order.length; i++) {
            if (errors[order[i]]) {
                FIELDS[order[i]].input.focus();
                return;
            }
        }
    }

    // After the user starts fixing a field, re-check just that field
    function recheckField(name) {
        if (!FIELDS[name].input.hasAttribute("aria-invalid")) {
            return;   // no error is showing, nothing to update
        }
        const result = CW.validateCommute(getValues());
        setFieldError(name, result.errors[name]);
    }


    // =====================================
    // 4. LIVE PREVIEW
    // =====================================

    // Rule-based tips (same advice as the original project)
    function getTip(transport, distance) {

        if (transport === "") {
            return "Select your transport mode to receive a smart travel suggestion.";
        }
        if (transport === "walking") {
            return "Excellent choice! Walking produces zero direct travel emissions. Keep it up!";
        }
        if (transport === "bicycle") {
            return "Great choice! Cycling is an eco-friendly way to travel.";
        }
        if (transport === "car" && distance > 0 && distance <= CW.SHORT_TRIP_KM) {
            return "For short journeys, consider walking or cycling instead of using a car.";
        }
        if (transport === "car") {
            return "Consider using public transport or carpooling to reduce your emissions.";
        }
        if (transport === "motorcycle") {
            return "For short journeys, consider walking or cycling when practical.";
        }
        if (transport === "bus" || transport === "metro") {
            return "Good choice! Public transportation helps reduce emissions per passenger.";
        }
        if (transport === "carpool") {
            return "Great! Sharing a ride helps reduce emissions per passenger.";
        }
        return "";
    }

    function updatePreview() {
        const transport = transportInput.value;
        const distance = Number(distanceInput.value);

        const distanceOk =
            distanceInput.value !== "" &&
            Number.isFinite(distance) &&
            distance >= CW.MIN_DISTANCE &&
            distance <= CW.MAX_DISTANCE;

        const ready = distanceOk && CW.isValidTransport(transport);

        CW.setHidden("previewResults", !ready);
        CW.setHidden("previewPlaceholder", ready);

        if (ready) {
            CW.setText("previewEmissions",
                CW.formatKg(CW.calculateEmissions(distance, transport), 3));
            CW.setText("previewSaved",
                CW.formatKg(CW.calculateCarbonSaved(distance, transport), 3));
            CW.setText("previewPoints",
                CW.calculateRewardPoints(transport) + " points");
        }

        CW.setText("previewTip", getTip(transport, distanceOk ? distance : 0));
    }


    // =====================================
    // 5. SAVE THE COMMUTE
    // =====================================

    function setSaving(saving) {
        isSaving = saving;
        saveButton.disabled = saving;
        saveButton.textContent = saving ? "Saving..." : SAVE_TEXT;
    }

    async function handleSubmit(event) {
        event.preventDefault();   // stop the page from reloading

        // Ignore extra clicks / Enter presses while a save is running
        if (isSaving) {
            return;
        }

        setDateLimits();          // in case the page was left open past midnight
        CW.clearMessage("formMessage");

        const values = getValues();
        const check = CW.validateCommute(values);
        showErrors(check.errors);

        if (!check.valid) {
            CW.showMessage("formMessage",
                "Please fix the highlighted fields and try again.", "error");
            focusFirstError(check.errors);
            return;
        }

        setSaving(true);

        try {
            const record = await CW.store.add(values);

            CW.showMessage("formMessage",
                "Commute saved! " + CW.formatKm(record.distance) + " by " +
                CW.getTransportLabel(record.transport) + ": " +
                CW.formatKg(record.emissions, 3) + " estimated CO₂, " +
                record.points + " reward points earned.",
                "success");

            // Get the form ready for the next journey
            form.reset();
            setDefaultDate();
            clearErrors();
            updatePreview();
        }
        catch (error) {
            console.error("Carbon Wallet: could not save commute.", error);

            if (error.errors) {
                showErrors(error.errors);
                focusFirstError(error.errors);
                CW.showMessage("formMessage",
                    "Please fix the highlighted fields and try again.", "error");
            } else {
                CW.showMessage("formMessage",
                    "Sorry, your commute could not be saved. Please try again.", "error");
            }
        }
        finally {
            setSaving(false);
        }
    }


    // =====================================
    // 6. START UP
    // =====================================

    setDateLimits();
    setDefaultDate();
    updatePreview();

    form.addEventListener("submit", handleSubmit);

    // Live preview while the user types or chooses
    distanceInput.addEventListener("input", function () {
        updatePreview();
        recheckField("distance");
    });

    transportInput.addEventListener("change", function () {
        updatePreview();
        recheckField("transport");
    });

    dateInput.addEventListener("input", function () {
        recheckField("date");
    });

    dateInput.addEventListener("change", function () {
        recheckField("date");
    });

    // Refresh the "latest allowed date" whenever the date box is clicked
    dateInput.addEventListener("focus", setDateLimits);

})();