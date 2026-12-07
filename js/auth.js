/* =====================================================
   CARBON WALLET - js/auth.js
   Runs only on login.html and register.html.
   Needs: js/common.js (the NEW version, coming in the next step)
          which provides CW.api(...) and CW.auth.

   What this file does:
    1. Checks the form, with messages next to each field
    2. Sends the details to the Flask API (/login or /register)
    3. Saves the login token and goes to the Dashboard
===================================================== */

(function () {
    "use strict";

    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");

    // Not a login or register page: do nothing
    if (!loginForm && !registerForm) {
        return;
    }

    // Safety: never let these forms submit the normal way,
    // because that would put the password in the address bar.
    [loginForm, registerForm].forEach(function (form) {
        if (form) {
            form.addEventListener("submit", function (event) {
                event.preventDefault();
            });
        }
    });

    if (typeof CW === "undefined" || !CW.auth || !CW.api) {
        console.error("Carbon Wallet: auth.js needs the new common.js (with CW.api and CW.auth).");
        return;
    }

    // Already logged in? Go straight to the Dashboard.
    if (CW.auth.isLoggedIn()) {
        window.location.replace("index.html");
        return;
    }

    const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;


    // =====================================
    // 1. SMALL HELPERS
    // =====================================

    // Shows or clears the error text under one field
    function setError(input, errorId, message) {
        const element = document.getElementById(errorId);
        if (element) {
            element.textContent = message || "";
        }
        if (input) {
            if (message) {
                input.setAttribute("aria-invalid", "true");
            } else {
                input.removeAttribute("aria-invalid");
            }
        }
    }

    // fields = [{ name, input, errorId }, ...] in the order they appear on the page
    function showErrors(fields, errors) {
        let firstWithError = null;

        fields.forEach(function (field) {
            setError(field.input, field.errorId, errors[field.name]);
            if (errors[field.name] && !firstWithError) {
                firstWithError = field.input;
            }
        });

        if (firstWithError) {
            firstWithError.focus();
        }
    }

    function hasErrors(errors) {
        return Object.keys(errors).length > 0;
    }

    function setBusy(button, busy, busyText, normalText) {
        button.disabled = busy;
        button.textContent = busy ? busyText : normalText;
    }

    // Saves the login and moves to the Dashboard
    function finishLogin(data) {
        CW.auth.saveSession(data.token, data.user);
        window.location.replace("index.html");
    }


    // =====================================
    // 2. LOGIN
    // =====================================

    if (loginForm) {

        const emailInput = document.getElementById("loginEmail");
        const passwordInput = document.getElementById("loginPassword");
        const button = document.getElementById("loginButton");

        const fields = [
            { name: "email", input: emailInput, errorId: "loginEmailError" },
            { name: "password", input: passwordInput, errorId: "loginPasswordError" }
        ];

        let busy = false;

        loginForm.addEventListener("submit", async function () {
            if (busy) {
                return;   // ignore double clicks
            }

            CW.clearMessage("loginMessage");

            const email = emailInput.value.trim();
            const password = passwordInput.value;

            const errors = {};
            if (!email) {
                errors.email = "Please enter your email address.";
            } else if (!EMAIL_PATTERN.test(email)) {
                errors.email = "Please enter a valid email address.";
            }
            if (!password) {
                errors.password = "Please enter your password.";
            }

            showErrors(fields, errors);
            if (hasErrors(errors)) {
                return;
            }

            busy = true;
            setBusy(button, true, "Logging in...", "Log in");

            try {
                const data = await CW.api("/login", {
                    method: "POST",
                    body: { email: email, password: password },
                    auth: false
                });
                finishLogin(data);
            }
            catch (error) {
                if (error.errors) {
                    showErrors(fields, error.errors);
                }
                CW.showMessage("loginMessage",
                    error.message || "Sorry, we could not log you in. Please try again.",
                    "error");
            }
            finally {
                busy = false;
                setBusy(button, false, "Logging in...", "Log in");
            }
        });
    }


    // =====================================
    // 3. REGISTER
    // =====================================

    if (registerForm) {

        const nameInput = document.getElementById("registerName");
        const emailInput = document.getElementById("registerEmail");
        const passwordInput = document.getElementById("registerPassword");
        const confirmInput = document.getElementById("registerConfirm");
        const button = document.getElementById("registerButton");

        const fields = [
            { name: "name", input: nameInput, errorId: "registerNameError" },
            { name: "email", input: emailInput, errorId: "registerEmailError" },
            { name: "password", input: passwordInput, errorId: "registerPasswordError" },
            { name: "confirm", input: confirmInput, errorId: "registerConfirmError" }
        ];

        let busy = false;

        registerForm.addEventListener("submit", async function () {
            if (busy) {
                return;   // ignore double clicks
            }

            CW.clearMessage("registerMessage");

            const name = nameInput.value.trim();
            const email = emailInput.value.trim();
            const password = passwordInput.value;
            const confirm = confirmInput.value;

            const errors = {};
            if (!name) {
                errors.name = "Please enter your name.";
            }
            if (!email) {
                errors.email = "Please enter your email address.";
            } else if (!EMAIL_PATTERN.test(email)) {
                errors.email = "Please enter a valid email address.";
            }
            if (password.length < 8) {
                errors.password = "Password must be at least 8 characters.";
            }
            if (confirm !== password) {
                errors.confirm = "The two passwords do not match.";
            }

            showErrors(fields, errors);
            if (hasErrors(errors)) {
                return;
            }

            busy = true;
            setBusy(button, true, "Creating account...", "Create account");

            try {
                const data = await CW.api("/register", {
                    method: "POST",
                    body: { name: name, email: email, password: password },
                    auth: false
                });
                finishLogin(data);
            }
            catch (error) {
                // The server's messages use the same field names (name, email, password)
                if (error.errors) {
                    showErrors(fields, error.errors);
                }
                CW.showMessage("registerMessage",
                    error.message || "Sorry, we could not create your account. Please try again.",
                    "error");
            }
            finally {
                busy = false;
                setBusy(button, false, "Creating account...", "Create account");
            }
        });
    }

})();