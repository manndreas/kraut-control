"""Pure-Python Lovelace ``sections`` dashboard generator for KrautControl (ADR-6)."""

from __future__ import annotations

from typing import Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify
from homeassistant.util.yaml import dump as yaml_dump

from ..const import (
    CONF_TENT_CAMERA,
    DASHBOARD_URL_PATH,
    DEFAULT_NAME,
    DOMAIN,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
)
from ..engine.models import ControllerStatus, OperatingMode
from ..identifiers import entity_unique_id
from ..models import KrautControlConfigEntry, KrautControlRuntimeData

_DASHBOARD_LABELS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "empty_md": (
            "## KrautControl\n"
            "Add a growbox in **Settings → Devices & services → "
            "KrautControl** to populate this dashboard automatically."
        ),
        "all_growboxes": "All Growboxes",
        "cockpit": "{name} · Cockpit",
        "canopy": "Canopy & Leaf VPD",
        "light_airflow": "Light & Airflow",
        "lung_room": "Lung Room · {title}",
        "irrigation": "Irrigation & Substrate",
        "drying_curing": "Drying & Curing",
        "telemetry": "Run Telemetry & Energy",
        "btn_finish_drying": "Finish run (Drying)",
        "confirm_finish_drying": (
            "Finish active grow run in {name}, archive its summary, and switch to 60/60 Drying?"
        ),
        "btn_finish_curing": "Finish drying (Curing)",
        "confirm_finish_curing": (
            "Record drying duration for {name}, move to Curing, and switch the growbox to Standby?"
        ),
        "btn_start_new": "Start new run",
        "confirm_start_new": (
            "Start a fresh grow run in {name} at Seedling Day 1? "
            "Active cultivation telemetry is archived automatically and "
            "drying metrics are preserved."
        ),
    },
    "de": {
        "empty_md": (
            "## KrautControl\n"
            "Richte unter **Einstellungen → Geräte & Dienste → "
            "KrautControl** eine Growbox ein, um dieses Dashboard automatisch zu füllen."
        ),
        "all_growboxes": "Alle Growboxen",
        "cockpit": "{name} · Cockpit",
        "canopy": "Blätterdach & Blatt-VPD",
        "light_airflow": "Licht & Luftstrom",
        "lung_room": "Lung Room · {title}",
        "irrigation": "Bewässerung & Substrat",
        "drying_curing": "Trocknung & Curing",
        "telemetry": "Durchgang & Energie",
        "btn_finish_drying": "Grow abschließen (Trocknung)",
        "confirm_finish_drying": (
            "Aktiven Grow in {name} abschließen, Zusammenfassung archivieren "
            "und auf 60/60-Trocknung umschalten?"
        ),
        "btn_finish_curing": "Trocknung beenden (Curing)",
        "confirm_finish_curing": (
            "Trocknungsdauer für {name} speichern, auf Curing umstellen "
            "und die Growbox in Standby schalten?"
        ),
        "btn_start_new": "Neuen Durchgang starten",
        "confirm_start_new": (
            "Neuen Grow-Durchgang in {name} bei Sämling Tag 1 starten? "
            "Laufende Anbaudaten werden automatisch archiviert und Trocknungsdaten bleiben erhalten."
        ),
    },
}


def _labels_for_hass(hass: HomeAssistant) -> dict[str, str]:
    lang = str(getattr(hass.config, "language", "en") or "en").split("-", maxsplit=1)[0].lower()
    return _DASHBOARD_LABELS.get(lang, _DASHBOARD_LABELS["en"])


def status_tile_color(status: ControllerStatus | None) -> str:
    """Return a truthful Lovelace tile accent color for ``status``."""
    if status in (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
    ):
        return "red"
    if status in (ControllerStatus.FAULT_EMPTY_TANK, ControllerStatus.MANUAL_OVERRIDE):
        return "orange"
    if status in (
        ControllerStatus.PAUSED_MAINTENANCE,
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_WINDOW_OPEN,
        ControllerStatus.INSPECTION_LIGHT,
    ):
        return "amber"
    if status is ControllerStatus.ADVISOR_OBSERVING:
        return "cyan"
    if status is ControllerStatus.STANDBY:
        return "grey"
    return "green"


