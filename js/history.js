/* =====================================================
   CARBON WALLET - js/history.js
   Runs only on history.html.
   Needs: js/common.js (loaded first by the HTML page).

   What this file does:
    1. Loads all commutes and shows the totals
    2. Search, transport filter, date range and sorting
    3. Pagination (10 journeys per page)
    4. Delete with a confirmation dialog
    5. Edit with a dialog (same validation as the Track page)
    6. CSV export of the journeys currently shown by the filters
===================================================== */

(function () {
    "use strict";

    // Stop quietly if common.js is missing or this is not the History page
    if (typeof CW === "undefined") {
        console.error("Carbon Wallet: common.js must load before history.js");
        return;
    }

    const body = CW.byId("historyBody");
    if (!body) {
        return;
    }

    const PAGE_SIZE = 10;

    const searchInput = CW.byId("historySearch");
    const transportFilter = CW.byId("transportFilter");
    const fromInput = CW.byId("historyFrom");
    const toInput = CW.byId("historyTo");
    const sortSelect = CW.byId("historySort");

    const deleteDialog = CW.byId("deleteDialog");
    const editDialog = CW.byId("editDialog");
    const editForm = CW.byId("editForm");

    const dialogsSupported =
        deleteDialog && editDialog && typeof deleteDialog.showModal === "function";

    let allRecords = [];        // every saved commute (newest first)
    let currentPage = 1;
    let pendingDeleteId = null; // commute waiting for delete confirmation
    let isSavingEdit = false;


    // =====================================
    // 1. TOTALS (always for ALL records, not the filtered ones)
    // =====================================

    function showTotals() {
        const totals = CW.calculateTotals(allRecords);

        CW.setText("historyTotalCommutes", String(totals.count));
        CW.setText("historyTotalDistance", CW.formatKm(totals.distance));
        CW.setText("historyTotalEmissions", CW.formatKg(totals.emissions, 3));
        CW.setText("historyTotalPoints", String(totals.points));
    }


    // =====================================
    // 2. FILTER AND SORT
    // =====================================

    // Text used by the search box for one record
    function getSearchText(record) {
        return [
            record.date,
            CW.formatDate(record.date),
            record.transport,
            CW.getTransportLabel(record.transport),
            String(record.distance)
        ].join(" ").toLowerCase();
    }

    // Returns { records } or { error }
    function getVisibleRecords() {
        const from = fromInput.value;
        const to = toInput.value;

        if (from && to && from > to) {
            return { error: "The 'From date' must be on or before the 'To date'." };
        }

        const words = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const mode = transportFilter.value;

        let records = CW.filterByDateRange(allRecords, from, to);

        if (mode !== "all") {
            records = records.filter(function (record) {
                return record.transport === mode;
            });
        }

        if (words.length > 0) {
            records = records.filter(function (record) {
                const text = getSearchText(record);
                return words.every(function (word) {
                    return text.indexOf(word) !== -1;
                });
            });
        }

        return { records: sortRecords(records, sortSelect.value) };
    }

    // Newest first is the tie-breaker so the order never jumps around
    function byNewest(a, b) {
        return b.date.localeCompare(a.date) ||
            String(b.createdAt).localeCompare(String(a.createdAt));
    }

    function sortRecords(records, order) {
        const sorted = records.slice();

        sorted.sort(function (a, b) {
            switch (order) {
                case "oldest":
                    return -byNewest(a, b);
                case "distanceHigh":
                    return (b.distance - a.distance) || byNewest(a, b);
                case "distanceLow":
                    return (a.distance - b.distance) || byNewest(a, b);
                case "emissionsHigh":
                    return (b.emissions - a.emissions) || byNewest(a, b);
                case "emissionsLow":
                    return (a.emissions - b.emissions) || byNewest(a, b);
                default:
                    return byNewest(a, b);
            }
        });

        return sorted;
    }


    // =====================================
    // 3. TABLE
    // =====================================

    function makeCell(text) {
        const cell = document.createElement("td");
        cell.textContent = text;
        return cell;
    }

    function makeMessageRow(text) {
        const row = document.createElement("tr");
        const cell = makeCell(text);
        cell.colSpan = 6;
        row.appendChild(cell);
        return row;
    }

    function makeActionButtons(record) {
        const cell = document.createElement("td");
        const description = CW.formatDate(record.date) + " by " +
            CW.getTransportLabel(record.transport);

        if (dialogsSupported) {
            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.className = "table-btn btn-secondary";
            editButton.textContent = "Edit";
            editButton.setAttribute("aria-label", "Edit commute on " + description);
            editButton.addEventListener("click", function () {
                openEditDialog(record);
            });
            cell.appendChild(editButton);
        }

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "table-btn btn-delete";
        deleteButton.textContent = "Delete";
        deleteButton.setAttribute("aria-label", "Delete commute on " + description);
        deleteButton.addEventListener("click", function () {
            askToDelete(record);
        });
        cell.appendChild(deleteButton);

        return cell;
    }

    function makeRow(record) {
        const row = document.createElement("tr");

        row.appendChild(makeCell(CW.formatDate(record.date)));
        row.appendChild(makeCell(CW.getTransportLabelWithIcon(record.transport)));
        row.appendChild(makeCell(CW.formatKm(record.distance)));
        row.appendChild(makeCell(CW.formatKg(record.emissions, 4)));
        row.appendChild(makeCell(String(record.points)));
        row.appendChild(makeActionButtons(record));

        return row;
    }

    function updatePagination(totalPages) {
        CW.setHidden("historyPagination", totalPages <= 1);
        CW.setText("historyPageInfo", "Page " + currentPage + " of " + totalPages);

        const previous = CW.byId("historyPrev");
        const next = CW.byId("historyNext");
        if (previous) {
            previous.disabled = currentPage <= 1;
        }
        if (next) {
            next.disabled = currentPage >= totalPages;
        }
    }

    function render() {
        const result = getVisibleRecords();

        if (result.error) {
            CW.showMessage("historyMessage", result.error, "error");
            return;   // keep showing the previous table
        }

        const records = result.records;
        const totalPages = Math.max(1, Math.ceil(records.length / PAGE_SIZE));

        if (currentPage > totalPages) {
            currentPage = totalPages;
        }

        const start = (currentPage - 1) * PAGE_SIZE;
        const pageRecords = records.slice(start, start + PAGE_SIZE);

        body.innerHTML = "";

        if (allRecords.length === 0) {
            body.appendChild(makeMessageRow("No commute records available yet."));
            CW.setText("historyResultCount", "");
        } else if (records.length === 0) {
            body.appendChild(makeMessageRow("No journeys match your filters."));
            CW.setText("historyResultCount",
                "No journeys match your filters (" + allRecords.length + " recorded in total).");
        } else {
            pageRecords.forEach(function (record) {
                body.appendChild(makeRow(record));
            });

            let text = "Showing " + (start + 1) + "–" + (start + pageRecords.length) +
                " of " + records.length + (records.length === 1 ? " journey" : " journeys");
            if (records.length !== allRecords.length) {
                text += " (filtered from " + allRecords.length + ")";
            }
            CW.setText("historyResultCount", text + ".");
        }

        updatePagination(totalPages);
    }


    // =====================================
    // 4. DELETE
    // =====================================

    function askToDelete(record) {
        const description = CW.formatDate(record.date) + ", " +
            CW.getTransportLabel(record.transport) + ", " + CW.formatKm(record.distance);

        if (!dialogsSupported) {
            if (window.confirm("Delete this commute? " + description)) {
                deleteCommute(record.id);
            }
            return;
        }

        pendingDeleteId = record.id;
        CW.setText("deleteDialogText",
            "You are about to delete: " + description + ". This action cannot be undone.");

        deleteDialog.returnValue = "";   // so pressing Esc is never read as "confirm"
        deleteDialog.showModal();
    }

    async function deleteCommute(id) {
        try {
            await CW.store.remove(id);
            await loadRecords();
            CW.showMessage("historyMessage", "Commute deleted.", "success");
        }
        catch (error) {
            console.error("Carbon Wallet: could not delete commute.", error);
            CW.showMessage("historyMessage",
                "Sorry, that commute could not be deleted. Please try again.", "error");
        }
    }

    if (dialogsSupported) {
        deleteDialog.addEventListener("close", function () {
            const id = pendingDeleteId;
            pendingDeleteId = null;

            if (deleteDialog.returnValue === "confirm" && id) {
                deleteCommute(id);
            }
        });
    }


    // =====================================
    // 5. EDIT
    // =====================================

    function openEditDialog(record) {
        CW.byId("editId").value = record.id;
        CW.byId("editDate").value = record.date;
        CW.byId("editDate").max = CW.getToday();
        CW.byId("editDistance").value = record.distance;
        CW.byId("editTransport").value = record.transport;

        CW.setText("editError", "");
        editDialog.showModal();
    }

    function showEditErrors(errors) {
        const order = ["date", "distance", "transport"];
        const messages = order
            .filter(function (name) { return errors[name]; })
            .map(function (name) { return errors[name]; });

        CW.setText("editError", messages.join(" "));
    }

    async function handleEditSubmit(event) {
        event.preventDefault();

        if (isSavingEdit) {
            return;
        }

        CW.byId("editDate").max = CW.getToday();

        const values = {
            date: CW.byId("editDate").value,
            distance: CW.byId("editDistance").value,
            transport: CW.byId("editTransport").value
        };

        const check = CW.validateCommute(values);
        if (!check.valid) {
            showEditErrors(check.errors);
            return;
        }

        const saveButton = CW.byId("saveEdit");
        isSavingEdit = true;
        saveButton.disabled = true;
        saveButton.textContent = "Saving...";

        try {
            await CW.store.update(CW.byId("editId").value, values);
            editDialog.close();
            await loadRecords();
            CW.showMessage("historyMessage", "Commute updated.", "success");
        }
        catch (error) {
            console.error("Carbon Wallet: could not update commute.", error);

            if (error.errors) {
                showEditErrors(error.errors);
            } else {
                CW.setText("editError",
                    "Sorry, your changes could not be saved. Please try again.");
            }
        }
        finally {
            isSavingEdit = false;
            saveButton.disabled = false;
            saveButton.textContent = "Save changes";
        }
    }

    if (dialogsSupported && editForm) {
        editForm.addEventListener("submit", handleEditSubmit);

        CW.byId("cancelEdit").addEventListener("click", function () {
            editDialog.close();
        });

        editDialog.addEventListener("close", function () {
            CW.setText("editError", "");
        });
    }


    // =====================================
    // 6. CSV EXPORT
    // Exports every journey that matches the current filters
    // (not just the current page), in the current sort order.
    // =====================================

    function csvCell(value) {
        const text = String(value);
        return '"' + text.replace(/"/g, '""') + '"';
    }

    function exportCsv() {
        const result = getVisibleRecords();

        if (result.error) {
            CW.showMessage("historyMessage", result.error, "error");
            return;
        }

        const records = result.records;

        if (records.length === 0) {
            CW.showMessage("historyMessage", "There are no journeys to export.", "info");
            return;
        }

        const lines = [[
            "Date", "Transport", "Distance (km)", "CO2 Emissions (kg)",
            "Estimated Carbon Saved (kg)", "Reward Points"
        ].map(csvCell).join(",")];

        records.forEach(function (record) {
            lines.push([
                record.date,
                CW.getTransportLabel(record.transport),
                record.distance,
                CW.roundTo(record.emissions, 6),
                CW.roundTo(CW.calculateCarbonSaved(record.distance, record.transport), 6),
                record.points
            ].map(csvCell).join(","));
        });

        // The leading \uFEFF helps Excel read the file correctly
        const blob = new Blob(["\uFEFF" + lines.join("\r\n")],
            { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");
        link.href = url;
        link.download = "carbon-wallet-commutes-" + CW.getToday() + ".csv";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        CW.showMessage("historyMessage",
            "Exported " + records.length + (records.length === 1 ? " journey" : " journeys") +
            " to a CSV file.", "success");
    }


    // =====================================
    // 7. CONTROLS
    // =====================================

    // Any change to search, filters or sorting starts again from page 1
    function onFilterChange() {
        currentPage = 1;
        CW.clearMessage("historyMessage");
        render();
    }

    searchInput.addEventListener("input", onFilterChange);
    transportFilter.addEventListener("change", onFilterChange);
    sortSelect.addEventListener("change", onFilterChange);
    fromInput.addEventListener("change", onFilterChange);
    toInput.addEventListener("change", onFilterChange);

    CW.byId("resetHistoryFilters").addEventListener("click", function () {
        searchInput.value = "";
        transportFilter.value = "all";
        fromInput.value = "";
        toInput.value = "";
        sortSelect.value = "newest";
        onFilterChange();
    });

    CW.byId("exportCsv").addEventListener("click", exportCsv);

    CW.byId("historyPrev").addEventListener("click", function () {
        if (currentPage > 1) {
            currentPage -= 1;
            render();
        }
    });

    CW.byId("historyNext").addEventListener("click", function () {
        currentPage += 1;
        render();   // render() keeps the page number within range
    });


    // =====================================
    // 8. START UP
    // =====================================

    async function loadRecords() {
        try {
            allRecords = await CW.store.getAll();
            showTotals();
            render();
        }
        catch (error) {
            console.error("Carbon Wallet: could not load history.", error);
            CW.showMessage("historyMessage",
                "Sorry, your commute data could not be loaded. Please refresh the page.",
                "error");
        }
    }

    fromInput.max = CW.getToday();
    toInput.max = CW.getToday();

    loadRecords();

    // Update if the data changes in another tab, or after the Back button
    window.addEventListener("storage", loadRecords);

    window.addEventListener("pageshow", function (event) {
        if (event.persisted) {
            loadRecords();
        }
    });

})();