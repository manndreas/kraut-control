"""Native Home Assistant Logbook platform and anti-spam activity event helpers."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Final

from homeassistant.components.logbook import (
    LOGBOOK_ENTRY_CONTEXT_ID,
    LOGBOOK_ENTRY_ENTITY_ID,
    LOGBOOK_ENTRY_ICON,
    LOGBOOK_ENTRY_MESSAGE,
    LOGBOOK_ENTRY_NAME,
    LazyEventPartialState,
)
from homeassistant.const import ATTR_DEVICE_ID, ATTR_ENTITY_ID, ATTR_NAME
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from .const import (
    ACTIVITY_CONTINUOUS_MIN_DELTA_PCT,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
)
from .engine.models import ActuatorCommand, ActuatorRole, ActuatorStateSnapshot, PriorityTier
from .identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)

# Continuous actuator roles subject to >= 10% delta / reason-change debouncing
_CONTINUOUS_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {
        ActuatorRole.EXHAUST_FAN,
        ActuatorRole.CIRCULATION_FAN,
        ActuatorRole.GROW_LIGHT,
        ActuatorRole.ROOM_VENTILATION,
    }
)

_RAMP_REASONS: Final[frozenset[str]] = frozenset({"sunrise_ramp", "sunset_ramp"})

_PRIORITY_LABELS: Final[dict[PriorityTier, str]] = {
    PriorityTier.P0_LIFE_AND_FLOOD_SAFETY: "P0",
    PriorityTier.P1_CROP_AND_MOLD_GUARD: "P1",
    PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD: "P2",
    PriorityTier.P3_AGRONOMIC_TARGET: "P3",
    PriorityTier.P4_COMFORT_AND_EFFICIENCY: "P4",
}

_ROLE_ICONS: Final[dict[str, str]] = {
    ActuatorRole.GROW_LIGHT.value: "mdi:lightbulb-outline",
    ActuatorRole.EXHAUST_FAN.value: "mdi:fan",
    ActuatorRole.CIRCULATION_FAN.value: "mdi:weather-windy",
    ActuatorRole.HUMIDIFIER.value: "mdi:air-humidifier",
    ActuatorRole.DEHUMIDIFIER.value: "mdi:air-humidifier-off",
    ActuatorRole.HEATER.value: "mdi:radiator",
    ActuatorRole.COOLER.value: "mdi:snowflake",
    ActuatorRole.IRRIGATION_VALVE.value: "mdi:water",
    ActuatorRole.CO2_VALVE.value: "mdi:molecule-co2",
    ActuatorRole.ROOM_VENTILATION.value: "mdi:air-filter",
    ActuatorRole.SHADING_COVER.value: "mdi:blinds-horizontal-closed",
}

_KIND_ICONS: Final[dict[str, str]] = {
    "safety": "mdi:alert-octagon-outline",
    "manual_hold": "mdi:hand-back-left-outline",
    "phase_change": "mdi:sprout-outline",
    "maintenance": "mdi:wrench-clock",
    "resume_autopilot": "mdi:play-circle-outline",
    "run_started": "mdi:flag-outline",
    "run_finished": "mdi:flag-checkered",
}


@dataclass(frozen=True, slots=True)
class _LoggedActuatorState:
    turn_on: bool
    level_pct: float | None
    reason_key: str


class ActivityDebouncer:
    """Anti-spam gate keeping continuous actuator log entries concise and Recorder-friendly."""

    def __init__(
        self,
        *,
        min_delta_pct: float = ACTIVITY_CONTINUOUS_MIN_DELTA_PCT,
    ) -> None:
        self._min_delta_pct = min_delta_pct
        self._last_by_actuator: dict[str, _LoggedActuatorState] = {}

    def should_log_command(self, cmd: ActuatorCommand) -> bool:
        """Return True if a dispatched command deserves a Logbook entry and record it."""
        prev = self._last_by_actuator.get(cmd.actuator_id)
        current = _LoggedActuatorState(
            turn_on=cmd.turn_on,
            level_pct=cmd.level_pct,
            reason_key=cmd.reason_key,
        )

        # Always log binary actuators, P0/P1 safety commands, first observation, or on/off edges
        if (
            cmd.role not in _CONTINUOUS_ROLES
            or cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
            or prev is None
            or prev.turn_on != cmd.turn_on
        ):
            self._last_by_actuator[cmd.actuator_id] = current
            return True

        # Sunrise / sunset ramps log only their start and their completion (reason_key change)
        if cmd.reason_key in _RAMP_REASONS and prev.reason_key == cmd.reason_key:
            return False

        # Reason change always logs (including ramp end, quiet-hours cap, thermal dimming, etc.)
        if cmd.reason_key != prev.reason_key:
            self._last_by_actuator[cmd.actuator_id] = current
            return True

        # Otherwise require a meaningful >= 10% level delta
        if cmd.level_pct is not None and prev.level_pct is not None:
            if abs(cmd.level_pct - prev.level_pct) >= self._min_delta_pct:
                self._last_by_actuator[cmd.actuator_id] = current
                return True
            return False

        if cmd.level_pct != prev.level_pct:
            self._last_by_actuator[cmd.actuator_id] = current
            return True
        return False

    def clear(self) -> None:
        """Reset tracked actuator history."""
        self._last_by_actuator.clear()


def priority_code(priority: PriorityTier) -> str:
    """Return compact P0..P4 label for a ``PriorityTier``."""
    return _PRIORITY_LABELS[priority]


def command_state_transition(
    cmd: ActuatorCommand,
    prev_snap: ActuatorStateSnapshot | None,
) -> tuple[str | int | None, str | int]:
    """Compute compact ``(from_state, to_state)`` values for an actuator command."""
    if cmd.role is ActuatorRole.SHADING_COVER:
        to_st: str | int = "closed" if cmd.turn_on else "opened"
        from_st: str | int | None = (
            ("closed" if prev_snap.is_on else "opened") if prev_snap is not None else None
        )
        return from_st, to_st

    if cmd.role in _CONTINUOUS_ROLES and cmd.level_pct is not None:
        to_st = round(cmd.level_pct) if cmd.turn_on else 0
        if prev_snap is None:
            from_st = None
        elif not prev_snap.is_on:
            from_st = 0
        elif prev_snap.level_pct is not None:
            from_st = round(prev_snap.level_pct)
        else:
            from_st = None
        return from_st, to_st

    to_st = "on" if cmd.turn_on else "off"
    from_st = ("on" if prev_snap.is_on else "off") if prev_snap is not None else None
    return from_st, to_st


@callback
def resolve_device_and_status_entity(
    hass: HomeAssistant,
    *,
    entry_id: str,
    status_key: str,
    subentry_id: str | None = None,
) -> tuple[str | None, str | None]:
    """Resolve Home Assistant ``(device_id, status_entity_id)`` for a growbox or subentry."""
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    ident = (
        subentry_device_identifier(entry_id, subentry_id)
        if subentry_id is not None
        else growbox_device_identifier(entry_id)
    )
    device = dev_reg.async_get_device_by_identifier(ident, entry_id)
    device_id = device.id if device is not None else None
    uid = entity_unique_id(entry_id, status_key, subentry_id=subentry_id)
    entity_id = ent_reg.async_get_entity_id("sensor", DOMAIN, uid)
    return device_id, entity_id


@callback
def async_fire_activity_event(
    hass: HomeAssistant,
    *,
    name: str,
    kind: str,
    reason_key: str,
    entity_id: str | None = None,
    device_id: str | None = None,
    role: str | None = None,
    target_entity_id: str | None = None,
    from_state: str | int | float | None = None,
    to_state: str | int | float | None = None,
    priority: str | None = None,
    detail: str | None = None,
) -> None:
    """Fire a compact ``kraut_control_activity`` event for the native HA Logbook."""
    payload: dict[str, Any] = {
        ATTR_NAME: name,
        "kind": kind,
        "reason_key": reason_key,
    }
    if entity_id is not None:
        payload[ATTR_ENTITY_ID] = entity_id
    if device_id is not None:
        payload[ATTR_DEVICE_ID] = device_id
    if role is not None:
        payload["role"] = role
    if target_entity_id is not None:
        payload["target_entity_id"] = target_entity_id
    if from_state is not None:
        payload["from_state"] = from_state
    if to_state is not None:
        payload["to_state"] = to_state
    if priority is not None:
        payload["priority"] = priority
    if detail is not None:
        payload["detail"] = detail
    hass.bus.async_fire(EVENT_KRAUT_CONTROL_ACTIVITY, payload)


# ---------------------------------------------------------------------------
# 10-language Logbook localization (synchronous @callback, Hassfest-safe)
# ---------------------------------------------------------------------------

_ROLES: Final[dict[str, dict[str, str]]] = {
    "en": {
        "grow_light": "Grow light",
        "exhaust_fan": "Exhaust fan",
        "circulation_fan": "Circulation fan",
        "humidifier": "Humidifier",
        "dehumidifier": "Dehumidifier",
        "heater": "Heater",
        "cooler": "Cooler",
        "irrigation_valve": "Irrigation",
        "co2_valve": "CO2 valve",
        "room_ventilation": "Room ventilation",
        "room_humidifier": "Room humidifier",
        "room_dehumidifier": "Room dehumidifier",
        "room_cooler": "Room cooler",
        "room_heater": "Room heater",
        "shading_cover": "Shading cover",
    },
    "de": {
        "grow_light": "Grow-Lampe",
        "exhaust_fan": "Abluft",
        "circulation_fan": "Umluft",
        "humidifier": "Luftbefeuchter",
        "dehumidifier": "Luftentfeuchter",
        "heater": "Heizung",
        "cooler": "Kühlung",
        "irrigation_valve": "Bewässerung",
        "co2_valve": "CO2-Ventil",
        "room_ventilation": "Raumlüftung",
        "room_humidifier": "Raum-Befeuchter",
        "room_dehumidifier": "Raum-Entfeuchter",
        "room_cooler": "Raum-Kühlung",
        "room_heater": "Raum-Heizung",
        "shading_cover": "Sonnenschutz-Rollo",
    },
    "ar": {
        "grow_light": "إضاءة النمو",
        "exhaust_fan": "مروحة الشفط",
        "circulation_fan": "مروحة التدوير",
        "humidifier": "المرطب",
        "dehumidifier": "مزيل الرطوبة",
        "heater": "المدفأة",
        "cooler": "المبرد",
        "irrigation_valve": "الري",
        "co2_valve": "صمام CO2",
        "room_ventilation": "تهوية الغرفة",
        "room_humidifier": "مرطب الغرفة",
        "room_dehumidifier": "مزيل رطوبة الغرفة",
        "room_cooler": "مبرد الغرفة",
        "room_heater": "مدفأة الغرفة",
        "shading_cover": "ستارة التظليل",
    },
    "es": {
        "grow_light": "Luz de cultivo",
        "exhaust_fan": "Extractor",
        "circulation_fan": "Ventilador",
        "humidifier": "Humidificador",
        "dehumidifier": "Deshumidificador",
        "heater": "Calefactor",
        "cooler": "Refrigeración",
        "irrigation_valve": "Riego",
        "co2_valve": "Válvula CO2",
        "room_ventilation": "Ventilación de sala",
        "room_humidifier": "Humidificador de sala",
        "room_dehumidifier": "Deshumidificador de sala",
        "room_cooler": "Refrigeración de sala",
        "room_heater": "Calefacción de sala",
        "shading_cover": "Persiana solar",
    },
    "fr": {
        "grow_light": "Éclairage",
        "exhaust_fan": "Extracteur",
        "circulation_fan": "Ventilateur",
        "humidifier": "Humidificateur",
        "dehumidifier": "Déshumidificateur",
        "heater": "Chauffage",
        "cooler": "Refroidissement",
        "irrigation_valve": "Irrigation",
        "co2_valve": "Vanne CO2",
        "room_ventilation": "Ventilation de pièce",
        "room_humidifier": "Humidificateur de pièce",
        "room_dehumidifier": "Déshumidificateur de pièce",
        "room_cooler": "Climatisation de pièce",
        "room_heater": "Chauffage de pièce",
        "shading_cover": "Volet solaire",
    },
    "it": {
        "grow_light": "Luce di coltivazione",
        "exhaust_fan": "Estrattore",
        "circulation_fan": "Ventilatore",
        "humidifier": "Umidificatore",
        "dehumidifier": "Deumidificatore",
        "heater": "Riscaldatore",
        "cooler": "Raffreddamento",
        "irrigation_valve": "Irrigazione",
        "co2_valve": "Valvola CO2",
        "room_ventilation": "Ventilazione stanza",
        "room_humidifier": "Umidificatore stanza",
        "room_dehumidifier": "Deumidificatore stanza",
        "room_cooler": "Raffreddamento stanza",
        "room_heater": "Riscaldamento stanza",
        "shading_cover": "Tenda oscurante",
    },
    "pl": {
        "grow_light": "Lampa",
        "exhaust_fan": "Wyciąg",
        "circulation_fan": "Wentylator mieszający",
        "humidifier": "Nawilżacz",
        "dehumidifier": "Osuszacz",
        "heater": "Grzejnik",
        "cooler": "Chłodzenie",
        "irrigation_valve": "Nawadnianie",
        "co2_valve": "Zawór CO2",
        "room_ventilation": "Wentylacja pokoju",
        "room_humidifier": "Nawilżacz pokoju",
        "room_dehumidifier": "Osuszacz pokoju",
        "room_cooler": "Chłodzenie pokoju",
        "room_heater": "Ogrzewanie pokoju",
        "shading_cover": "Roleta przeciwsłoneczna",
    },
    "pt": {
        "grow_light": "Luz de cultivo",
        "exhaust_fan": "Exaustor",
        "circulation_fan": "Ventilador",
        "humidifier": "Umidificador",
        "dehumidifier": "Desumidificador",
        "heater": "Aquecedor",
        "cooler": "Resfriamento",
        "irrigation_valve": "Irrigação",
        "co2_valve": "Válvula CO2",
        "room_ventilation": "Ventilação da sala",
        "room_humidifier": "Umidificador da sala",
        "room_dehumidifier": "Desumidificador da sala",
        "room_cooler": "Ar-condicionado da sala",
        "room_heater": "Aquecimento da sala",
        "shading_cover": "Persiana solar",
    },
    "tr": {
        "grow_light": "Yetiştirme ışığı",
        "exhaust_fan": "Egzoz fanı",
        "circulation_fan": "Sirkülasyon fanı",
        "humidifier": "Nemlendirici",
        "dehumidifier": "Nem alıcı",
        "heater": "Isıtıcı",
        "cooler": "Soğutucu",
        "irrigation_valve": "Sulama",
        "co2_valve": "CO2 vanası",
        "room_ventilation": "Oda havalandırması",
        "room_humidifier": "Oda nemlendiricisi",
        "room_dehumidifier": "Oda nem alıcısı",
        "room_cooler": "Oda soğutucusu",
        "room_heater": "Oda ısıtıcısı",
        "shading_cover": "Güneşlik perde",
    },
    "uk": {
        "grow_light": "Лампа",
        "exhaust_fan": "Витяжка",
        "circulation_fan": "Вентилятор обдуву",
        "humidifier": "Зволожувач",
        "dehumidifier": "Осушувач",
        "heater": "Обігрівач",
        "cooler": "Охолодження",
        "irrigation_valve": "Полив",
        "co2_valve": "Клапан CO2",
        "room_ventilation": "Вентиляція кімнати",
        "room_humidifier": "Зволожувач кімнати",
        "room_dehumidifier": "Осушувач кімнати",
        "room_cooler": "Охолодження кімнати",
        "room_heater": "Обігрів кімнати",
        "shading_cover": "Сонцезахисна ролета",
    },
}

_PHASES: Final[dict[str, dict[str, str]]] = {
    "en": {
        "seedling": "Seedling / Clone",
        "early_veg": "Early Vegetative",
        "late_veg": "Late Vegetative",
        "stretch": "Stretch / Transition",
        "early_flower": "Early / Mid Flower",
        "late_flower": "Late Flower / Ripening",
        "drying": "Drying (60/60)",
        "curing": "Curing / Standby",
    },
    "de": {
        "seedling": "Keimling / Steckling",
        "early_veg": "Frühe Vegetation",
        "late_veg": "Späte Vegetation",
        "stretch": "Stretch / Übergang",
        "early_flower": "Frühe / Mittlere Blüte",
        "late_flower": "Späte Blüte / Reifung",
        "drying": "Trocknung (60/60)",
        "curing": "Curing / Standby",
    },
}

_REASONS: Final[dict[str, dict[str, str]]] = {
    "en": {
        "optimal": "optimal conditions",
        "idle": "target band reached",
        "standby": "standby mode",
        "sunrise_ramp": "sunrise ramp",
        "sunset_ramp": "sunset ramp",
        "photoperiod_day": "daytime photoperiod",
        "phase_light_preset": "phase light preset",
        "ppfd_target_loop": "PPFD target loop",
        "dark_period": "dark period",
        "drying_light_locked": "drying dark lock",
        "inspection_light_dim": "inspection light",
        "thermal_light_dimming": "thermal light dimming",
        "emergency_thermal_cutoff": "emergency over-temperature cutoff",
        "emergency_thermal_purge": "emergency thermal exhaust purge",
        "mold_guard_purge": "mold & dew-point guard purge",
        "mold_guard_circulation": "mold-guard airflow boost",
        "pre_dark_purge": "pre-dark moisture purge",
        "passive_exhaust_cooling": "passive exhaust cooling",
        "passive_exhaust_dehumidifying": "passive exhaust dehumidifying",
        "passive_exhaust_modulation": "passive humidity/VPD modulation",
        "quiet_hours_exhaust_cap": "quiet-hours fan cap",
        "quiet_hours_circulation_cap": "quiet-hours circulation cap",
        "canopy_circulation": "canopy airflow",
        "drying_gentle_circulation": "gentle drying circulation",
        "vpd_humidifying": "VPD humidification",
        "vpd_dehumidifying": "VPD / humidity removal",
        "dehumidifier_heat_trap_guard": "dehumidifier heat-trap guard",
        "heating": "canopy heating",
        "cooling": "active cooling",
        "mutual_exclusion_guard": "mutual exclusion guard",
        "paused_tending": "paused during tending",
        "tending_gentle_exhaust": "gentle tending exhaust",
        "tending_gentle_breeze": "gentle tending breeze",
        "paused_window_open": "paused while window open",
        "solar_heat_gain_shading": "solar heat-gain protection",
        "shading_open": "shading opened",
        "arbiter_room_dehumidify": "shared Lung-Room dehumidification",
        "arbiter_room_humidify": "shared Lung-Room humidification",
        "arbiter_room_cool": "shared Lung-Room cooling",
        "arbiter_room_heat": "shared Lung-Room heating",
        "arbiter_room_ventilation_boost": "Lung-Room ventilation boost",
        "arbiter_throttle_for_humidification": "ventilation throttled to preserve humidity",
        "active_irrigation_pulse": "irrigation pulse",
        "manual_water_now_pulse": "manual Water Now pulse",
        "pulse_complete": "irrigation pulse complete",
        "emergency_leak_lockout": "water leak detected",
        "water_leak_detected": "water leak detected",
        "high_temperature_dimming": "thermal light dimming active",
        "botrytis_mold_ceiling": "canopy mold / dew-point ceiling exceeded",
        "lung_room_mold_ceiling": "Lung-Room mold humidity ceiling exceeded",
        "curing_burp_needed": "curing jar humidity high — burp needed",
        "empty_reservoir_lockout": "empty reservoir / dry-run protection",
        "max_pulse_watchdog_cutoff": "max pulse watchdog cutoff",
        "daily_runtime_cap_cutoff": "daily irrigation cap reached",
        "no_moisture_response_lockout": "no soil-moisture response lockout",
        "flowering_dark_period_door_open": "tent door opened during flowering dark period",
        "critical_over_temperature": "critical canopy over-temperature",
        "grow_light_stuck_on": "grow light still drawing power in dark period",
        "grow_light_failure": "grow light power drop while commanded on",
        "exhaust_fan_failure": "exhaust fan wattage failure",
        "co2_enrichment": "CO2 enrichment",
        "co2_suspended_for_exhaust": "CO2 paused during high exhaust",
    },
    "de": {
        "optimal": "optimale Bedingungen",
        "idle": "Zielband erreicht",
        "standby": "Standby-Modus",
        "sunrise_ramp": "Sonnenaufgangs-Rampe",
        "sunset_ramp": "Sonnenuntergangs-Rampe",
        "photoperiod_day": "Lichtphase (Tag)",
        "phase_light_preset": "Phasen-Lichtvorgabe",
        "ppfd_target_loop": "PPFD-Zielregelung",
        "dark_period": "Dunkelphase",
        "drying_light_locked": "Trocknungs-Dunkelsperre",
        "inspection_light_dim": "Inspektionslicht",
        "thermal_light_dimming": "thermisches Dimmen",
        "emergency_thermal_cutoff": "Notabschaltung wegen Übertemperatur",
        "emergency_thermal_purge": "Notlüftung wegen Übertemperatur",
        "mold_guard_purge": "Schimmel- & Taupunktschutz",
        "mold_guard_circulation": "Umluft-Schub gegen Schimmelrisiko",
        "pre_dark_purge": "Vorentfeuchtung vor Licht-aus",
        "passive_exhaust_cooling": "passive Abluftkühlung",
        "passive_exhaust_dehumidifying": "passive Entfeuchtung über Abluft",
        "passive_exhaust_modulation": "passive VPD-/Feuchteregelung",
        "quiet_hours_exhaust_cap": "Nachtruhe-Abluftbegrenzung",
        "quiet_hours_circulation_cap": "Nachtruhe-Umluftbegrenzung",
        "canopy_circulation": "Blätterdach-Umluft",
        "drying_gentle_circulation": "sanfte Trocknungs-Umluft",
        "vpd_humidifying": "VPD-Befeuchtung",
        "vpd_dehumidifying": "VPD- / Feuchteabfuhr",
        "dehumidifier_heat_trap_guard": "Entfeuchter-Wärmestauschutz",
        "heating": "Heizen",
        "cooling": "aktives Kühlen",
        "mutual_exclusion_guard": "Gegenlauf-Sperre",
        "paused_tending": "pausiert während Pflege",
        "tending_gentle_exhaust": "sanfte Pflege-Abluft",
        "tending_gentle_breeze": "sanfte Pflege-Umluft",
        "paused_window_open": "pausiert bei offenem Fenster",
        "solar_heat_gain_shading": "Sonnenschutz zur Temperatursenkung",
        "shading_open": "Sonnenschutz geöffnet",
        "arbiter_room_dehumidify": "Lung-Room-Entfeuchtung",
        "arbiter_room_humidify": "Lung-Room-Befeuchtung",
        "arbiter_room_cool": "Lung-Room-Kühlung",
        "arbiter_room_heat": "Lung-Room-Heizung",
        "arbiter_room_ventilation_boost": "Raumlüftungs-Schub",
        "arbiter_throttle_for_humidification": "Raumlüftung gedrosselt (Feuchte halten)",
        "active_irrigation_pulse": "Bewässerungspuls",
        "manual_water_now_pulse": "manueller Bewässerungspuls",
        "pulse_complete": "Bewässerungspuls beendet",
        "emergency_leak_lockout": "Wasserleck erkannt",
        "water_leak_detected": "Wasserleck erkannt",
        "high_temperature_dimming": "thermisches Dimmen aktiv",
        "botrytis_mold_ceiling": "Schimmel-/Taupunktobergrenze im Zelt überschritten",
        "lung_room_mold_ceiling": "Schimmel-Feuchtegrenze im Lung Room überschritten",
        "curing_burp_needed": "Curing-Glas zu feucht — Lüften (Burp) nötig",
        "empty_reservoir_lockout": "Tank leer / Trockenlaufschutz",
        "max_pulse_watchdog_cutoff": "Puls-Watchdog-Abschaltung",
        "daily_runtime_cap_cutoff": "Tages-Bewässerungslimit erreicht",
        "no_moisture_response_lockout": "keine Bodenfeuchte-Reaktion (Sperre)",
        "flowering_dark_period_door_open": "Zelttür in Blüte-Dunkelphase geöffnet",
        "critical_over_temperature": "kritische Übertemperatur am Blätterdach",
        "grow_light_stuck_on": "Grow-Lampe zieht Leistung in Dunkelphase",
        "grow_light_failure": "Leistungsabfall an eingeschalteter Grow-Lampe",
        "exhaust_fan_failure": "Leistungsausfall der Abluft",
        "co2_enrichment": "CO2-Anreicherung",
        "co2_suspended_for_exhaust": "CO2 bei hoher Abluft pausiert",
    },
}

_TEMPLATES: Final[dict[str, dict[str, str]]] = {
    "en": {
        "on": "turned on",
        "off": "turned off",
        "cover_closed": "closed",
        "cover_opened": "opened",
        "irr_started": "started",
        "irr_stopped": "stopped",
        "manual_hold": "Manual override detected on {target} ({detail} min hold)",
        "safety": "Safety alert: {reason}",
        "phase_change": "Growth phase changed: {from_state} → {to_state}",
        "maintenance": "Maintenance pause started ({detail} min)",
        "resume_autopilot": "Autopilot resumed (holds & pauses cleared)",
        "run_started": "New grow run started ({to_state})",
        "run_finished": "Grow run finished → {to_state}",
    },
    "de": {
        "on": "eingeschaltet",
        "off": "ausgeschaltet",
        "cover_closed": "geschlossen",
        "cover_opened": "geöffnet",
        "irr_started": "gestartet",
        "irr_stopped": "beendet",
        "manual_hold": "Manueller Eingriff an {target} erkannt ({detail} Min. Haltezeit)",
        "safety": "Sicherheitsalarm: {reason}",
        "phase_change": "Wachstumsphase gewechselt: {from_state} → {to_state}",
        "maintenance": "Wartungspause gestartet ({detail} Min.)",
        "resume_autopilot": "Autopilot fortgesetzt (Haltezeiten & Pausen gelöscht)",
        "run_started": "Neuer Grow-Durchgang gestartet ({to_state})",
        "run_finished": "Grow-Durchgang abgeschlossen → {to_state}",
    },
    "ar": {
        "on": "تم التشغيل",
        "off": "تم الإيقاف",
        "cover_closed": "مغلق",
        "cover_opened": "مفتوح",
        "irr_started": "بدأ",
        "irr_stopped": "توقف",
        "manual_hold": "تم اكتشاف تجاوز يدوي على {target} (تعليق {detail} دقيقة)",
        "safety": "تنبيه أمان: {reason}",
        "phase_change": "تم تغيير مرحلة النمو: {from_state} → {to_state}",
        "maintenance": "بدأت استراحة الصيانة ({detail} دقيقة)",
        "resume_autopilot": "تم استئناف التشغيل التلقائي",
        "run_started": "بدأت دورة نمو جديدة ({to_state})",
        "run_finished": "انتهت دورة النمو → {to_state}",
    },
    "es": {
        "on": "encendido",
        "off": "apagado",
        "cover_closed": "cerrada",
        "cover_opened": "abierta",
        "irr_started": "iniciado",
        "irr_stopped": "detenido",
        "manual_hold": "Anulación manual detectada en {target} ({detail} min)",
        "safety": "Alerta de seguridad: {reason}",
        "phase_change": "Fase cambiada: {from_state} → {to_state}",
        "maintenance": "Pausa de mantenimiento iniciada ({detail} min)",
        "resume_autopilot": "Piloto automático reanudado",
        "run_started": "Nuevo ciclo iniciado ({to_state})",
        "run_finished": "Ciclo finalizado → {to_state}",
    },
    "fr": {
        "on": "allumé",
        "off": "éteint",
        "cover_closed": "fermé",
        "cover_opened": "ouvert",
        "irr_started": "démarrée",
        "irr_stopped": "arrêtée",
        "manual_hold": "Forçage manuel détecté sur {target} ({detail} min)",
        "safety": "Alerte de sécurité : {reason}",
        "phase_change": "Phase modifiée : {from_state} → {to_state}",
        "maintenance": "Pause de maintenance démarrée ({detail} min)",
        "resume_autopilot": "Pilote automatique repris",
        "run_started": "Nouvelle session démarrée ({to_state})",
        "run_finished": "Session terminée → {to_state}",
    },
    "it": {
        "on": "acceso",
        "off": "spento",
        "cover_closed": "chiusa",
        "cover_opened": "aperta",
        "irr_started": "avviata",
        "irr_stopped": "arrestata",
        "manual_hold": "Forzatura manuale rilevata su {target} ({detail} min)",
        "safety": "Allarme sicurezza: {reason}",
        "phase_change": "Fase cambiata: {from_state} → {to_state}",
        "maintenance": "Pausa di manutenzione avviata ({detail} min)",
        "resume_autopilot": "Autopilota ripreso",
        "run_started": "Nuovo ciclo avviato ({to_state})",
        "run_finished": "Ciclo concluso → {to_state}",
    },
    "pl": {
        "on": "włączono",
        "off": "wyłączono",
        "cover_closed": "zamknięto",
        "cover_opened": "otwarto",
        "irr_started": "uruchomiono",
        "irr_stopped": "zatrzymano",
        "manual_hold": "Wykryto ręczną zmianę na {target} (wstrzymanie {detail} min)",
        "safety": "Alarm bezpieczeństwa: {reason}",
        "phase_change": "Zmieniono fazę: {from_state} → {to_state}",
        "maintenance": "Rozpoczęto przerwę serwisową ({detail} min)",
        "resume_autopilot": "Wznowiono autopilota",
        "run_started": "Rozpoczęto nowy cykl ({to_state})",
        "run_finished": "Zakończono cykl → {to_state}",
    },
    "pt": {
        "on": "ligado",
        "off": "desligado",
        "cover_closed": "fechada",
        "cover_opened": "aberta",
        "irr_started": "iniciada",
        "irr_stopped": "parada",
        "manual_hold": "Ajuste manual detetado em {target} ({detail} min)",
        "safety": "Alerta de segurança: {reason}",
        "phase_change": "Fase alterada: {from_state} → {to_state}",
        "maintenance": "Pausa de manutenção iniciada ({detail} min)",
        "resume_autopilot": "Piloto automático retomado",
        "run_started": "Novo ciclo iniciado ({to_state})",
        "run_finished": "Ciclo concluído → {to_state}",
    },
    "tr": {
        "on": "açıldı",
        "off": "kapatıldı",
        "cover_closed": "kapatıldı",
        "cover_opened": "açıldı",
        "irr_started": "başlatıldı",
        "irr_stopped": "durduruldu",
        "manual_hold": "{target} üzerinde manuel müdahale algılandı ({detail} dk)",
        "safety": "Güvenlik uyarısı: {reason}",
        "phase_change": "Evre değişti: {from_state} → {to_state}",
        "maintenance": "Bakım molası başlatıldı ({detail} dk)",
        "resume_autopilot": "Otopilot devam ettirildi",
        "run_started": "Yeni dönem başlatıldı ({to_state})",
        "run_finished": "Dönem tamamlandı → {to_state}",
    },
    "uk": {
        "on": "увімкнено",
        "off": "вимкнено",
        "cover_closed": "закрито",
        "cover_opened": "відкрито",
        "irr_started": "запущено",
        "irr_stopped": "зупинено",
        "manual_hold": "Виявлено ручне втручання на {target} ({detail} хв)",
        "safety": "Сигнал безпеки: {reason}",
        "phase_change": "Змінено фазу: {from_state} → {to_state}",
        "maintenance": "Розпочато паузу обслуговування ({detail} хв)",
        "resume_autopilot": "Автопілот відновлено",
        "run_started": "Розпочато новий цикл ({to_state})",
        "run_finished": "Цикл завершено → {to_state}",
    },
}


def _normalize_locale(raw_language: str | None) -> str:
    if not raw_language:
        return "en"
    base = raw_language.strip().lower().replace("_", "-").split("-")[0]
    return base if base in _TEMPLATES else "en"


def _role_label(lang: str, role: str | None) -> str:
    if not role:
        return "Actuator"
    return _ROLES.get(lang, _ROLES["en"]).get(role) or _ROLES["en"].get(role, role)


def _reason_label(lang: str, reason_key: str) -> str:
    base_key = reason_key.split(":", 1)[0]
    return (
        _REASONS.get(lang, _REASONS["en"]).get(base_key)
        or _REASONS["en"].get(base_key)
        or base_key.replace("_", " ")
    )


def _phase_label(lang: str, phase_key: str) -> str:
    return (
        _PHASES.get(lang, _PHASES["en"]).get(phase_key)
        or _PHASES["en"].get(phase_key)
        or phase_key.replace("_", " ")
    )


def _format_level(val: float | int) -> str:
    return f"{round(float(val))}%"


def _format_actuator_message(data: dict[str, Any], *, lang: str) -> str:
    tpl = _TEMPLATES[lang]
    role = str(data.get("role", ""))
    role_text = _role_label(lang, role)
    detail = data.get("detail")
    subject = f"{role_text} {detail}" if detail else role_text
    from_state = data.get("from_state")
    to_state = data.get("to_state")

    if role == ActuatorRole.SHADING_COVER.value:
        action = tpl["cover_closed"] if to_state == "closed" else tpl["cover_opened"]
        base = f"{subject} {action}"
    elif role == ActuatorRole.IRRIGATION_VALVE.value:
        action = tpl["irr_started"] if to_state == "on" else tpl["irr_stopped"]
        base = f"{subject}: {action}"
    elif isinstance(to_state, (int, float)) and not isinstance(to_state, bool):
        if isinstance(from_state, (int, float)) and not isinstance(from_state, bool):
            base = f"{subject} {_format_level(from_state)} → {_format_level(to_state)}"
        else:
            base = f"{subject} → {_format_level(to_state)}"
    else:
        action = tpl["on"] if to_state == "on" else tpl["off"]
        base = f"{subject} {action}"

    reason_key = str(data.get("reason_key", ""))
    priority = data.get("priority")
    reason_text = _reason_label(lang, reason_key) if reason_key else ""
    if reason_text and priority:
        return f"{base} ({reason_text} · {priority})"
    if reason_text:
        return f"{base} ({reason_text})"
    return base


def format_activity_message(data: dict[str, Any], *, language: str | None) -> str:
    """Format a ``kraut_control_activity`` payload into a localized human-readable sentence."""
    lang = _normalize_locale(language)
    tpl = _TEMPLATES[lang]
    kind = str(data.get("kind", "actuator"))
    reason_key = str(data.get("reason_key", ""))
    priority = data.get("priority")

    if kind == "actuator":
        return _format_actuator_message(data, lang=lang)
    if kind == "manual_hold":
        target = (
            _role_label(lang, data.get("role"))
            if data.get("role")
            else str(data.get("target_entity_id", "actuator"))
        )
        return tpl["manual_hold"].format(target=target, detail=data.get("detail", ""))
    if kind == "safety":
        reason_text = _reason_label(lang, reason_key)
        base = tpl["safety"].format(reason=reason_text)
        return f"{base} ({priority})" if priority else base
    if kind == "phase_change":
        return tpl["phase_change"].format(
            from_state=_phase_label(lang, str(data.get("from_state", ""))),
            to_state=_phase_label(lang, str(data.get("to_state", ""))),
        )
    if kind == "maintenance":
        return tpl["maintenance"].format(detail=data.get("detail", ""))
    if kind == "resume_autopilot":
        return tpl["resume_autopilot"]
    if kind == "run_started":
        return tpl["run_started"].format(
            to_state=_phase_label(lang, str(data.get("to_state", ""))),
        )
    if kind == "run_finished":
        return tpl["run_finished"].format(
            to_state=_phase_label(lang, str(data.get("to_state", ""))),
        )
    return _reason_label(lang, reason_key or kind)


@callback
def async_describe_events(
    hass: HomeAssistant,
    async_describe_event: Callable[
        [str, str, Callable[[LazyEventPartialState], dict[str, Any]]], None
    ],
) -> None:
    """Describe KrautControl activity events for the Home Assistant Logbook."""

    @callback
    def async_describe_activity_event(event: LazyEventPartialState) -> dict[str, Any]:
        """Convert a ``kraut_control_activity`` event into a Logbook row."""
        data = dict(event.data)
        kind = str(data.get("kind", "actuator"))
        role = data.get("role")
        icon = (
            _ROLE_ICONS.get(str(role), "mdi:greenhouse")
            if kind == "actuator" and role is not None
            else _KIND_ICONS.get(kind, "mdi:greenhouse")
        )
        described: dict[str, Any] = {
            LOGBOOK_ENTRY_NAME: str(data.get(ATTR_NAME) or "KrautControl"),
            LOGBOOK_ENTRY_MESSAGE: format_activity_message(
                data,
                language=getattr(hass.config, "language", "en"),
            ),
            LOGBOOK_ENTRY_ICON: icon,
            LOGBOOK_ENTRY_CONTEXT_ID: event.context_id,
        }
        if (entity_id := data.get(ATTR_ENTITY_ID)) is not None:
            described[LOGBOOK_ENTRY_ENTITY_ID] = entity_id
        return described

    async_describe_event(
        DOMAIN,
        EVENT_KRAUT_CONTROL_ACTIVITY,
        async_describe_activity_event,
    )
