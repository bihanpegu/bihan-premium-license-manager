
/* =====================================
   BIHAN PREMIUM LICENSE MANAGER
   Application Core
===================================== */

const BIHAN_APP = {
    name: "BIHAN PREMIUM LICENSE MANAGER",
    version: "1.0.0",
    initialized: true
};

// Notification system
function showNotification(message, type = "info") {
    let notification = document.getElementById("bihan-notification");

    if (!notification) {
        notification = document.createElement("div");
        notification.id = "bihan-notification";

        Object.assign(notification.style, {
            position: "fixed",
            top: "20px",
            right: "20px",
            zIndex: "99999",
            padding: "15px 20px",
            borderRadius: "8px",
            color: "#ffffff",
            fontSize: "14px",
            maxWidth: "90%",
            boxShadow: "0 5px 25px #0008"
        });

        document.body.appendChild(notification);
    }

    const colors = {
        success: "#18794e",
        error: "#b4233c",
        info: "#6541b5",
        warning: "#986b17"
    };

    notification.style.background = colors[type] || colors.info;
    notification.textContent = message;
    notification.style.display = "block";

    clearTimeout(notification.hideTimer);

    notification.hideTimer = setTimeout(() => {
        notification.style.display = "none";
    }, 3500);
}

// Safe HTML escaping
function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

// Format dates
function formatDate(date) {
    if (!date) return "Lifetime";

    const parsed = new Date(date);

    if (Number.isNaN(parsed.getTime())) {
        return "Invalid date";
    }

    return parsed.toLocaleDateString();
}

// Format numbers
function formatNumber(number) {
    return new Intl.NumberFormat().format(
        Number(number) || 0
    );
}

// Confirmation helper
function confirmAction(message) {
    return window.confirm(message);
}

// Copy text
async function copyText(value) {
    try {
        await navigator.clipboard.writeText(String(value));
        showNotification("Copied successfully!", "success");
        return true;
    } catch (error) {
        showNotification("Unable to copy text.", "error");
        return false;
    }
}

// Application initialization
document.addEventListener("DOMContentLoaded", () => {
    console.log(
        BIHAN_APP.name + " v" + BIHAN_APP.version
    );
});
