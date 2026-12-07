/* =====================================================
   CARBON WALLET - js/insights.js
   Runs only on insights.html.
   Needs: js/common.js (loaded first by the HTML page).

   TWO kinds of recommendations on this page:
     1. RULE-BASED: fixed rules applied in the browser (instant, no AI).
     2. AI COACH: written by Google Gemini through the Flask server
        (POST /api/insights/ai). If the AI is unavailable, the
        rule-based recommendations are shown automatically instead.

   What this file does:
    1. Fills the summary cards and the "commuting patterns" cards
    2. Builds rule-based recommendations
    3. Asks the AI coach (loading state, timestamp, fallback)
===================================================== */

(function () {
    "use strict";

    // Stop quietly if common.js is missing or this is not the Insights page
    if (typeof CW === "undefined") {
        console.error("Carbon Wallet: common.js must load before insights.js");
        return;
    }

    const ruleContainer = CW.byId("aiSuggestion");       // rule-based cards go here
    const ruleButton = CW.byId("generateInsights");
    const aiContainer = CW.byId("aiCoachResult");        // AI cards go here
    const aiButton = CW.byId("askAiCoach");

    if (!ruleContainer || !ruleButton) {
        return;
    }

    const WEEKLY_SUSTAINABLE_TARGET = 5;   // sustainable journeys per week
    const MAX_RECOMMENDATIONS = 6;
    const LOADING_DELAY_MS = 400;          // short pause so the loading state is visible
    const AI_TIMEOUT_MS = 70000;           // the AI can be slow

    let allRecords = [];
    let hasGenerated = false;              // true after the rule-based button was used once
    let aiBusy = false;


    // =====================================
    // 1. SMALL HELPERS
    // =====================================

    function plural(count, one, many) {
        return count + " " + (count === 1 ? one : many);
    }

    // Emissions saved if one journey had been made with a different mode
    function savingIfSwitched(record, newMode) {
        const newEmissions = CW.calculateEmissions(record.distance, newMode);
        return Math.max(0, record.emissions - newEmissions);
    }

    function sumSavings(records, newMode) {
        return records.reduce(function (sum, record) {
            return sum + savingIfSwitched(record, newMode);
        }, 0);
    }

    function sumDistance(records) {
        return records.reduce(function (sum, record) {
            return sum + record.distance;
        }, 0);
    }

    function sumEmissions(records) {
        return records.reduce(function (sum, record) {
            return sum + record.emissions;
        }, 0);
    }

    function isFuelMode(transport) {
        return transport === "car" || transport === "motorcycle";
    }

    function pause(milliseconds) {
        return new Promise(function (resolve) {
            setTimeout(resolve, milliseconds);
        });
    }


    // =====================================
    // 2. SUMMARY AND PATTERN CARDS
    // =====================================

    function showSummary(records) {
        const totals = CW.calculateTotals(records);

        CW.setText("insightEmissions", CW.formatKg(totals.emissions, 3));
        CW.setText("insightCarbonSaved", CW.formatKg(totals.carbonSaved, 3));
        CW.setText("greenCommutes", String(totals.greenCount));
    }

    function showPatterns(records) {
        const total = records.length;

        if (total === 0) {
            CW.setText("patternTopMode", "No data yet");
            CW.setText("patternTopModeNote", "Record journeys to see your pattern.");
            CW.setText("patternHighestMode", "No data yet");
            CW.setText("patternHighestModeNote", "The mode producing the most CO₂ overall.");
            CW.setText("patternShortTrips", "0");
            CW.setText("patternSustainableShare", "0%");
            return;
        }

        // Most used mode
        const counts = CW.countByMode(records);
        const modesByCount = Object.keys(counts).sort(function (a, b) {
            return counts[b] - counts[a] || a.localeCompare(b);
        });
        const topMode = modesByCount[0];

        CW.setText("patternTopMode", CW.getTransportLabelWithIcon(topMode));
        CW.setText("patternTopModeNote",
            plural(counts[topMode], "journey", "journeys") + " of " + total +
            " (" + Math.round((counts[topMode] / total) * 100) + "%)");

        // Highest-emission mode
        const perMode = CW.sumEmissionsByMode(records);
        const emittingModes = Object.keys(perMode)
            .filter(function (mode) { return perMode[mode] > 0; })
            .sort(function (a, b) { return perMode[b] - perMode[a]; });

        if (emittingModes.length === 0) {
            CW.setText("patternHighestMode", "None");
            CW.setText("patternHighestModeNote",
                "All your journeys had zero emissions. Great job!");
        } else {
            const worst = emittingModes[0];
            const totalEmissions = sumEmissions(records);
            CW.setText("patternHighestMode", CW.getTransportLabelWithIcon(worst));
            CW.setText("patternHighestModeNote",
                CW.formatKg(perMode[worst], 3) + " (" +
                Math.round((perMode[worst] / totalEmissions) * 100) + "% of your emissions)");
        }

        // Short car / motorcycle trips
        const shortTrips = records.filter(function (record) {
            return isFuelMode(record.transport) && record.distance <= CW.SHORT_TRIP_KM;
        });
        CW.setText("patternShortTrips", String(shortTrips.length));

        // Share of sustainable journeys
        const sustainable = CW.calculateTotals(records).sustainableCount;
        CW.setText("patternSustainableShare",
            Math.round((sustainable / total) * 100) + "%");
    }


    // =====================================
    // 3. THE RULES (rule-based recommendations, no AI)
    // Each rule looks at the records and may add a recommendation:
    //   { priority, icon, title, message, reason }
    // Higher priority = shown first.
    // =====================================

    function buildRecommendations(records) {
        const recommendations = [];
        const total = records.length;
        const totals = CW.calculateTotals(records);

        // ---- Rule 1: short car / motorcycle trips ----
        const shortTrips = records.filter(function (record) {
            return isFuelMode(record.transport) && record.distance <= CW.SHORT_TRIP_KM;
        });

        if (shortTrips.length > 0) {
            const saved = sumEmissions(shortTrips);
            const bonusPoints = shortTrips.length * CW.REWARD_POINTS.walking;

            recommendations.push({
                priority: 90,
                icon: "🚶",
                title: "Walk or cycle your short trips",
                message:
                    "Walking or cycling these short journeys would avoid about " +
                    CW.formatKg(saved, 3) + " of CO₂ and could earn up to " +
                    bonusPoints + " reward points.",
                reason:
                    plural(shortTrips.length, "journey", "journeys") +
                    " by car or motorcycle " + (shortTrips.length === 1 ? "was" : "were") +
                    " " + CW.SHORT_TRIP_KM + " km or less (" +
                    CW.formatKm(sumDistance(shortTrips)) + " in total)."
            });
        }

        // ---- Rule 2: longer car trips ----
        const longCar = records.filter(function (record) {
            return record.transport === "car" && record.distance > CW.SHORT_TRIP_KM;
        });

        if (longCar.length > 0) {
            const viaMetro = sumSavings(longCar, "metro");
            const viaCarpool = sumSavings(longCar, "carpool");

            recommendations.push({
                priority: 80,
                icon: "🚇",
                title: "Try metro, bus or carpool for longer car journeys",
                message:
                    "For the same journeys, a carpool would save about " +
                    CW.formatKg(viaCarpool, 3) + " of CO₂, and the metro (where a route exists) about " +
                    CW.formatKg(viaMetro, 3) + ".",
                reason:
                    plural(longCar.length, "car journey", "car journeys") + " over " +
                    CW.SHORT_TRIP_KM + " km produced " + CW.formatKg(sumEmissions(longCar), 3) +
                    " of CO₂ (" + CW.formatKm(sumDistance(longCar)) + " in total). " +
                    "These savings are estimates."
            });
        }

        // ---- Rule 3: longer motorcycle trips ----
        const longBike = records.filter(function (record) {
            return record.transport === "motorcycle" && record.distance > CW.SHORT_TRIP_KM;
        });

        if (longBike.length > 0) {
            const viaMetro = sumSavings(longBike, "metro");
            const viaBus = sumSavings(longBike, "bus");

            recommendations.push({
                priority: 70,
                icon: "🏍️",
                title: "Consider the metro instead of a motorcycle for suitable journeys",
                message:
                    "Taking the metro for these journeys would save about " +
                    CW.formatKg(viaMetro, 3) + " of CO₂ (about " + CW.formatKg(viaBus, 3) +
                    " by bus) and earn reward points that motorcycle journeys do not.",
                reason:
                    plural(longBike.length, "motorcycle journey", "motorcycle journeys") +
                    " over " + CW.SHORT_TRIP_KM + " km produced " +
                    CW.formatKg(sumEmissions(longBike), 3) + " of CO₂. " +
                    "These savings are estimates."
            });
        }

        // ---- Rule 4: this week compared with the week before ----
        const today = CW.getToday();
        const lastWeek = CW.getLastNDates(7, today);
        const weekBefore = CW.getLastNDates(7, CW.addDays(today, -7));

        const thisWeekRecords = CW.filterByDateRange(records, lastWeek[0], lastWeek[6]);
        const prevWeekRecords = CW.filterByDateRange(records, weekBefore[0], weekBefore[6]);

        const thisWeekEmissions = sumEmissions(thisWeekRecords);
        const prevWeekEmissions = sumEmissions(prevWeekRecords);

        if (thisWeekRecords.length > 0 && prevWeekRecords.length > 0 && prevWeekEmissions > 0) {
            const change = ((thisWeekEmissions - prevWeekEmissions) / prevWeekEmissions) * 100;
            const rounded = Math.round(Math.abs(change));

            const reasonText =
                "Last 7 days: " + CW.formatKg(thisWeekEmissions, 3) +
                " from " + plural(thisWeekRecords.length, "journey", "journeys") +
                ". The 7 days before: " + CW.formatKg(prevWeekEmissions, 3) +
                " from " + plural(prevWeekRecords.length, "journey", "journeys") + ".";

            if (change > 10) {
                recommendations.push({
                    priority: 75,
                    icon: "📈",
                    title: "Your emissions went up this week",
                    message:
                        "Your estimated emissions are about " + rounded +
                        "% higher than the previous 7 days. Look at which journeys added the most.",
                    reason: reasonText
                });
            } else if (change < -10) {
                recommendations.push({
                    priority: 40,
                    icon: "📉",
                    title: "Your emissions went down this week",
                    message:
                        "Your estimated emissions are about " + rounded +
                        "% lower than the previous 7 days. Keep it up!",
                    reason: reasonText
                });
            }
        }

        // ---- Rule 5: weekly sustainable target ----
        const weekSustainable = CW.calculateTotals(thisWeekRecords).sustainableCount;

        if (weekSustainable < WEEKLY_SUSTAINABLE_TARGET) {
            const left = WEEKLY_SUSTAINABLE_TARGET - weekSustainable;
            recommendations.push({
                priority: 60,
                icon: "🎯",
                title: "Reach your weekly sustainable target",
                message:
                    "Make " + plural(left, "more sustainable journey", "more sustainable journeys") +
                    " in the next few days (walking, bicycle, metro, bus or carpool) to reach " +
                    WEEKLY_SUSTAINABLE_TARGET + " this week.",
                reason:
                    "You have " + plural(weekSustainable, "sustainable journey", "sustainable journeys") +
                    " in the last 7 days. The weekly target is " + WEEKLY_SUSTAINABLE_TARGET + "."
            });
        } else {
            recommendations.push({
                priority: 35,
                icon: "✅",
                title: "Weekly target reached",
                message: "You have met your weekly sustainable commuting target. Well done!",
                reason:
                    "You have " + plural(weekSustainable, "sustainable journey", "sustainable journeys") +
                    " in the last 7 days, and the target is " + WEEKLY_SUSTAINABLE_TARGET + "."
            });
        }

        // ---- Rule 6: monthly goal pace ----
        const now = CW.parseDate(today);
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const expectedByNow = Math.floor((CW.MONTHLY_GOAL_TARGET * now.getDate()) / daysInMonth);
        const monthKey = CW.getMonthKey(today);
        const monthSustainable = CW.calculateTotals(records.filter(function (record) {
            return CW.getMonthKey(record.date) === monthKey;
        })).sustainableCount;

        if (monthSustainable < CW.MONTHLY_GOAL_TARGET && monthSustainable < expectedByNow) {
            recommendations.push({
                priority: 65,
                icon: "🗓️",
                title: "You are behind your monthly eco goal",
                message:
                    "Choosing a sustainable option for more of your journeys will help you catch up " +
                    "with the goal of " + CW.MONTHLY_GOAL_TARGET + " sustainable journeys this month.",
                reason:
                    "You have " + monthSustainable + " sustainable journeys this month. " +
                    "To be on pace by day " + now.getDate() + " of " + daysInMonth +
                    ", you would need about " + expectedByNow + "."
            });
        }

        // ---- Rule 7: praise for a high sustainable share ----
        if (total >= 3) {
            const share = Math.round((totals.sustainableCount / total) * 100);
            if (share >= 70) {
                recommendations.push({
                    priority: 30,
                    icon: "🌟",
                    title: "Great sustainable habits",
                    message:
                        "Most of your journeys are sustainable. Keep choosing walking, cycling " +
                        "and public transport whenever you can.",
                    reason:
                        totals.sustainableCount + " of your " + total + " journeys (" + share +
                        "%) were walking, bicycle, metro, bus or carpool."
                });
            }
        }

        // ---- Fallback: no other rule found anything ----
        if (recommendations.length === 0) {
            recommendations.push({
                priority: 1,
                icon: "🌱",
                title: "Keep recording your journeys",
                message:
                    "Nothing stands out yet. Keep recording your commutes and your " +
                    "recommendations will become more useful.",
                reason: "Your " + plural(total, "journey", "journeys") +
                    " did not match any of the current rules."
            });
        }

        recommendations.sort(function (a, b) {
            return b.priority - a.priority;
        });

        return recommendations.slice(0, MAX_RECOMMENDATIONS);
    }


    // =====================================
    // 4. SHOWING RECOMMENDATION CARDS
    // (used by both the rule-based part and the AI coach)
    // All text is inserted as plain text, never as HTML.
    // =====================================

    function makeCard(recommendation) {
        const card = document.createElement("article");
        card.className = "recommendation";

        const title = document.createElement("h3");
        title.textContent = recommendation.icon + " " + recommendation.title;

        const message = document.createElement("p");
        message.textContent = recommendation.message;

        const reason = document.createElement("p");
        reason.className = "recommendation-reason";
        reason.textContent = "Why: " + recommendation.reason;

        card.appendChild(title);
        card.appendChild(message);
        card.appendChild(reason);

        return card;
    }

    function showCards(target, list) {
        target.innerHTML = "";
        list.forEach(function (recommendation) {
            target.appendChild(makeCard(recommendation));
        });
    }

    function showRuleBased(records) {
        showCards(ruleContainer, buildRecommendations(records));

        CW.setText("insightsTimestamp",
            "Generated on " + CW.formatTimestamp(new Date()) +
            " using rule-based analysis of " + plural(records.length, "journey", "journeys") +
            " (not AI).");
    }


    // =====================================
    // 5. RULE-BASED BUTTON
    // =====================================

    async function handleGenerate() {
        if (ruleButton.disabled) {
            return;
        }

        ruleButton.disabled = true;
        CW.showMessage("aiStatus", "Analysing your journeys...", "info");
        CW.setText("insightsTimestamp", "");

        try {
            allRecords = await CW.store.getAll();
            await pause(LOADING_DELAY_MS);

            showSummary(allRecords);
            showPatterns(allRecords);
            CW.setHidden("insightsEmptyState", allRecords.length > 0);

            if (allRecords.length === 0) {
                CW.showMessage("aiStatus",
                    "Record at least one commute first, then generate your recommendations.",
                    "info");
                return;
            }

            showRuleBased(allRecords);
            hasGenerated = true;

            CW.showMessage("aiStatus",
                allRecords.length < 3
                    ? "Recommendations ready. They will get better as you record more journeys."
                    : "Your recommendations are ready.",
                "success");
        }
        catch (error) {
            console.error("Carbon Wallet: could not generate insights.", error);
            CW.showMessage("aiStatus",
                "Sorry, your recommendations could not be generated. Please try again.",
                "error");
        }
        finally {
            ruleButton.disabled = false;
        }
    }

    ruleButton.addEventListener("click", handleGenerate);


    // =====================================
    // 6. AI COACH BUTTON
    // The browser only talks to OUR server. The server holds the secret
    // Gemini key and does the real call. If anything goes wrong, the
    // rule-based recommendations are shown instead.
    // =====================================

    async function handleAskAi() {
        if (aiBusy) {
            return;
        }

        aiBusy = true;
        aiButton.disabled = true;
        CW.showMessage("aiCoachStatus",
            "Asking the AI coach... this can take up to a minute.", "info");
        CW.setText("aiCoachTimestamp", "");

        try {
            if (allRecords.length === 0) {
                allRecords = await CW.store.getAll();
            }

            if (allRecords.length === 0) {
                CW.setHidden("insightsEmptyState", false);
                CW.showMessage("aiCoachStatus",
                    "Record at least one commute first, then ask the AI coach.", "info");
                return;
            }

            const data = await CW.api("/insights/ai",
                { method: "POST", timeout: AI_TIMEOUT_MS });

            showCards(aiContainer, data.recommendations);

            CW.setText("aiCoachTimestamp",
                "Written by Google Gemini (" + data.model + ") on " +
                CW.formatTimestamp(new Date(data.generatedAt)) + " from " +
                plural(data.journeysAnalysed, "journey", "journeys") +
                ". AI advice can contain mistakes, and savings are estimates.");

            CW.showMessage("aiCoachStatus", "Your AI recommendations are ready.", "success");
        }
        catch (error) {
            console.error("Carbon Wallet: the AI coach failed.", error);

            // Fallback: show the rule-based advice so the page is still useful
            aiContainer.innerHTML = "";
            const note = document.createElement("p");
            note.textContent =
                "The AI coach is not available right now. Your rule-based recommendations " +
                "further down this page still work.";
            aiContainer.appendChild(note);

            if (allRecords.length > 0) {
                showRuleBased(allRecords);
                hasGenerated = true;
            }

            CW.showMessage("aiCoachStatus",
                (error.message || "The AI coach could not answer.") +
                " Showing rule-based recommendations instead.",
                "error");
        }
        finally {
            aiBusy = false;
            aiButton.disabled = false;
        }
    }

    if (aiButton && aiContainer) {
        aiButton.addEventListener("click", handleAskAi);
    }


    // =====================================
    // 7. START UP
    // =====================================

    // Loads the data and refreshes the cards. If the user has already
    // generated rule-based recommendations, they are refreshed too.
    async function loadData() {
        try {
            allRecords = await CW.store.getAll();

            showSummary(allRecords);
            showPatterns(allRecords);
            CW.setHidden("insightsEmptyState", allRecords.length > 0);

            if (hasGenerated && allRecords.length > 0) {
                showRuleBased(allRecords);
            }
        }
        catch (error) {
            console.error("Carbon Wallet: could not load insights.", error);
            CW.showMessage("aiStatus",
                "Sorry, your commute data could not be loaded. Please refresh the page.",
                "error");
        }
    }

    loadData();

    // Update if the data changes in another tab, or after the Back button
    window.addEventListener("storage", loadData);

    window.addEventListener("pageshow", function (event) {
        if (event.persisted) {
            loadData();
        }
    });

})();