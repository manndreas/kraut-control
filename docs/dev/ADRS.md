# Architecture Decision Records (ADRs)

Durable **"why is it built this way?"** decisions for **KrautControl**.
Active engineering rules and invariants live in [AGENTS.md](../../AGENTS.md);
module structure and tooling live in [DEVELOPER.md](./DEVELOPER.md).

When a temporary plan under [plans/](./plans/README.md) finishes or a backlog
item is archived, move any lasting architectural rationale here before deleting
the plan.

---

## Core Architecture (ADR-1 – ADR-6)

| ID | Topic | Decision & Rationale |
| --- | --- | --- |
| **ADR-1** | **Multi-Tent & Lung-Room Topology** | Model each growbox as an independent `ConfigEntry` (`1..N` growboxes, `single_config_entry = False`) with 1-level `ConfigSubentries` (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`). Coordinate shared room actuators across multiple tents via a domain-level `LungRoomArbiter` (`engine/arbiter.py`) enforcing the `P0`–`P4` Priority Stack. |
| **ADR-2** | **Lung-Room State Restore** | Use a two-tier strategy instead of stale multi-month snapshots: (1) short transient overrides during active control (e.g. throttling room ventilation while humidifying) snapshot and restore prior state; (2) entering `standby` or unloading (once no other active growbox shares the room) applies the user-selectable `on_standby_behavior` (`release_only` by default so house automation resumes, or `apply_baseline_preset` such as Meltem `low`). |
| **ADR-3** | **Irrigation vs. Nutrient Dosing Scope (`v1.0`)** | Scope `v1.0` strictly to water delivery (Interval + Soil-Moisture *Pulse & Soak* + Substrate Presets + 5-layer flood/`ΔVWC` watchdogs) plus **read-only** reservoir EC/pH/water-temperature monitoring and drift alerts. Defer active peristaltic acid/nutrient dosing pumps (which require calibration flows, mixing settle delays, and hard chemical caps) to a post-`v1.0` `nutrient_reservoir` subentry ([IDEAS.md #3](./IDEAS.md)). |
| **ADR-4** | **Entity Identity, `ClimateEntity` & Recorder Hygiene** | Enforce `has_entity_name = True`, English `snake_case` `translation_key`s, native EN/DE translations (`strings.json` + `translations/{en,de}.json`, paired with local `locale/{en,de}.json` runtime catalogs — zero remote CDN assets), and immutable `entry.entry_id` / `subentry.subentry_id`-based `unique_id`s. Use `SensorDeviceClass.ENUM` + `SensorDeviceClass.TIMESTAMP` for status and countdowns to prevent Recorder bloat. Primary control uses dedicated `select`/`number`/`button` entities; an optional `ClimateEntity` exposes active phase temperature bounds and maps manual setpoint changes to temporary phase offsets. |
| **ADR-5** | **Runtime Persistence & Pure Engine Boundary** | Keep `engine/` 100% pure and clock-free (`TickSnapshot -> TickResult`). Persist operational state (run/phase timestamps, daily irrigation budgets, soak state, DLI, AKF wear hours, run archive) atomically via a versioned `homeassistant.helpers.storage.Store` (with a dedicated codec in `persistence/codec.py`) alongside `RestoreSensor` for long-term energy statistics. |
| **ADR-6** | **Thin-JS / Fat-Python Dashboard Strategy** | Build and snapshot-test the Lovelace `sections` layout in Python (`frontend/dashboard/`), served via typed WebSocket contracts (`frontend/schemas.py` -> generated `ws_types.ts`) to a code-split TypeScript + Lit frontend (`frontend/src/`) that lazy-loads individual cards and reuses native HA cards (`tile`, `logbook`, `climate`) wherever they are optimal. Rejected: a full custom HTML `panel_custom` dashboard (high maintenance, breaks composability in user dashboards) and a separate custom REST API (HA's built-in service and WebSocket APIs already cover external access). |

---

## Control, AI, Data & Tooling Decisions (ADR-7 – ADR-10)

| ID | Topic | Decision & Rationale |
| --- | --- | --- |
| **ADR-7** | **Zero-Config `P3` Psychrometric Conflict Balancing** | Resolve coupled `Temperature × Moisture/VPD` trade-offs across Growbox ↔ Lung Room ↔ Outdoor air analytically from live psychrometrics strictly inside `P3` (`PriorityTier.P3_AGRONOMIC_TARGET`), with no extra mode-picker `select` entity and **no historical black-box online learning** in the 30 s control loop (live sensors provide exact `g/m³` and mixing direction without vulnerability to door openings, watering pulses, or canopy growth). `P0` / `P1` safety tiers remain unconditional; status attributes emit only discrete enum strings for Recorder hygiene. |
| **ADR-8** | **Read-Only AI via `ai_task` (Never `conversation.process`)** | Keep the opt-in AI Grow Check (`kraut_control.analyze_growbox`) strictly read-only via `ai_task.generate_data` and an explicit allowlist (`build_ai_export_view`). Never route it through Home Assistant's `conversation.process` Assist agents (which may expose device-control tools) and never add an "autonomous AI tuning" mode — preserving the 100% local, deterministic, zero-AI-in-the-control-loop guarantee. |
| **ADR-9** | **Sequential `run-NNN` Keys & Snapshot Cadence Bounds** | Keep per-growbox sequential `run-NNN` IDs as immutable storage/path/service keys rather than migrating to UUIDs (avoids store migration, disk folder renames, and breaking automations; display readability is solved in the UI via a unified `display_name` resolver, see [UX-07](./TECHNICAL_DEBT.md)). Cap scheduled camera snapshots to `0 / 1 / 2 / 4` per day (`MAX_SNAPSHOTS_PER_RUN = 500`) — no hourly capture — to keep timelapse quality high without bloating HA backups. |
| **ADR-10** | **Keep Custom Lit-Template Minifier (`frontend/build.mjs`)** | Evaluated replacing the ~300 LOC custom Lit-template minifier in `frontend/build.mjs` with `esbuild-minify-templates` (`0.13.1`, `TD-24`). The third-party plugin produced a larger bundle (`866 KB` vs. `847 KB`, `+2.3%`). Because the custom minifier is unit-tested and smaller, keep it. |
