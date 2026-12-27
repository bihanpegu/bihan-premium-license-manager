
const BIHAN_API_BASE = "https://bihan-license-api.bihanpegu0.workers.dev";

class BihanAPI {
    static async request(endpoint, options = {}) {
        const url = BIHAN_API_BASE.replace(/\/$/, "") + endpoint;

        const response = await fetch(url, {
            ...options,
            credentials: "include",
            headers: {
                "Content-Type": "application/json",
                ...options.headers
            }
        });

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error("Invalid server response.");
        }

        if (!response.ok) {
            throw new Error(data.message || "Request failed.");
        }

        return data;
    }

    static login(username, password) {
        return this.request("/api/admin/login", {
            method: "POST",
            body: JSON.stringify({ username, password })
        });
    }

    static logout() {
        return this.request("/api/admin/logout", {
            method: "POST"
        });
    }

    static getDashboardStats() {
        return this.request("/api/dashboard/stats");
    }

    static generateLicense(details) {
        return this.request("/api/license/generate", {
            method: "POST",
            body: JSON.stringify(details)
        });
    }

    static getLicenses() {
        return this.request("/api/license/list");
    }

    static getLicenseDetails(id) {
        return this.request(
            "/api/license/details?id=" + encodeURIComponent(id)
        );
    }

    static updateLicense(id, details) {
        return this.request("/api/license/update", {
            method: "POST",
            body: JSON.stringify({ id, ...details })
        });
    }

    static revokeLicense(id) {
        return this.request("/api/license/revoke", {
            method: "POST",
            body: JSON.stringify({ id })
        });
    }

    static deleteLicense(id) {
        return this.request("/api/license/delete", {
            method: "POST",
            body: JSON.stringify({ id })
        });
    }

    static bulkDelete(ids) {
        return this.request("/api/license/bulk-delete", {
            method: "POST",
            body: JSON.stringify({ ids })
        });
    }

    static verifyLicense(key, deviceId) {
        return this.request("/api/license/verify", {
            method: "POST",
            body: JSON.stringify({ key, deviceId })
        });
    }
}

window.BihanAPI = BihanAPI;