def build_dashboard_config(hass: HomeAssistant) -> dict[str, Any]:
    """Generate a complete Home Assistant ``sections`` Lovelace configuration.

    Produces:
    - A **Multi-Tent Overview** tab whenever ``>= 2`` growboxes are loaded.
    - One capability-tailored ``sections`` tab per loaded growbox using native
      Home Assistant cards (``heading`` with badges, interactive ``tile``s with
      inline dropdowns/sliders, conditional alert ``visibility``, ``gauge``,
      decoupled ``sensor`` sparklines, ``thermostat``, and optional ``picture-entity``).
    """
    labels = _labels_for_hass(hass)
    entity_reg = er.async_get(hass)
    loaded_entries: list[KrautControlConfigEntry] = [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and getattr(entry, "runtime_data", None) is not None
    ]

    if not loaded_entries:
        return {
            "title": "KrautControl",
            "views": [
                {
                    "type": "sections",
                    "title": "KrautControl",
                    "path": DASHBOARD_URL_PATH,
                    "max_columns": 2,
                    "sections": [
                        {
                            "type": "grid",
                            "cards": [
                                {
                                    "type": "markdown",
                                    "content": labels["empty_md"],
                                }
                            ],
                        }
                    ],
                }
            ],
        }

    used_paths: set[str] = set()
    if len(loaded_entries) >= 2:
        used_paths.add("overview")

    entry_paths: dict[str, str] = {}
    for entry in loaded_entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        base_path = slugify(name) or entry.entry_id.lower()
        if base_path not in used_paths:
            view_path = base_path
        else:
            suffix_candidate = f"{base_path}-{entry.entry_id[-6:].lower()}"
            view_path = (
                suffix_candidate
                if suffix_candidate not in used_paths
                else f"{base_path}-{entry.entry_id.lower()}"
            )
        used_paths.add(view_path)
        entry_paths[entry.entry_id] = view_path

    views: list[dict[str, Any]] = []
    if len(loaded_entries) >= 2:
        views.append(
            _build_multi_tent_overview_view(
                entity_reg,
                loaded_entries,
                entry_paths=entry_paths,
                labels=labels,
            )
        )

    for entry in loaded_entries:
        views.append(
            _build_growbox_view(
                entity_reg,
                entry,
                view_path=entry_paths[entry.entry_id],
                labels=labels,
            )
        )

    return {
        "title": "KrautControl",
        "views": views,
    }


def export_dashboard_yaml(hass: HomeAssistant) -> str:
    """Serialize ``build_dashboard_config(hass)`` into clean user-editable YAML."""
    config = build_dashboard_config(hass)
    return yaml_dump(config)


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> str | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid:
            return item.entity_id
    return None


def _tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    features: list[dict[str, Any]] | None = None,
    visibility: list[dict[str, Any]] | None = None,
    state_content: list[str] | None = None,
) -> list[dict[str, Any]]:
    eid = _lookup_entity_id(entity_reg, entry_id, key, subentry_id=subentry_id)
    if eid is None:
        return []
    card: dict[str, Any] = {"type": "tile", "entity": eid}
    if color is not None:
        card["color"] = color
    if state_content is not None:
        card["state_content"] = state_content
    if features is not None:
        card["features"] = features
    if columns is not None:
        card["grid_options"] = {"columns": columns, "rows": "auto"}
    if visibility is not None:
        card["visibility"] = visibility
    return [card]


def _heading_badges(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    keys: tuple[str, ...],
    *,
    subentry_id: str | None = None,
) -> list[dict[str, Any]]:
    badges: list[dict[str, Any]] = []
    for key in keys:
        eid = _lookup_entity_id(entity_reg, entry_id, key, subentry_id=subentry_id)
        if eid is not None:
            badges.append({"type": "entity", "entity": eid})
    return badges


def _camera_entity_id(entry: KrautControlConfigEntry) -> str | None:
    raw = entry.options.get(CONF_TENT_CAMERA)
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _entry_status_color_and_content(
    entry: KrautControlConfigEntry,
) -> tuple[str, list[str] | None]:
    runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
    coord = runtime_data.coordinator if runtime_data is not None else None
    cur_status = (
        coord.data.result.status if (coord is not None and coord.data is not None) else None
    )
    is_advisor = coord is not None and coord.stored_state.operating_mode is OperatingMode.ADVISOR
    return (
        status_tile_color(cur_status),
        ["state", "advisor_recommendation"] if is_advisor else None,
    )


