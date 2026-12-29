"""Build strictly redacted GitHub bug-report URLs from in-memory runtime state."""

from __future__ import annotations

import json
import re
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Final
from urllib.parse import quote, urlencode, urlsplit

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import __version__ as HA_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import system_info

from .bindings import has_role_binding
from .cameras import resolve_configured_cameras
from .coercion import opt_str
from .const import (
    CONF_AI_TASK_ENTITY,
    CONF_CO2_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_PPFD_SENSOR,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from .diagnostics import scrub_sensitive_text
from .engine.models import ActuatorRole, ControllerStatus, GeneticsType
from .lung_room_siblings import lung_room_key
from .models import KrautControlConfigEntry, KrautControlRuntimeData

__all__ = [
    "MAX_ISSUE_URL_LENGTH",
    "anonymized_growbox_labels",
    "async_cache_installation_type",
    "async_ensure_installation_type_cached",
    "build_issue_report_url",
    "cached_issue_new_url",
    "cached_manifest_metadata",
    "cached_manifest_version",
    "get_cached_installation_type",
]

MAX_ISSUE_URL_LENGTH: Final = 4096

_INSTALLATION_TYPE_DATA_KEY: Final = f"{DOMAIN}_installation_type"
_DEFAULT_ISSUE_NEW_URL: Final = "https://github.com/manndreas/kraut-control/issues/new"
_ISSUE_TEMPLATE: Final = "bug_report.yml"
_ATTACH_DIAGNOSTICS_REMINDER: Final = (
    "Attach the full Diagnostics download "
    "(Settings -> Devices & services -> KrautControl -> Download diagnostics) "
    "after reviewing it."
)
_TRUNCATED_MARKER: Final = "... (truncated)"
_CONTROL_CHAR_RE: Final = re.compile(r"[\x00-\x1f\x7f]+")

_ACTUATOR_CAPABILITY_LABELS: Final[tuple[tuple[ActuatorRole, str], ...]] = (
    (ActuatorRole.GROW_LIGHT, "light"),
    (ActuatorRole.EXHAUST_FAN, "exhaust"),
    (ActuatorRole.CIRCULATION_FAN, "circulation"),
    (ActuatorRole.HUMIDIFIER, "humidifier"),
    (ActuatorRole.DEHUMIDIFIER, "dehumidifier"),
    (ActuatorRole.HEATER, "heater"),
    (ActuatorRole.COOLER, "cooler"),
)


@dataclass(frozen=True, slots=True)
class _GrowboxSnapshot:
    """Anonymized, precomputed view of one configured growbox entry."""

    label: str
    loaded: bool
    healthy: bool
    phase: str
    mode: str
    setup_line: str
    diag_line: str | None
    room_key: str | None


def _normalize_issue_new_url(raw_url: object) -> str:
    """Validate and normalize a GitHub issue tracker URL to ``.../issues/new``."""
    if not isinstance(raw_url, str) or _CONTROL_CHAR_RE.search(raw_url) is not None:
        return _DEFAULT_ISSUE_NEW_URL
    cleaned = raw_url.strip()
    if not cleaned:
        return _DEFAULT_ISSUE_NEW_URL
    parsed = urlsplit(cleaned)
    if (
        parsed.scheme.lower() != "https"
        or parsed.netloc.lower() != "github.com"
        or parsed.query
        or parsed.fragment
    ):
        return _DEFAULT_ISSUE_NEW_URL

    segments = [segment for segment in parsed.path.split("/") if segment]
    if any(segment in {".", ".."} for segment in segments):
        return _DEFAULT_ISSUE_NEW_URL
    if len(segments) == 3 and segments[2] == "issues":
        return f"https://github.com/{segments[0]}/{segments[1]}/issues/new"
    if len(segments) == 4 and segments[2] == "issues" and segments[3] == "new":
        return f"https://github.com/{segments[0]}/{segments[1]}/issues/new"
    return _DEFAULT_ISSUE_NEW_URL


@lru_cache(maxsize=1)
def cached_manifest_metadata() -> tuple[str, str]:
    """Read and cache ``(version, issue_new_url)`` from ``manifest.json``."""
    manifest_path = Path(__file__).with_name("manifest.json")
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return ("unknown", _DEFAULT_ISSUE_NEW_URL)
    if not isinstance(raw, Mapping):
        return ("unknown", _DEFAULT_ISSUE_NEW_URL)
    version = opt_str(raw.get("version")) or "unknown"
    issue_url = _normalize_issue_new_url(raw.get("issue_tracker"))
    return (version, issue_url)


def cached_manifest_version() -> str:
    """Return the cached integration version string from ``manifest.json``."""
    return cached_manifest_metadata()[0]


def cached_issue_new_url() -> str:
    """Return the validated GitHub ``.../issues/new`` URL from ``manifest.json``."""
    return cached_manifest_metadata()[1]


# Warm once at module import (which HA executes in its import executor) so runtime
# WS calls never perform blocking disk I/O on the asyncio event loop.
cached_manifest_metadata()


def _normalize_installation_type(value: object) -> str | None:
    cleaned = opt_str(value)
    if cleaned is None or cleaned.casefold() == "unknown":
        return None
    scrubbed = scrub_sensitive_text(cleaned)
    collapsed = " ".join(_CONTROL_CHAR_RE.sub(" ", scrubbed).split())
    return collapsed or None


async def async_cache_installation_type(hass: HomeAssistant) -> str | None:
    """Fetch and cache the Home Assistant installation type without ever raising."""
    try:
        info = await system_info.async_get_system_info(hass)
    except Exception:  # noqa: BLE001 - optional metadata lookup must never break report creation
        hass.data[_INSTALLATION_TYPE_DATA_KEY] = ""
        return None
    install_type = (
        _normalize_installation_type(info.get("installation_type"))
        if isinstance(info, Mapping)
        else None
    )
    # Store an empty sentinel on unknown so repeated calls do not re-query system_info.
    hass.data[_INSTALLATION_TYPE_DATA_KEY] = install_type or ""
    return install_type


async def async_ensure_installation_type_cached(hass: HomeAssistant) -> str | None:
    """Return cached installation type, populating ``hass.data`` lazily on first call."""
    if _INSTALLATION_TYPE_DATA_KEY in hass.data:
        return get_cached_installation_type(hass)
    return await async_cache_installation_type(hass)


def get_cached_installation_type(hass: HomeAssistant) -> str | None:
    """Return the previously cached Home Assistant installation type with zero I/O."""
    return _normalize_installation_type(hass.data.get(_INSTALLATION_TYPE_DATA_KEY))


def _ordered_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    """Return all non-disabled KrautControl config entries ordered deterministically by ID."""
    return sorted(
        (entry for entry in hass.config_entries.async_entries(DOMAIN) if entry.disabled_by is None),
        key=lambda entry: entry.entry_id,
    )


def anonymized_growbox_labels(
    entries: Sequence[KrautControlConfigEntry],
) -> dict[str, str]:
    """Map config entry IDs to deterministic ``Growbox 1..N`` labels sorted by ``entry_id``."""
    ordered = sorted(entries, key=lambda entry: entry.entry_id)
    return {entry.entry_id: f"Growbox {idx}" for idx, entry in enumerate(ordered, start=1)}


def _live_runtime(entry: KrautControlConfigEntry) -> KrautControlRuntimeData | None:
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime


def _anonymized_room_indices(
    entries: Sequence[KrautControlConfigEntry],
) -> dict[str, int]:
    """Assign deterministic ``1..M`` indices to distinct Lung Rooms across entries."""
    keys: list[str] = []
    seen: set[str] = set()
    for entry in entries:
        room_key = _entry_room_key(entry)
        if room_key is not None and room_key not in seen:
            seen.add(room_key)
            keys.append(room_key)
    return {key: idx for idx, key in enumerate(keys, start=1)}


def _entry_room_key(entry: KrautControlConfigEntry) -> str | None:
    runtime = _live_runtime(entry)
    if runtime is not None and (coord_key := opt_str(runtime.coordinator.room_key)) is not None:
        return coord_key
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
            return opt_str(lung_room_key(sub))
    return None


def _collect_capabilities(
    entry: KrautControlConfigEntry,
    *,
    room_idx: int | None,
) -> list[str]:
    """Collect strictly anonymous capability tokens and counts (zero entity IDs or names)."""
    caps: list[str] = [
        label for role, label in _ACTUATOR_CAPABILITY_LABELS if has_role_binding(entry.data, role)
    ]
    if opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR)) is not None:
        caps.append("leaf_temp")
    if opt_str(entry.options.get(CONF_PPFD_SENSOR)) is not None:
        caps.append("ppfd")
    if opt_str(entry.options.get(CONF_CO2_SENSOR)) is not None:
        caps.append("co2")
    cam_count = len(resolve_configured_cameras(entry.options))
    if cam_count > 0:
        caps.append(f"cameras={cam_count}")
    if room_idx is not None:
        caps.append(f"lung_room=room-{room_idx}")

    sub_counts: Counter[str] = Counter(sub.subentry_type for sub in entry.subentries.values())
    if irr := sub_counts[SUBENTRY_TYPE_IRRIGATION_ZONE]:
        caps.append(f"irrigation={irr}")
    if jars := sub_counts[SUBENTRY_TYPE_CURING_CONTAINER]:
        caps.append(f"curing_jars={jars}")
    if recipes := sub_counts[SUBENTRY_TYPE_PHASE_RECIPE]:
        caps.append(f"recipes={recipes}")
    if opt_str(entry.options.get(CONF_AI_TASK_ENTITY)) is not None:
        caps.append("ai_task")
    return caps


