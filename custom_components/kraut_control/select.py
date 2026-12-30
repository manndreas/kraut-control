"""Select entities for KrautControl operating mode, lifecycle phase, and CONFIG enums."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Final

from homeassistant.components.select import DOMAIN as SELECT_DOMAIN
from homeassistant.components.select import SelectEntity, SelectEntityDescription
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .advisors.capabilities import has_dimmable_grow_light
from .coercion import opt_str, safe_enum
from .const import CONF_BASE_PHASE, CONF_PPFD_SENSOR, DOMAIN
from .coordinator import KrautControlCoordinator
from .coordinator.run_actions import CUSTOM_PHASE_PREFIX
from .engine import (
    MOTHER_ALLOWED_PHASES,
    GrowthPhase,
    LightIntensityMode,
    OperatingMode,
    RunType,
    normalize_run_type,
)
from .entity import KrautControlEntity, KrautControlOptionEntity
from .models import KrautControlConfigEntry
from .settings_catalog import get_setting_spec

__all__ = [
    "PARALLEL_UPDATES",
    "SELECT_DESCRIPTIONS",
    "KrautControlConfigSelect",
    "KrautControlGrowthPhaseSelect",
    "KrautControlOperatingModeSelect",
    "KrautControlSelectDescription",
    "async_setup_entry",
]

PARALLEL_UPDATES: Final = 0

_LIGHT_INTENSITY_OPTIONS: Final[tuple[str, ...]] = get_setting_spec("light_intensity_mode").options
_LIGHT_INTENSITY_OPTIONS_WITHOUT_PPFD: Final[tuple[str, ...]] = tuple(
    opt for opt in _LIGHT_INTENSITY_OPTIONS if opt != LightIntensityMode.PPFD_TARGET.value
)


def _always_supported(_coordinator: KrautControlCoordinator) -> bool:
    """Default capability predicate for unconditionally available select entities."""
    return True


def _canonical_str(value: object) -> str | None:
    """Return a plain ``str`` for ``str``/``StrEnum`` values, or ``None`` for non-strings."""
    # Use str.__str__ so legacy (str, Enum) subclasses yield their value instead of "Cls.MEMBER".
    return str.__str__(value) if isinstance(value, str) else None


def _parse_operating_mode(option: object) -> OperatingMode | None:
    """Parse ``option`` into an ``OperatingMode``, returning ``None`` on invalid input."""
    raw = _canonical_str(option)
    if raw is None:
        return None
    try:
        return OperatingMode(raw)
    except ValueError:
        return None


def _invalid_option_error(
    coordinator: KrautControlCoordinator,
    *,
    translation_key: str,
    option: object,
) -> ServiceValidationError:
    """Build a translated ``ServiceValidationError`` for an unsupported select option."""
    return ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key=translation_key,
        translation_placeholders={
            "growbox": coordinator.growbox_display_name(),
            "option": str(option),
        },
    )


def _invalid_growth_phase_error(
    entity: KrautControlGrowthPhaseSelect,
    *,
    option: object,
    valid_options: list[str],
) -> ServiceValidationError:
    """Build a core-select validation error matching ``SelectEntity._valid_option_or_raise``."""
    return ServiceValidationError(
        translation_domain=SELECT_DOMAIN,
        translation_key="not_valid_option",
        translation_placeholders={
            "entity_id": entity.entity_id or entity.coordinator.growbox_display_name(),
            "option": str(option),
            "options": ", ".join(valid_options),
        },
    )


@dataclass(frozen=True, kw_only=True)
class KrautControlSelectDescription(SelectEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` enum selector backed by ``settings_catalog``."""

    option_key: str
    default_value: str
    error_translation_key: str
    options_fn: Callable[[KrautControlCoordinator], list[str]] | None = None
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported


def _light_intensity_options(coordinator: KrautControlCoordinator) -> list[str]:
    """Return available light intensity modes (unlocks PPFD mode when sensor exists)."""
    if opt_str(coordinator.entry.options.get(CONF_PPFD_SENSOR)) is None:
        return list(_LIGHT_INTENSITY_OPTIONS_WITHOUT_PPFD)
    return list(_LIGHT_INTENSITY_OPTIONS)


def _catalog_select(
    key: str,
    *,
    error_translation_key: str,
    options_fn: Callable[[KrautControlCoordinator], list[str]] | None = None,
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported,
) -> KrautControlSelectDescription:
    """Build a select description deriving option key, options, and default from the catalog."""
    spec = get_setting_spec(key)
    return KrautControlSelectDescription(
        key=key,
        translation_key=key,
        option_key=spec.option_key,
        default_value=str(spec.default),
        options=list(spec.options),
        entity_category=EntityCategory.CONFIG,
        error_translation_key=error_translation_key,
        options_fn=options_fn,
        capability_fn=capability_fn,
    )