def _build_multi_tent_overview_view(
    entity_reg: er.EntityRegistry,
    entries: list[KrautControlConfigEntry],
    *,
    entry_paths: dict[str, str],
    labels: dict[str, str],
) -> dict[str, Any]:
    sections: list[dict[str, Any]] = []
    for entry in entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        st_color, st_content = _entry_status_color_and_content(entry)
        heading_card: dict[str, Any] = {
            "type": "heading",
            "heading": name,
            "heading_style": "title",
            "icon": "mdi:greenhouse",
            "tap_action": {
                "action": "navigate",
                "navigation_path": entry_paths[entry.entry_id],
            },
        }
        badges = _heading_badges(
            entity_reg,
            entry.entry_id,
            ("leaf_vpd", "phase_day"),
        )
        if badges:
            heading_card["badges"] = badges

        cards: list[dict[str, Any]] = [heading_card]
        if (cam_id := _camera_entity_id(entry)) is not None:
            cards.append(
                {
                    "type": "picture-entity",
                    "entity": cam_id,
                    "camera_view": "auto",
                    "show_state": False,
                    "show_name": False,
                    "aspect_ratio": "16:9",
                }
            )
        cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "status",
                color=st_color,
                columns="full",
                state_content=st_content,
            )
        )
        cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "operating_mode",
                features=[{"type": "select-options"}],
                columns="full",
            )
        )
        cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "growth_phase",
                features=[{"type": "select-options"}],
                columns="full",
            )
        )
        for key in ("canopy_temperature", "canopy_humidity", "leaf_vpd"):
            cards.extend(_tile_if_present(entity_reg, entry.entry_id, key))
        sections.append({"type": "grid", "cards": cards})

    return {
        "type": "sections",
        "title": labels["all_growboxes"],
        "path": "overview",
        "icon": "mdi:sprout",
        "max_columns": 3,
        "sections": sections,
    }