def _genetics_label(entry: KrautControlConfigEntry) -> str:
    raw = opt_str(entry.data.get(CONF_GENETICS_TYPE))
    if raw is not None:
        try:
            return GeneticsType(raw).value
        except ValueError:
            pass
    return GeneticsType.PHOTOPERIOD.value


def _summarize_tick_diagnostics(
    coord: KrautControlRuntimeData,
) -> tuple[list[str], bool]:
    """Summarize anonymized runtime status, priority, safety flags, and health for one entry."""
    coordinator = coord.coordinator
    data = coordinator.data
    flags: list[str] = []
    diag_parts: list[str] = []
    if data is None:
        flags.append("no_tick_data")
        diag_parts.append("tick=pending")
        healthy = False
    else:
        res = data.result
        diag_parts.append(f"status={res.status.value}")
        diag_parts.append(f"priority=P{int(res.active_priority)}")
        if (reason := opt_str(res.reason_key)) is not None:
            diag_parts.append(f"reason={reason}")
        if data.sensor_degraded:
            flags.append("sensor_degraded")
        if data.in_startup_grace:
            flags.append("startup_grace")
        if safety_codes := sorted({ev.code for ev in res.safety_events if ev.code}):
            flags.append(f"safety={','.join(safety_codes)}")
        locked_zones = sum(
            1 for rt in data.irrigation_zones.values() if rt.result.state.locked_status is not None
        )
        if locked_zones > 0:
            flags.append(f"locked_zones={locked_zones}")
        if relevant_limits := sum(1 for lim in res.limited_actuators if lim.relevant):
            flags.append(f"limited_actuators={relevant_limits}")
        if data.room_arbitration is not None:
            diag_parts.append(f"lung_room={data.room_arbitration.status.value}")
        healthy = (
            coordinator.last_update_success
            and res.status in (ControllerStatus.OPTIMAL, ControllerStatus.STANDBY)
            and not flags
        )

    if not coordinator.last_update_success:
        flags.append("update_failed")
        healthy = False
    if flags:
        diag_parts.append(f"flags=[{', '.join(flags)}]")
    return diag_parts, healthy