SELECT_DESCRIPTIONS: Final[tuple[KrautControlSelectDescription, ...]] = (
    _catalog_select(
        "manual_target_mode",
        error_translation_key="invalid_manual_target_mode",
    ),
    _catalog_select(
        "light_intensity_mode",
        error_translation_key="invalid_light_intensity_mode",
        options_fn=_light_intensity_options,
        # Keep direct reference to has_dimmable_grow_light; entity_cleanup matches it by identity.
        capability_fn=has_dimmable_grow_light,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up KrautControl select entities."""
    del hass
    coordinator = entry.runtime_data.coordinator
    entities: list[SelectEntity] = [
        KrautControlOperatingModeSelect(coordinator),
        KrautControlGrowthPhaseSelect(coordinator),
        *(
            KrautControlConfigSelect(coordinator, desc)
            for desc in SELECT_DESCRIPTIONS
            if desc.capability_fn(coordinator)
        ),
    ]
    async_add_entities(entities)


class KrautControlOperatingModeSelect(KrautControlEntity, SelectEntity):
    """Primary selector switching between Autopilot, Manual, Advisor (Shadow), and Standby."""

    _attr_translation_key = "operating_mode"

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "operating_mode")
        self._attr_options = [m.value for m in OperatingMode]

    @property
    def current_option(self) -> str:
        """Return the active operating mode."""
        return self.coordinator.stored_state.operating_mode.value

    async def async_select_option(self, option: str) -> None:
        """Change the growbox operating mode."""
        mode = _parse_operating_mode(option)
        if mode is None:
            raise _invalid_option_error(
                self.coordinator,
                translation_key="invalid_operating_mode",
                option=option,
            )
        await self.coordinator.async_set_operating_mode(mode)


class KrautControlGrowthPhaseSelect(KrautControlEntity, SelectEntity):
    """Primary selector switching built-in lifecycle phases or custom recipes."""

    _attr_translation_key = "growth_phase"

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "growth_phase")

    @property
    def options(self) -> list[str]:
        """Return built-in phases plus any configured custom phase recipes."""
        raw_options = list(self.coordinator.available_phase_options())
        if (
            normalize_run_type(self.coordinator.stored_state.current_run_metadata.run_type)
            is not RunType.MOTHER
        ):
            return raw_options
        allowed_values = {phase.value for phase in MOTHER_ALLOWED_PHASES}
        recipes = getattr(self.coordinator, "custom_recipe_subentries", None)
        filtered: list[str] = []
        for opt in raw_options:
            if opt in allowed_values:
                filtered.append(opt)
            elif opt.startswith(CUSTOM_PHASE_PREFIX) and isinstance(recipes, Mapping):
                sub_id = opt.removeprefix(CUSTOM_PHASE_PREFIX)
                sub = recipes.get(sub_id)
                if (
                    sub is not None
                    and safe_enum(
                        GrowthPhase,
                        sub.data.get(CONF_BASE_PHASE),
                        GrowthPhase.EARLY_FLOWER,
                    )
                    in MOTHER_ALLOWED_PHASES
                ):
                    filtered.append(opt)
        # Always preserve the live current_option so HA never crashes if state is non-vegetative.
        current = self.current_option
        if current and current not in filtered:
            filtered.append(current)
        return filtered

    @property
    def current_option(self) -> str:
        """Return the currently active phase or custom recipe option."""
        return self.coordinator.active_phase_option()

    async def async_select_option(self, option: str) -> None:
        """Activate the selected lifecycle phase or custom recipe."""
        valid_options = self.options
        value = _canonical_str(option)
        if value is None or value not in valid_options:
            raise _invalid_growth_phase_error(
                self,
                option=option,
                valid_options=valid_options,
            )
        try:
            await self.coordinator.async_select_phase_option(value)
        except ValueError as err:
            # Handle TOCTOU removal of a custom recipe between options check and tick_lock.
            raise _invalid_growth_phase_error(
                self,
                option=option,
                valid_options=self.options,
            ) from err


class KrautControlConfigSelect(KrautControlOptionEntity, SelectEntity):
    """Catalog-driven CONFIG enum selector persisted to ``entry.options``."""

    entity_description: KrautControlSelectDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSelectDescription,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            option_key=description.option_key,
            default_value=description.default_value,
        )
        self.entity_description = description

    @property
    def options(self) -> list[str]:
        """Return available options (honoring optional dynamic capability filters)."""
        if self.entity_description.options_fn is not None:
            return list(self.entity_description.options_fn(self.coordinator))
        return list(self.entity_description.options or ())

    @property
    def current_option(self) -> str | None:
        """Return the active option, falling back to default when stored data is invalid/stale."""
        options = self.options
        raw = _canonical_str(self._read_raw_value())
        if raw is not None and raw in options:
            return raw
        default = self.entity_description.default_value
        return default if default in options else None

    async def async_select_option(self, option: str) -> None:
        """Persist the selected option without reloading the entry."""
        await self._async_require_admin()
        value = _canonical_str(option)
        if value is None or value not in self.options:
            raise _invalid_option_error(
                self.coordinator,
                translation_key=self.entity_description.error_translation_key,
                option=option,
            )
        await self._async_write_value(value)
