/**
 * KrautControl Thin-JS Lovelace Dashboard Strategy (`custom:kraut-control`).
 *
 * All dashboard layout, multi-tent overview generation, and capability
 * filtering live in Python (`kraut_control/dashboard_config` WebSocket),
 * keeping this module zero-build and 100% snapshot-tested in pytest.
 */
const _versionQuery = new URL(import.meta.url).search;
await import(`./kraut-control-field-guide-card.js${_versionQuery}`);

class KrautControlDashboardStrategy extends HTMLElement {
  static async generate(config, hass) {
    const wsMsg = { type: "kraut_control/dashboard_config" };
    const userLang = hass?.locale?.language || hass?.language;
    if (typeof userLang === "string" && userLang.trim()) {
      wsMsg.language = userLang.trim();
    }
    const dashboard = await hass.callWS(wsMsg);
    if (config && config.title) {
      return { ...dashboard, title: config.title };
    }
    return dashboard;
  }
}

if (!customElements.get("ll-strategy-dashboard-kraut-control")) {
  customElements.define(
    "ll-strategy-dashboard-kraut-control",
    KrautControlDashboardStrategy,
  );
}
