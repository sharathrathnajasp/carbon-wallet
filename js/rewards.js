/* =====================================================
   CARBON WALLET - js/rewards.js
   Runs only on rewards.html.
   Needs: js/common.js (loaded first by the HTML page).

   What this file does:
    1. Fills the four reward summary cards
    2. Works out which achievements are locked or unlocked
       (and the date each one was completed)
    3. Shows progress towards the next milestone
    4. Shows the points history with a running total

   Achievements are always CALCULATED from the saved commutes,
   never stored separately. That keeps them consistent with the
   Dashboard and History pages.
===================================================== */

(function () {
    "use strict";

    // Stop quietly if common.js is missing or this is not the Rewards page
    if (typeof CW === "undefined") {
        console.error("Carbon Wallet: common.js must load before rewards.js");
        return;
    }

    if (!CW.byId("totalRewardPoints")) {
        return;
    }

    const HISTORY_COUNT = 10;


    // =====================================
    // 1. ACHIEVEMENT DEFINITIONS
    // "gain" says how much one journey adds towards the target.
    // Green journey = walking or bicycle.
    // Sustainable journey = any mode that earns points.
    // =====================================

    const ACHIEVEMENTS = [
        {
            id: "firstGreen",
            icon: "🌿",
            title: "First Green Step",
            target: 1,
            unit: "green journey",
            units: "green journeys",
            description: "Record your first walking or bicycle journey.",
            gain: function (record) { return CW.isGreenMode(record.transport) ? 1 : 0; },
            statusText: function (current, target, unlocked) {
                return unlocked ? "Achieved" : "Not achieved yet";
            }
        },
        {
            id: "greenExplorer",
            icon: "🚲",
            title: "Green Explorer",
            target: 5,
            unit: "green journey",
            units: "green journeys",
            description: "Complete 5 walking or bicycle journeys.",
            gain: function (record) { return CW.isGreenMode(record.transport) ? 1 : 0; },
            statusText: function (current, target) {
                return Math.min(current, target) + " / " + target + " journeys";
            }
        },
        {
            id: "ecoChampion",
            icon: "🌳",
            title: "Eco Champion",
            target: 10,
            unit: "sustainable journey",
            units: "sustainable journeys",
            description: "Complete 10 sustainable journeys.",
            gain: function (record) { return CW.isSustainableMode(record.transport) ? 1 : 0; },
            statusText: function (current, target) {
                return Math.min(current, target) + " / " + target + " journeys";
            }
        },
        {
            id: "sustainabilityStar",
            icon: "🏆",
            title: "Sustainability Star",
            target: 100,
            unit: "point",
            units: "points",
            description: "Earn 100 reward points.",
            gain: function (record) { return record.points; },
            statusText: function (current, target) {
                return Math.min(current, target) + " / " + target + " points";
            }
        }
    ];


    // =====================================
    // 2. CALCULATIONS
    // =====================================

    // Oldest journey first (ties broken by the time it was saved)
    function sortOldestFirst(records) {
        return records.slice().sort(function (a, b) {
            return a.date.localeCompare(b.date) ||
                String(a.createdAt).localeCompare(String(b.createdAt));
        });
    }

    // Walks through the journeys in order and records WHEN each target was reached.
    // Returns { current, target, unlocked, date, percent }
    function evaluateAchievement(achievement, oldestFirst) {
        let current = 0;
        let date = "";

        oldestFirst.forEach(function (record) {
            current += achievement.gain(record);
            if (!date && current >= achievement.target) {
                date = record.date;
            }
        });

        const unlocked = current >= achievement.target;
        const percent = unlocked
            ? 100
            : Math.floor((current / achievement.target) * 100);

        return {
            achievement: achievement,
            current: current,
            target: achievement.target,
            unlocked: unlocked,
            date: date,
            percent: percent
        };
    }


    // =====================================
    // 3. SUMMARY CARDS
    // =====================================

    function showSummary(records) {
        const totals = CW.calculateTotals(records);

        CW.setText("totalRewardPoints", String(totals.points));
        CW.setText("rewardSustainableCommutes", String(totals.sustainableCount));
        CW.setText("rewardGreenCommutes", String(totals.greenCount));
        CW.setText("rewardCarbonSaved", CW.formatKg(totals.carbonSaved, 3));
    }


    // =====================================
    // 4. ACHIEVEMENT CARDS
    // =====================================

    function showAchievement(result) {
        const a = result.achievement;
        const card = CW.byId(a.id + "Card");
        const badge = CW.byId(a.id + "Badge");
        const bar = CW.byId(a.id + "Progress");

        if (card) {
            card.classList.toggle("unlocked", result.unlocked);
            card.classList.toggle("locked", !result.unlocked);
        }

        if (badge) {
            badge.className = "badge " + (result.unlocked ? "badge-unlocked" : "badge-locked");
            badge.textContent = result.unlocked ? "✅ Unlocked" : "🔒 Locked";
        }

        if (bar) {
            bar.max = result.target;
            bar.value = Math.min(result.current, result.target);
        }

        CW.setText(a.id + "Status",
            a.statusText(result.current, result.target, result.unlocked));

        CW.setText(a.id + "Date",
            result.unlocked ? "Unlocked on " + CW.formatDate(result.date) : "");
    }


    // =====================================
    // 5. NEXT MILESTONE
    // The locked achievement you are closest to completing.
    // =====================================

    function showNextMilestone(results, hasRecords) {
        const locked = results.filter(function (result) { return !result.unlocked; });

        // Everything unlocked
        if (locked.length === 0) {
            CW.setText("nextMilestoneTitle", "🎉 All achievements unlocked!");
            CW.setText("nextMilestoneDescription",
                "Amazing work! Keep choosing sustainable journeys to keep your habit strong.");
            CW.setProgress("milestoneProgress", "progressFill", 100);
            CW.setText("progressText", "100% completed");
            return;
        }

        // No journeys yet: show the starting message
        if (!hasRecords) {
            CW.setText("nextMilestoneTitle", "Start Your Green Journey");
            CW.setText("nextMilestoneDescription",
                "Record a walking or bicycle journey to begin earning achievements.");
            CW.setProgress("milestoneProgress", "progressFill", 0);
            CW.setText("progressText", "0% completed");
            return;
        }

        // Highest progress first; ties keep the original order
        const next = locked
            .map(function (result, index) { return { result: result, index: index }; })
            .sort(function (x, y) {
                return (y.result.percent - x.result.percent) || (x.index - y.index);
            })[0].result;

        const a = next.achievement;
        const remaining = next.target - next.current;

        CW.setText("nextMilestoneTitle", a.icon + " " + a.title);
        CW.setText("nextMilestoneDescription",
            a.description + " You need " + remaining + " more " +
            (remaining === 1 ? a.unit : a.units) + " to unlock it.");

        CW.setProgress("milestoneProgress", "progressFill", next.percent);
        CW.setText("progressText",
            next.percent + "% completed (" + next.current + " of " + next.target + " " +
            (next.target === 1 ? a.unit : a.units) + ")");
    }


    // =====================================
    // 6. POINTS HISTORY
    // =====================================

    function makeCell(text) {
        const cell = document.createElement("td");
        cell.textContent = text;
        return cell;
    }

    function showPointsHistory(oldestFirst) {
        const body = CW.byId("pointsHistoryBody");
        if (!body) {
            return;
        }

        body.innerHTML = "";

        if (oldestFirst.length === 0) {
            const row = document.createElement("tr");
            const cell = makeCell("No points earned yet.");
            cell.colSpan = 4;
            row.appendChild(cell);
            body.appendChild(row);
            return;
        }

        // Running total is calculated from the very first journey
        let running = 0;
        const rows = oldestFirst.map(function (record) {
            running += record.points;
            return { record: record, total: running };
        });

        // Newest first, only the most recent few
        rows.slice(-HISTORY_COUNT).reverse().forEach(function (item) {
            const row = document.createElement("tr");

            row.appendChild(makeCell(CW.formatDate(item.record.date)));
            row.appendChild(makeCell(CW.getTransportLabelWithIcon(item.record.transport)));
            row.appendChild(makeCell(item.record.points > 0 ? "+" + item.record.points : "0"));
            row.appendChild(makeCell(String(item.total)));

            body.appendChild(row);
        });
    }


    // =====================================
    // 7. START UP
    // =====================================

    async function loadRewards() {
        CW.showMessage("rewardsMessage", "Loading your rewards...", "info");

        try {
            const records = await CW.store.getAll();
            const oldestFirst = sortOldestFirst(records);

            const results = ACHIEVEMENTS.map(function (achievement) {
                return evaluateAchievement(achievement, oldestFirst);
            });

            CW.clearMessage("rewardsMessage");

            showSummary(records);
            results.forEach(showAchievement);
            showNextMilestone(results, records.length > 0);
            showPointsHistory(oldestFirst);
        }
        catch (error) {
            console.error("Carbon Wallet: could not load rewards.", error);
            CW.showMessage("rewardsMessage",
                "Sorry, your rewards could not be loaded. Please refresh the page.",
                "error");
        }
    }

    loadRewards();

    // Update if the data changes in another tab, or after the Back button
    window.addEventListener("storage", loadRewards);

    window.addEventListener("pageshow", function (event) {
        if (event.persisted) {
            loadRewards();
        }
    });

})();