def _collect_growbox_snapshots(
    entries: Sequence[KrautControlConfigEntry],
    room_indices: Mapping[str, int],
) -> list[_GrowboxSnapshot]:
    """Capture anonymized per-growbox setup and runtime status strictly from memory."""
    labels = anonymized_growbox_labels(entries)
    snapshots: list[_GrowboxSnapshot] = []

    for entry in entries:
        label = labels[entry.entry_id]
        room_key = _entry_room_key(entry)
        room_idx = room_indices.get(room_key) if room_key is not None else None
        caps = _collect_capabilities(entry, room_idx=room_idx)
        genetics = _genetics_label(entry)

        runtime = _live_runtime(entry)
        if runtime is None:
            state_name = entry.state.value if hasattr(entry.state, "value") else str(entry.state)
            setup_parts = [f"state={state_name}", f"genetics={genetics}"]
            if caps:
                setup_parts.append(f"caps=[{', '.join(caps)}]")
            snapshots.append(
                _GrowboxSnapshot(
                    label=label,
                    loaded=False,
                    healthy=False,
                    phase="unknown",
                    mode="unknown",
                    setup_line=f"- {label}: {', '.join(setup_parts)}",
                    diag_line=f"- {label}: entry_state={state_name}",
                    room_key=room_key,
                )
            )
            continue

        stored = runtime.coordinator.stored_state
        phase = stored.active_phase.value
        mode = stored.operating_mode.value
        setup_parts = [f"phase={phase}", f"mode={mode}", f"genetics={genetics}"]
        if caps:
            setup_parts.append(f"caps=[{', '.join(caps)}]")
        diag_parts, healthy = _summarize_tick_diagnostics(runtime)
        snapshots.append(
            _GrowboxSnapshot(
                label=label,
                loaded=True,
                healthy=healthy,
                phase=phase,
                mode=mode,
                setup_line=f"- {label}: {', '.join(setup_parts)}",
                diag_line=f"- {label}: {', '.join(diag_parts)}",
                room_key=room_key,
            )
        )

    return snapshots


