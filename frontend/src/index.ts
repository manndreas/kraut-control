/**
 * KrautControl Frontend Bundle Entry Point.
 *
 * Registers all Lovelace strategies (dashboard, view, section) and custom Lit
 * cards (`status-card`, `nav-card`, `climate-chart-card`, `field-guide-card`,
 * `phase-tip-card`, `light-cycle-card`, `actuators-card`, `journal-card`,
 * `report-download-card`) in a single compact ES module.
 */

import "./strategy.ts";
import "./report_download.ts";
import "./cards/status-card.ts";
import "./cards/nav-card.ts";
import "./cards/climate-chart-card.ts";
import "./cards/field-guide-card.ts";
import "./cards/phase-tip-card.ts";
import "./cards/light-cycle-card.ts";
import "./cards/actuators-card.ts";
import "./cards/journal-card.ts";