def _build_growbox_view(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: dict[str, str],
) -> dict[str, Any]:
    runtime_data: KrautControlRuntimeData = entry.runtime_data
    coord = runtime_data.coordinator
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    st_color, st_content = _entry_status_color_and_content(entry)
    sections: list[dict[str, Any]] = []

    # Section 1: Cockpit, Active Alerts & Primary Mode/Tending Controls
    cockpit_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["cockpit"].format(name=name),
        "heading_style": "title",
        "icon": "mdi:sprout",
    }
    if day_badges := _heading_badges(entity_reg, entry.entry_id, ("phase_day", "run_day")):
        cockpit_heading["badges"] = day_badges

    control_cards: list[dict[str, Any]] = [cockpit_heading]
    if (cam_eid := _camera_entity_id(entry)) is not None:
        control_cards.append(
            {
                "type": "picture-entity",
                "entity": cam_eid,
                "camera_view": "auto",
                "show_state": False,
                "show_name": False,
                "aspect_ratio": "16:9",
            }
        )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "status",
            color=st_color,
            columns="full",
            state_content=st_content,
        )
    )
    if (
        light_leak_eid := _lookup_entity_id(entity_reg, entry.entry_id, "dark_period_light_leak")
    ) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "dark_period_light_leak",
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": light_leak_eid, "state": "on"}],
            )
        )
    if (fault_eid := _lookup_entity_id(entity_reg, entry.entry_id, "device_fault")) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "device_fault",
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": fault_eid, "state": "on"}],
            )
        )

    # Conditional alert timers & Resume Autopilot (hidden during clean normal operation)
    if (
        maint_end_eid := _lookup_entity_id(entity_reg, entry.entry_id, "maintenance_pause_ends_at")
    ) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "maintenance_pause_ends_at",
                color="amber",
                columns="full",
                visibility=[
                    {
                        "condition": "state",
                        "entity": maint_end_eid,
                        "state_not": ["unknown", "unavailable"],
                    }
                ],
            )
        )
    if (
        hold_end_eid := _lookup_entity_id(entity_reg, entry.entry_id, "manual_hold_ends_at")
    ) is not None:
        control_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "manual_hold_ends_at",
                color="orange",
                columns="full",
                visibility=[
                    {
                        "condition": "state",
                        "entity": hold_end_eid,
                        "state_not": ["unknown", "unavailable"],
                    }
                ],
            )
        )

    status_eid = _lookup_entity_id(entity_reg, entry.entry_id, "status")
    resume_conditions: list[dict[str, Any]] = []
    if status_eid is not None:
        resume_conditions.extend(
            {"condition": "state", "entity": status_eid, "state": st}
            for st in (
                "paused_maintenance",
                "paused_door_open",
                "manual_override",
                "inspection_light",
            )
        )
    if hold_end_eid is not None:
        resume_conditions.append(
            {
                "condition": "state",
                "entity": hold_end_eid,
                "state_not": ["unknown", "unavailable"],
            }
        )
    resume_vis = (
        [{"condition": "or", "conditions": resume_conditions}] if resume_conditions else None
    )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "resume_autopilot",
            color="amber",
            columns="full",
            visibility=resume_vis,
        )
    )

    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "operating_mode",
            color="teal",
            columns="full",
            features=[{"type": "select-options"}],
        )
    )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "growth_phase",
            color="green",
            columns="full",
            features=[{"type": "select-options"}],
        )
    )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "maintenance_pause",
            color="amber",
            columns=6,
        )
    )
    control_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "inspection_light",
            color="yellow",
            columns=6,
        )
    )
    sections.append({"type": "grid", "cards": control_cards})

    # Section 2: Canopy Physics, Leaf VPD & Decoupled Trend Graphs
    canopy_heading: dict[str, Any] = {
        "type": "heading",
        "heading": labels["canopy"],
        "heading_style": "title",
        "icon": "mdi:leaf-circle-outline",
    }
    if canopy_badges := _heading_badges(
        entity_reg, entry.entry_id, ("dew_point", "stability_score")
    ):
        canopy_heading["badges"] = canopy_badges
    canopy_cards: list[dict[str, Any]] = [canopy_heading]

    if (cond_eid := _lookup_entity_id(entity_reg, entry.entry_id, "condensation_risk")) is not None:
        canopy_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "condensation_risk",
                color="red",
                columns="full",
                visibility=[{"condition": "state", "entity": cond_eid, "state": "on"}],
            )
        )

    vpd_eid = _lookup_entity_id(entity_reg, entry.entry_id, "leaf_vpd")
    if vpd_eid is not None:
        vpd_band = (
            coord.data.snapshot.targets.target_leaf_vpd_kpa if coord.data is not None else None
        )
        low = vpd_band.low if vpd_band is not None else 0.6
        high = vpd_band.high if vpd_band is not None else 1.4
        low_seg = max(0.25, round(low, 2))
        high_seg = max(low_seg + 0.05, round(high, 2))
        gauge_max = max(2.2, round(high_seg + 0.4, 2))
        canopy_cards.append(
            {
                "type": "gauge",
                "entity": vpd_eid,
                "min": 0.2,
                "max": gauge_max,
                "needle": True,
                "segments": [
                    {"from": 0.2, "color": "#42a5f5"},
                    {"from": low_seg, "color": "#66bb6a"},
                    {"from": high_seg, "color": "#ffa726"},
                ],
            }
        )

    for spark_key in ("canopy_temperature", "canopy_humidity"):
        if (s_eid := _lookup_entity_id(entity_reg, entry.entry_id, spark_key)) is not None:
            canopy_cards.append(
                {
                    "type": "sensor",
                    "entity": s_eid,
                    "graph": "line",
                    "hours_to_show": 24,
                    "detail": 2,
                }
            )

    if vpd_eid is not None:
        canopy_cards.append(
            {
                "type": "sensor",
                "entity": vpd_eid,
                "graph": "line",
                "hours_to_show": 24,
                "detail": 2,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
        )

    if (clim_eid := _lookup_entity_id(entity_reg, entry.entry_id, "growbox_climate")) is not None:
        canopy_cards.append(
            {
                "type": "thermostat",
                "entity": clim_eid,
                "features": [{"type": "climate-hvac-modes", "hvac_modes": ["auto", "off"]}],
            }
        )
    sections.append({"type": "grid", "cards": canopy_cards})

    # Section 3: Lighting & Airflow Controls (with inline sliders & dropdowns)
    slider_feature = [{"type": "numeric-input", "style": "slider"}]
    hw_cards: list[dict[str, Any]] = []
    hw_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "light_intensity_mode",
            color="amber",
            columns="full",
            features=[{"type": "select-options"}],
        )
    )
    hw_cards.extend(
        _tile_if_present(
            entity_reg,
            entry.entry_id,
            "max_light_intensity",
            color="amber",
            columns="full",
            features=slider_feature,
        )
    )
    for exh_key in ("min_exhaust_speed", "max_exhaust_speed"):
        hw_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                exh_key,
                color="cyan",
                columns="full",
                features=slider_feature,
            )
        )
    for circ_key in ("min_circulation_speed", "max_circulation_speed"):
        hw_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                circ_key,
                color="teal",
                columns="full",
                features=slider_feature,
            )
        )
    for sw_key in ("quiet_hours_enabled", "auto_tending_enabled", "inspection_dim_enabled"):
        hw_cards.extend(_tile_if_present(entity_reg, entry.entry_id, sw_key, color="indigo"))

    if hw_cards:
        hw_heading: dict[str, Any] = {
            "type": "heading",
            "heading": labels["light_airflow"],
            "heading_style": "title",
            "icon": "mdi:fan",
        }
        if dli_badges := _heading_badges(entity_reg, entry.entry_id, ("daily_light_integral",)):
            hw_heading["badges"] = dli_badges
        sections.append({"type": "grid", "cards": [hw_heading, *hw_cards]})

    # Section 5: Coupled Lung Room (only if configured)
    if (lung_sub := coord.lung_room_subentry) is not None:
        lsid = lung_sub.subentry_id
        lung_heading: dict[str, Any] = {
            "type": "heading",
            "heading": labels["lung_room"].format(title=lung_sub.title),
            "heading_style": "title",
            "icon": "mdi:home-thermometer-outline",
        }
        if lung_badges := _heading_badges(
            entity_reg,
            entry.entry_id,
            ("lung_room_moisture_delta", "lung_room_absolute_humidity"),
            subentry_id=lsid,
        ):
            lung_heading["badges"] = lung_badges

        lung_cards: list[dict[str, Any]] = [lung_heading]
        lung_cards.extend(
            _tile_if_present(
                entity_reg,
                entry.entry_id,
                "lung_room_status",
                subentry_id=lsid,
                color="blue",
                columns="full",
            )
        )
        if (
            mold_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "lung_room_mold_risk", subentry_id=lsid
            )
        ) is not None:
            lung_cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "lung_room_mold_risk",
                    subentry_id=lsid,
                    color="red",
                    columns="full",
                    visibility=[{"condition": "state", "entity": mold_eid, "state": "on"}],
                )
            )
        for lkey in (
            "lung_room_temperature",
            "lung_room_humidity",
            "lung_room_vpd",
            "lung_room_dew_point",
            "lung_room_moisture_delta",
            "lung_room_absolute_humidity",
        ):
            lung_cards.extend(_tile_if_present(entity_reg, entry.entry_id, lkey, subentry_id=lsid))
        sections.append({"type": "grid", "cards": lung_cards})

    # Section 6: Modular Irrigation Zones (only if configured)
    if coord.irrigation_zone_subentries:
        irr_cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": labels["irrigation"],
                "heading_style": "title",
                "icon": "mdi:watering-can-outline",
            }
        ]
        for irr_sub in coord.irrigation_zone_subentries:
            sid = irr_sub.subentry_id
            if len(coord.irrigation_zone_subentries) > 1:
                irr_cards.append(
                    {
                        "type": "heading",
                        "heading": irr_sub.title,
                        "heading_style": "subtitle",
                    }
                )
            irr_cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "irrigation_status",
                    subentry_id=sid,
                    color="blue",
                )
            )
            irr_cards.extend(
                _tile_if_present(
                    entity_reg,
                    entry.entry_id,
                    "water_now",
                    subentry_id=sid,
                    color="cyan",
                )
            )
            if (
                lock_eid := _lookup_entity_id(
                    entity_reg, entry.entry_id, "irrigation_lockout", subentry_id=sid
                )
            ) is not None:
                lock_vis = [{"condition": "state", "entity": lock_eid, "state": "on"}]
                irr_cards.extend(
                    _tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "irrigation_lockout",
                        subentry_id=sid,
                        color="red",
                        columns="full",
                        visibility=lock_vis,
                    )
                )
                irr_cards.extend(
                    _tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "reset_irrigation_lockout",
                        subentry_id=sid,
                        color="amber",
                        columns="full",
                        visibility=lock_vis,
                    )
                )
            for key in (
                "soil_moisture",
                "irrigation_daily_runtime",
                "reservoir_ec",
                "reservoir_ph",
                "reservoir_water_temperature",
            ):
                irr_cards.extend(_tile_if_present(entity_reg, entry.entry_id, key, subentry_id=sid))
        sections.append({"type": "grid", "cards": irr_cards})

    # Section 7: Drying & Curing Containers (only if jars exist or phase is drying/curing)
    if coord.curing_container_subentries or coord.stored_state.active_phase.value in (
        "drying",
        "curing",
    ):
        cure_cards: list[dict[str, Any]] = [
            {
                "type": "heading",
                "heading": labels["drying_curing"],
                "heading_style": "title",
                "icon": "mdi:bottle-tonic-outline",
            },
            *_tile_if_present(
                entity_reg,
                entry.entry_id,
                "drying_equilibrium_ready",
                color="green",
                columns="full",
            ),
        ]
        for jar_sub in coord.curing_container_subentries:
            jsid = jar_sub.subentry_id
            cure_cards.extend(
                _tile_if_present(
                    entity_reg, entry.entry_id, "curing_jar_humidity", subentry_id=jsid
                )
            )
            if (
                burp_eid := _lookup_entity_id(
                    entity_reg, entry.entry_id, "curing_burp_needed", subentry_id=jsid
                )
            ) is not None:
                cure_cards.extend(
                    _tile_if_present(
                        entity_reg,
                        entry.entry_id,
                        "curing_burp_needed",
                        subentry_id=jsid,
                        color="amber",
                        visibility=[{"condition": "state", "entity": burp_eid, "state": "on"}],
                    )
                )
        sections.append({"type": "grid", "cards": cure_cards})

    # Section 8: Secondary Run Progress, DLI, Energy Telemetry & Confirmation-Protected Lifecycle
    telemetry_cards: list[dict[str, Any]] = []
    for tkey in (
        "phase_day",
        "run_day",
        "daily_light_integral",
        "dew_point",
        "stability_score",
        "run_energy",
        "lifetime_energy",
        "run_electricity_cost",
    ):
        telemetry_cards.extend(_tile_if_present(entity_reg, entry.entry_id, tkey))
    if (phase_eid := _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase")) is not None:
        telemetry_cards.extend(
            [
                {
                    "type": "button",
                    "name": labels["btn_finish_drying"],
                    "icon": "mdi:flag-checkered",
                    "show_state": False,
                    "grid_options": {"columns": 6, "rows": "auto"},
                    "visibility": [
                        {
                            "condition": "state",
                            "entity": phase_eid,
                            "state_not": ["drying", "curing"],
                        }
                    ],
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": f"{DOMAIN}.{SERVICE_FINISH_RUN}",
                        "target": {"entity_id": phase_eid},
                        "data": {"next_phase": "drying"},
                        "confirmation": {"text": labels["confirm_finish_drying"].format(name=name)},
                    },
                },
                {
                    "type": "button",
                    "name": labels["btn_finish_curing"],
                    "icon": "mdi:bottle-tonic-outline",
                    "show_state": False,
                    "grid_options": {"columns": 6, "rows": "auto"},
                    "visibility": [
                        {
                            "condition": "state",
                            "entity": phase_eid,
                            "state": "drying",
                        }
                    ],
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": f"{DOMAIN}.{SERVICE_FINISH_RUN}",
                        "target": {"entity_id": phase_eid},
                        "data": {"next_phase": "curing"},
                        "confirmation": {"text": labels["confirm_finish_curing"].format(name=name)},
                    },
                },
                {
                    "type": "button",
                    "name": labels["btn_start_new"],
                    "icon": "mdi:sprout-outline",
                    "show_state": False,
                    "grid_options": {"columns": 6, "rows": "auto"},
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": f"{DOMAIN}.{SERVICE_START_NEW_RUN}",
                        "target": {"entity_id": phase_eid},
                        "data": {"initial_phase": "seedling"},
                        "confirmation": {"text": labels["confirm_start_new"].format(name=name)},
                    },
                },
            ]
        )
    if telemetry_cards:
        sections.append(
            {
                "type": "grid",
                "cards": [
                    {
                        "type": "heading",
                        "heading": labels["telemetry"],
                        "heading_style": "title",
                        "icon": "mdi:chart-box-outline",
                    },
                    *telemetry_cards,
                ],
            }
        )

    return {
        "type": "sections",
        "title": name,
        "path": view_path,
        "icon": "mdi:greenhouse",
        "max_columns": 3,
        "sections": sections,
    }