def _build_environment_section(
    hass: HomeAssistant,
    snapshots: Sequence[_GrowboxSnapshot],
) -> str:
    """Build the redacted ``environment`` issue form field."""
    install_type = get_cached_installation_type(hass)
    ha_line = (
        f"Home Assistant: {HA_VERSION} ({install_type})"
        if install_type is not None
        else f"Home Assistant: {HA_VERSION}"
    )
    loaded_count = sum(1 for item in snapshots if item.loaded)
    return "\n".join(
        (
            ha_line,
            f"KrautControl: {cached_manifest_version()}",
            f"Configured growboxes: {len(snapshots)} ({loaded_count} loaded)",
        )
    )


def _render_setup_section(
    snapshots: Sequence[_GrowboxSnapshot],
    room_indices: Mapping[str, int],
    *,
    collapse_healthy: bool,
) -> str:
    """Render the anonymized ``setup`` form field, optionally collapsing healthy entries."""
    if not snapshots:
        return "Configured growboxes: 0"
    lines: list[str] = []
    if not collapse_healthy:
        lines.extend(item.setup_line for item in snapshots)
    else:
        healthy_modes: Counter[str] = Counter()
        for item in snapshots:
            if item.healthy:
                healthy_modes[item.mode] += 1
            else:
                lines.append(item.setup_line)
        healthy_count = sum(healthy_modes.values())
        if healthy_count > 0:
            word = "growbox" if healthy_count == 1 else "growboxes"
            mode_parts = [
                f"{count}x {mode}" if count > 1 else mode
                for mode, count in sorted(healthy_modes.items())
            ]
            lines.append(
                f"+ {healthy_count} healthy {word} omitted (modes: {', '.join(mode_parts)})"
            )

    # Summarize shared Lung Rooms purely by anonymous indices (Room 1 -> Growbox 1, Growbox 2).
    room_members: dict[int, list[str]] = {}
    for item in snapshots:
        if item.room_key is not None and (idx := room_indices.get(item.room_key)) is not None:
            room_members.setdefault(idx, []).append(item.label)
    shared_rooms = [
        f"Room {idx} ({', '.join(members)})"
        for idx, members in sorted(room_members.items())
        if len(members) >= 2
    ]
    if shared_rooms:
        lines.append(f"Shared Lung Rooms: {'; '.join(shared_rooms)}")
    return "\n".join(lines)


def _build_active_repairs_line(hass: HomeAssistant) -> str | None:
    """Aggregate active non-ignored KrautControl repair issues by translation key only."""
    registry = ir.async_get(hass)
    counts: Counter[str] = Counter()
    for issue in registry.issues.values():
        if issue.domain != DOMAIN or not issue.active or issue.dismissed_version is not None:
            continue
        key = opt_str(issue.translation_key) or "unknown"
        counts[key] += 1
    if not counts:
        return None
    summary = ", ".join(f"{key} ({count})" for key, count in sorted(counts.items()))
    return f"Active repairs: {summary}"


def _render_diagnostics_body(
    snapshots: Sequence[_GrowboxSnapshot],
    repairs_line: str | None,
    *,
    only_unhealthy: bool,
    max_entries: int | None,
) -> str:
    """Assemble the anonymized runtime diagnostics body before the closing reminder."""
    lines: list[str] = []
    if repairs_line is not None:
        lines.append(repairs_line)
    entry_lines = [
        item.diag_line
        for item in snapshots
        if item.diag_line is not None and (not only_unhealthy or not item.healthy)
    ]
    if max_entries is not None and len(entry_lines) > max_entries:
        omitted = len(entry_lines) - max_entries
        entry_lines = [*entry_lines[:max_entries], f"... (+{omitted} more)"]
    lines.extend(entry_lines)
    if not lines:
        lines.append("All configured growboxes report nominal status.")
    return "\n".join(lines)


def _encode_issue_url(
    base_url: str,
    *,
    environment: str,
    setup: str,
    diagnostics: str,
) -> str:
    query = urlencode(
        (
            ("template", _ISSUE_TEMPLATE),
            ("environment", environment),
            ("setup", setup),
            ("diagnostics", diagnostics),
        ),
        quote_via=quote,
    )
    return f"{base_url}?{query}"


def _binary_search_prefix(text: str, fits: Callable[[str], bool]) -> int:
    """Return the largest prefix length ``k`` in ``0..len(text)`` where ``fits(text[:k])``."""
    lo = 0
    hi = len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if fits(text[:mid]):
            lo = mid
        else:
            hi = mid - 1
    return lo


def _hard_trim_to_limit(
    base_url: str,
    *,
    environment: str,
    setup: str,
    diagnostics_body: str,
) -> str:
    """Trim diagnostics (then setup/environment if needed) so the URL never exceeds 4096 chars."""

    def _diag_with_prefix(prefix: str) -> str:
        trimmed = prefix.rstrip()
        if trimmed:
            return f"{trimmed}\n{_TRUNCATED_MARKER}\n{_ATTACH_DIAGNOSTICS_REMINDER}"
        return f"{_TRUNCATED_MARKER}\n{_ATTACH_DIAGNOSTICS_REMINDER}"

    def _fits_diag(prefix: str) -> bool:
        return (
            len(
                _encode_issue_url(
                    base_url,
                    environment=environment,
                    setup=setup,
                    diagnostics=_diag_with_prefix(prefix),
                )
            )
            <= MAX_ISSUE_URL_LENGTH
        )

    if _fits_diag(""):
        best_len = _binary_search_prefix(diagnostics_body, _fits_diag)
        return _encode_issue_url(
            base_url,
            environment=environment,
            setup=setup,
            diagnostics=_diag_with_prefix(diagnostics_body[:best_len]),
        )

    reminder_only = _encode_issue_url(
        base_url,
        environment=environment,
        setup=setup,
        diagnostics=_ATTACH_DIAGNOSTICS_REMINDER,
    )
    if len(reminder_only) <= MAX_ISSUE_URL_LENGTH:
        return reminder_only

    def _setup_with_prefix(prefix: str) -> str:
        trimmed = prefix.rstrip()
        return f"{trimmed}\n{_TRUNCATED_MARKER}" if trimmed else _TRUNCATED_MARKER

    def _fits_setup(prefix: str) -> bool:
        return (
            len(
                _encode_issue_url(
                    base_url,
                    environment=environment,
                    setup=_setup_with_prefix(prefix),
                    diagnostics=_ATTACH_DIAGNOSTICS_REMINDER,
                )
            )
            <= MAX_ISSUE_URL_LENGTH
        )

    if _fits_setup(""):
        best_setup_len = _binary_search_prefix(setup, _fits_setup)
        return _encode_issue_url(
            base_url,
            environment=environment,
            setup=_setup_with_prefix(setup[:best_setup_len]),
            diagnostics=_ATTACH_DIAGNOSTICS_REMINDER,
        )

    best_env_len = _binary_search_prefix(
        environment,
        lambda prefix: (
            len(
                _encode_issue_url(
                    base_url,
                    environment=prefix,
                    setup=_TRUNCATED_MARKER,
                    diagnostics=_ATTACH_DIAGNOSTICS_REMINDER,
                )
            )
            <= MAX_ISSUE_URL_LENGTH
        ),
    )
    return _encode_issue_url(
        base_url,
        environment=environment[:best_env_len].rstrip(),
        setup=_TRUNCATED_MARKER,
        diagnostics=_ATTACH_DIAGNOSTICS_REMINDER,
    )


def build_issue_report_url(hass: HomeAssistant) -> str:
    """Build a strictly redacted, length-bounded GitHub bug-report URL with zero blocking I/O."""
    base_url = cached_issue_new_url()
    entries = _ordered_entries(hass)
    room_indices = _anonymized_room_indices(entries)
    snapshots = _collect_growbox_snapshots(entries, room_indices)
    environment = _build_environment_section(hass, snapshots)
    repairs_line = _build_active_repairs_line(hass)

    compaction_plans: tuple[tuple[bool, bool, int | None], ...] = (
        (False, False, None),
        (False, True, 8),
        (True, True, 6),
    )
    setup_text = ""
    diag_body = ""
    for collapse_healthy, only_unhealthy, max_entries in compaction_plans:
        setup_text = _render_setup_section(
            snapshots,
            room_indices,
            collapse_healthy=collapse_healthy,
        )
        diag_body = _render_diagnostics_body(
            snapshots,
            repairs_line,
            only_unhealthy=only_unhealthy,
            max_entries=max_entries,
        )
        url = _encode_issue_url(
            base_url,
            environment=environment,
            setup=setup_text,
            diagnostics=f"{diag_body}\n{_ATTACH_DIAGNOSTICS_REMINDER}",
        )
        if len(url) <= MAX_ISSUE_URL_LENGTH:
            return url

    return _hard_trim_to_limit(
        base_url,
        environment=environment,
        setup=setup_text,
        diagnostics_body=diag_body,
    )
