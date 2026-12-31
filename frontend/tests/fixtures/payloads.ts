/**
 * Browser-safe payload factories and mock Home Assistant builder shared across
 * happy-dom unit tests and real-Chromium Vitest Browser Mode suites.
 *
 * IMPORTANT: Keep this module 100% free of `node:*` imports and DOM side effects
 * so Vite can bundle it directly into Chromium Browser Mode tests.
 */

import type {
  ActivityEventItemPayload,
  ActivityHistoryPayload,
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  ActuatorOverviewSensor,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  ClimateTargetsPayload,
  CuringContainerPayload,
  CuringDryingPayload,
  CuringOverviewPayload,
  GrowboxOverviewPayload,
  HassConnection,
  HomeAssistant,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
  JournalMediaItem,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  LightCyclePayload,
  NavSummaryPayload,
  PhaseTipPayload,
  RunCarbonFilterPayload,
  RunEnergyPayload,
  RunOverviewPayload,
  SettingsCatalogPayload,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsRowItem,
  StatusActuatorChip,
  StatusTelemetryPayload,
} from "../../src/types.ts";

// ---------------------------------------------------------------------------
// Mock HomeAssistant factory (browser-safe)
// ---------------------------------------------------------------------------

export interface RecordedServiceCall {
  domain: string;
  service: string;
  serviceData?: Record<string, unknown>;
  target?: Record<string, unknown>;
}

export interface MockHassOptions<TPayload = unknown> {
  /** Static payload or per-message callback returned by `callWS` (and initial WS push). */
  payload?: TPayload | ((msg: Record<string, unknown>) => TPayload | Promise<TPayload>);
  /** Explicit `callWS` handler (overrides `payload` for `callWS` while still recording `wsCalls`). */
  callWS?: (msg: Record<string, unknown>) => unknown;
  /** Optional `callService` handler (`null` omits `hass.callService`); invocations are recorded in `serviceCalls`. */
  callService?: HomeAssistant["callService"] | null;
  /** Optional `fetchWithAuth` handler. */
  fetchWithAuth?: HomeAssistant["fetchWithAuth"];
  /** Optional `formatEntityState` handler. */
  formatEntityState?: HomeAssistant["formatEntityState"];
  /** Language string; pass `undefined` explicitly to omit both `language` and `locale`. */
  language?: string;
  locale?: HomeAssistant["locale"];
  user?: HomeAssistant["user"];
  states?: HomeAssistant["states"];
  entities?: HomeAssistant["entities"];
  /** Explicit `connection` object (alternative to `subscribe`). */
  connection?: HassConnection;
  /**
   * Enable `hass.connection.subscribeMessage`.
   * - `true`: immediately pushes `payload` (if provided) and exposes `pushEvent`.
   * - `"microtask"`: pushes `payload` in `queueMicrotask`.
   * - `"manual"`: subscribes without pushing an initial event until `pushEvent` is called.
   * - `HassConnection`: uses the supplied custom connection object verbatim.
   */
  subscribe?: boolean | "microtask" | "manual" | HassConnection;
}

export interface MockHassResult<TPayload = unknown> {
  hass: HomeAssistant;
  wsCalls: Array<Record<string, unknown>>;
  serviceCalls: RecordedServiceCall[];
  subMessages: Array<Record<string, unknown>>;
  unsubscribed: () => boolean;
  pushEvent: (event: TPayload) => void;
}

export function createMockHass<TPayload = unknown>(
  options: MockHassOptions<TPayload> = {},
): MockHassResult<TPayload> {
  const wsCalls: Array<Record<string, unknown>> = [];
  const serviceCalls: RecordedServiceCall[] = [];
  const subMessages: Array<Record<string, unknown>> = [];
  // Track listeners individually so a stale unsubscribe or rejected initial payload
  // cannot tear down a newer subscription or trigger callbacks after disposal.
  const activeSubs = new Set<(event: TPayload) => void>();
  let didUnsubscribe = false;

  const resolvePayload = async (msg: Record<string, unknown>): Promise<TPayload> => {
    if (typeof options.payload === "function") {
      return await (
        options.payload as (m: Record<string, unknown>) => TPayload | Promise<TPayload>
      )(msg);
    }
    return options.payload as TPayload;
  };

  let connection: HassConnection | undefined = options.connection;
  if (options.subscribe && typeof options.subscribe === "object") {
    connection = options.subscribe;
  } else if (options.subscribe) {
    const mode = options.subscribe;
    connection = {
      subscribeMessage: async <T = unknown>(
        cb: (event: T) => void,
        msg: Record<string, unknown>,
      ): Promise<() => void> => {
        subMessages.push(msg);
        didUnsubscribe = false;
        let disposed = false;
        const listener = (event: TPayload): void => {
          cb(event as unknown as T);
        };
        activeSubs.add(listener);
        if (mode !== "manual" && options.payload !== undefined) {
          let initial: TPayload;
          try {
            initial = await resolvePayload(msg);
          } catch (err) {
            disposed = true;
            activeSubs.delete(listener);
            throw err;
          }
          if (mode === "microtask") {
            queueMicrotask(() => {
              if (!disposed) {
                listener(initial);
              }
            });
          } else if (!disposed) {
            listener(initial);
          }
        }
        return () => {
          if (disposed) return;
          disposed = true;
          activeSubs.delete(listener);
          didUnsubscribe = true;
        };
      },
    };
  }

  const hasLanguageKey = "language" in options;
  const hasLocaleKey = "locale" in options;
  const language = hasLanguageKey ? options.language : hasLocaleKey ? undefined : "en";
  const locale = hasLocaleKey ? options.locale : language ? { language } : undefined;

  const hass: HomeAssistant = {
    ...(language !== undefined ? { language } : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...(options.user !== undefined ? { user: options.user } : {}),
    states: options.states ?? {},
    ...(options.entities !== undefined ? { entities: options.entities } : {}),
    ...(connection !== undefined ? { connection } : {}),
    ...(options.fetchWithAuth !== undefined ? { fetchWithAuth: options.fetchWithAuth } : {}),
    ...(options.formatEntityState !== undefined
      ? { formatEntityState: options.formatEntityState }
      : {}),
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls.push(msg);
      if (options.callWS) {
        return (await options.callWS(msg)) as T;
      }
      return (await resolvePayload(msg)) as unknown as T;
    },
    ...(options.callService === null
      ? {}
      : {
          // Forward full argument tuple so optional HA flags (notifyOnError, returnResponse)
          // reach custom callService spies intact.
          callService: async (
            ...args: Parameters<NonNullable<HomeAssistant["callService"]>>
          ): Promise<unknown> => {
            const [domain, service, serviceData, target] = args;
            serviceCalls.push({ domain, service, serviceData, target });
            if (options.callService) {
              return await options.callService(...args);
            }
            return undefined;
          },
        }),
  };

  return {
    hass,
    wsCalls,
    serviceCalls,
    subMessages,
    unsubscribed: () => didUnsubscribe && activeSubs.size === 0,
    pushEvent: (event: TPayload) => {
      for (const listener of [...activeSubs]) {
        listener(event);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Journal payload factories
// ---------------------------------------------------------------------------

export function makeJournalMediaItem(overrides: Partial<JournalMediaItem> = {}): JournalMediaItem {
  return {
    file_path: "snapshots/main_tent/run_002/day014.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
    captured_at: "2026-06-14T12:00:00+00:00",
    source: "camera",
    exclude_from_timelapse: false,
    ...overrides,
  };
}

export function makeJournalTimelineItem(
  overrides: Partial<JournalTimelineItem> = {},
): JournalTimelineItem {
  return {
    id: "journal-item",
    entry_id: "item-1",
    timestamp_utc: "2026-06-14T12:00:00+00:00",
    run_day: 14,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 8,
    tags: ["note"],
    tag_labels: ["Note"],
    primary_tag: "note",
    primary_icon: "mdi:note-text-outline",
    title: null,
    content: "",
    starred: false,
    canopy_temp_c: null,
    canopy_rh_pct: null,
    leaf_vpd_kpa: null,
    media: [],
    ...overrides,
  };
}

export function makeJournalRunSummary(
  overrides: Partial<JournalRunSummary> = {},
): JournalRunSummary {
  return {
    run_id: "run-002",
    selector: "current",
    run_name: "Summer Haze",
    status: "active",
    active_phase: "early_veg",
    active_phase_label: "Early Veg",
    genetics_type: "photoperiod",
    started_at: "2026-06-01T08:00:00+00:00",
    finished_at: null,
    total_days: 14,
    flower_days: 0,
    total_energy_kwh: 18.4,
    currency: "EUR",
    average_stability_score: 96.2,
    journal_count: 1,
    snapshot_count: 2,
    has_timelapse: false,
    timelapse_url: null,
    export_zip_url: "/api/kraut_control/export_zip/entry-1/run-002",
    notes: null,
    ...overrides,
  };
}

export function makeJournalSnapshotItem(
  overrides: Partial<JournalSnapshotItem> = {},
): JournalSnapshotItem {
  return {
    entry_id: "snap-0",
    captured_at: "2026-06-10T12:00:00+00:00",
    file_path: "snapshots/main_tent/run_002/day010.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
    run_day: 10,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 4,
    slot_key: "2026-06-10:solar_noon",
    source: "camera",
    canopy_temp_c: 24.5,
    canopy_rh_pct: 62,
    leaf_vpd_kpa: 1.05,
    starred: false,
    exclude_from_timelapse: false,
    ...overrides,
  };
}

export function makeJournalPayload(overrides: Partial<JournalPayload> = {}): JournalPayload {
  const activeRun = makeJournalRunSummary();
  const completedRun = makeJournalRunSummary({
    run_id: "run-001",
    selector: "run-001",
    run_name: "Winter Kush",
    status: "completed",
    active_phase: null,
    active_phase_label: null,
    started_at: "2026-01-10T08:00:00+00:00",
    finished_at: "2026-04-05T18:00:00+00:00",
    total_days: 86,
    flower_days: 60,
    total_energy_kwh: 142.5,
    average_stability_score: 94.8,
    journal_count: 2,
    snapshot_count: 2,
    has_timelapse: true,
    timelapse_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_001/timelapse.gif",
    export_zip_url: "/api/kraut_control/export_zip/entry-1/run-001",
    notes: "Dense harvest, smooth 11-day dry.",
  });

  return {
    found: true,
    language: "en",
    entry_id: "entry-1",
    growbox: "Main Tent",
    status_entity_id: "sensor.main_tent_controller_status",
    phase_entity_id: "select.main_tent_growth_phase",
    has_camera: true,
    is_lights_on: true,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
    runs: [activeRun, completedRun],
    selected_run: { ...activeRun },
    export_zip_all_url: "/api/kraut_control/export_zip/entry-1/all",
    snapshots: [
      makeJournalSnapshotItem(),
      makeJournalSnapshotItem({
        entry_id: "abc",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day014.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
        run_day: 14,
        phase_day: 8,
        slot_key: "journal",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
      }),
    ],
    timeline: [
      makeJournalTimelineItem({
        id: "journal-abc",
        entry_id: "abc",
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        content: "Topped above 4th node",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        media: [makeJournalMediaItem({ slot_key: "journal" })],
      }),
      makeJournalTimelineItem({
        id: "journal-snap-0",
        entry_id: "snap-0",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase_day: 4,
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        media: [
          makeJournalMediaItem({
            file_path: "snapshots/main_tent/run_002/day010.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
            captured_at: "2026-06-10T12:00:00+00:00",
            slot_key: "2026-06-10:solar_noon",
          }),
        ],
      }),
      makeJournalTimelineItem({
        id: "journal-phase-0",
        entry_id: "phase-0",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        run_day: 1,
        phase_day: 1,
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
      }),
    ],
    preset_tags: [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "watering_feeding", label: "Watering / Feeding", icon: "mdi:watering-can-outline" },
      { id: "snapshot", label: "Snapshot", icon: "mdi:camera-outline" },
      { id: "phase_change", label: "Phase Change", icon: "mdi:flag-outline" },
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Camera payload factories
// ---------------------------------------------------------------------------

export function makeCameraSnapshotItem(
  overrides: Partial<CameraCardSnapshotItem> = {},
): CameraCardSnapshotItem {
  return {
    entry_id: "snap-d34",
    captured_at: "2026-05-20T12:00:00+00:00",
    file_path: "snapshots/tent/run1/d34.jpg",
    image_url: "/api/kraut_control/snapshots/e1/snapshots/tent/run1/d34.jpg",
    run_day: 34,
    phase: "early_flower",
    phase_label: "Early Flower",
    phase_day: 12,
    canopy_temp_c: 24.5,
    canopy_rh_pct: 54.0,
    leaf_vpd_kpa: 1.18,
    camera_id: "camera.tent_top",
    camera_label: "Top View",
    note: null,
    starred: false,
    exclude_from_timelapse: false,
    ...overrides,
  };
}

export function makeCameraItem(
  overrides: Partial<CameraCardCameraItem> = {},
): CameraCardCameraItem {
  return {
    entity_id: "camera.tent_top",
    label: "Top View",
    is_available: true,
    snapshot_count: 14,
    last_captured_at: "2026-05-20T12:00:00+00:00",
    has_timelapse: true,
    timelapse_url: "/api/kraut_control/snapshots/e1/snapshots/tent/run1/timelapse.gif",
    timelapse_generate_url: "/api/kraut_control/snapshots/e1/snapshots/tent/run1/timelapse.gif",
    recent_snapshots: [
      makeCameraSnapshotItem({
        run_day: 34,
        file_path: "snaps/d34.jpg",
        image_url: "/api/snaps/d34.jpg",
        starred: true,
        note: "Frosty tips",
      }),
      makeCameraSnapshotItem({
        entry_id: "snap-d33",
        captured_at: "2026-05-19T12:00:00+00:00",
        run_day: 33,
        phase_day: 11,
        file_path: "snaps/d33.jpg",
        image_url: "/api/snaps/d33.jpg",
      }),
    ],
    compare_snapshot: makeCameraSnapshotItem({
      entry_id: "snap-d27",
      captured_at: "2026-05-13T12:00:00+00:00",
      run_day: 27,
      phase_day: 5,
      file_path: "snaps/d27.jpg",
      image_url: "/api/snaps/d27.jpg",
    }),
    compare_days_apart: 7,
    ...overrides,
  };
}

export function makeCameraPayload(
  overrides: Partial<CameraOverviewPayload> = {},
): CameraOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Flower Tent",
    status_entity_id: "sensor.flower_tent_status",
    phase_entity_id: "select.flower_tent_growth_phase",
    run_id: "run_1",
    run_day: 34,
    phase: "early_flower",
    phase_label: "Early Flower",
    camera_view: "auto",
    is_lights_on: true,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: true,
    capture_block_reason: null,
    timelapse_enabled: true,
    max_snapshots_per_camera: 500,
    cameras: [makeCameraItem()],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Actuators payload factories
// ---------------------------------------------------------------------------

export function makeActuatorDevice(
  overrides: Partial<ActuatorOverviewDevice> = {},
): ActuatorOverviewDevice {
  return {
    actuator_id: "fan.exhaust",
    name: "Inline Exhaust Fan 150mm",
    scope: "tent",
    scope_label: "Growbox",
    role: "exhaust_fan",
    role_label: "Exhaust",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "60%",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_label: "60%",
    priority: "P2",
    reason_key: "high_vpd",
    reason_label: "passive exhaust cooling",
    control_state: "active",
    control_state_label: "Autopilot",
    excluded: false,
    excluded_until: null,
    manual_hold_until: null,
    power_w: 24.5,
    ...overrides,
  };
}

export function makeActuatorSensor(
  overrides: Partial<ActuatorOverviewSensor> = {},
): ActuatorOverviewSensor {
  return {
    entity_id: "sensor.tent_temp",
    name: "Tent Temperature",
    metric: "temp",
    placement: "canopy",
    placement_label: "Canopy",
    is_control: true,
    value_label: "24.2 °C",
    is_unavailable: false,
    ...overrides,
  };
}

export function makeActuatorsPayload(
  overrides: Partial<ActuatorOverviewPayload> = {},
): ActuatorOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Main Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.main_tent_controller_status",
    excluded_count: 0,
    manual_hold_count: 0,
    devices: [makeActuatorDevice()],
    sensors: [makeActuatorSensor()],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Climate Chart, Light Cycle, Nav & Phase Tip payload factories
// ---------------------------------------------------------------------------

export function makeClimateTargetsPayload(
  overrides: Partial<ClimateTargetsPayload> = {},
): ClimateTargetsPayload {
  return {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Browser Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.browser_tent_leaf_vpd",
      temp: "sensor.browser_tent_temp",
      rh: "sensor.browser_tent_rh",
      status: "sensor.browser_tent_status",
      phase: "select.browser_tent_phase",
    },
    live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 54.0 },
    targets: {
      vpd_kpa: [1.0, 1.3],
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 22.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 65.0,
    },
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 360,
      hours_on: 12,
    },
    dark_intervals: [],
    server_now_utc: "2026-06-15T12:00:00+00:00",
    ...overrides,
  };
}

export function makeLightCyclePayload(
  overrides: Partial<LightCyclePayload> = {},
): LightCyclePayload {
  return {
    found: true,
    entry_id: "e1",
    growbox: "Tent 1",
    language: "en",
    phase: "early_veg",
    phase_label: "Early Veg",
    genetics_type: "photoperiod",
    has_grow_light: true,
    grow_light_entity_id: "light.lamp",
    is_dimmable: true,
    status_entity_id: "sensor.tent_1_controller_status",
    phase_entity_id: "select.tent_1_growth_phase",
    next_transition_entity_id: "sensor.tent_1_next_light_transition",
    quiet_hours_entity_id: "switch.tent_1_quiet_hours_enabled",
    mode: "normal",
    is_lights_on: true,
    actual_light_is_on: true,
    actual_light_unavailable: false,
    current_light_pct: 60,
    current_light_power_w: 120,
    light_power_sensor_entity_id: null,
    lights_on_time: "06:00",
    lights_off_time: "00:00",
    lights_on_minutes: 360,
    hours_on: 18,
    hours_off: 6,
    next_transition_utc: "2026-06-15T22:00:00+00:00",
    next_transition_local: "00:00",
    next_transition_action: "off",
    minutes_until_transition: 300,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    in_pre_dark_purge: false,
    quiet_hours_enabled: false,
    quiet_hours_active_now: false,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
    dark_period_light_leak_guard: false,
    inspection_light_active: false,
    thermal_dimming_active: false,
    thermal_shutoff_active: false,
    server_now_utc: "2026-06-15T12:00:00+00:00",
    server_local_minutes: 720,
    ...overrides,
  };
}

export function makeNavSummaryPayload(
  overrides: Partial<NavSummaryPayload> = {},
): NavSummaryPayload {
  return {
    found: true,
    language: "en",
    run_day: 12,
    snapshot_count: 8,
    journal_count: 3,
    has_camera: true,
    devices_total: 4,
    devices_active: 3,
    devices_paused: 1,
    devices_fault: 0,
    ...overrides,
  };
}

export function makePhaseTipPayload(overrides: Partial<PhaseTipPayload> = {}): PhaseTipPayload {
  return {
    found: true,
    language: "en",
    growbox: "Flower Tent",
    phase: "early_veg",
    phase_entity_id: "select.flower_tent_growth_phase",
    status_entity_id: "sensor.flower_tent_controller_status",
    heading: "Field Guide · Phase Tip",
    phase_title: "Early Veg",
    targets_label: "Targets",
    targets: [
      { key: "temp", label: "Temperature", value: "24.5–25.5 °C", detail: "Night 20–21 °C" },
      { key: "rh", label: "Target RH", value: "60–65% RH", detail: "Max 68% RH" },
      { key: "vpd", label: "Leaf VPD", value: "0.80–1.00 kPa" },
      { key: "dli", label: "DLI", value: "20–30 mol/m²/d", detail: "309–463 µmol/m²/s" },
    ],
    deviates_label: "Customized vs. recommendation",
    rec_short: "rec.",
    deviations: [],
    tips: ["Keep **leaf VPD** steady at `0.80–1.00 kPa`."],
    substrate_tips: [],
    field_guide_path: "field-guide",
    chapter_label: "Read full chapter: 02 — Light & Photosynthesis",
    chapter_url: "https://example.invalid/ch02.md",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Overview payload factory
// ---------------------------------------------------------------------------

export function makeOverviewPayload(
  overrides: Partial<GrowboxOverviewPayload> = {},
): GrowboxOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_ov1",
    growbox: "Flower Tent 1",
    navigation_path: "/kraut-control/flower_tent_1",
    phase: "late_flower",
    phase_label: "Late Flower / Ripening",
    phase_day: 14,
    operating_mode: "autopilot",
    operating_mode_label: "Autopilot",
    status: {
      state: "dehumidifying",
      label: "Dehumidifying",
      reason: "mold & dew-point ceiling guard",
      priority: "P1",
      advisor_recommendation: null,
      excluded_actuators_count: 0,
      excluded_actuator_names: [],
      timers: [],
    },
    alerts: [
      {
        kind: "condensation_risk",
        severity: "error",
        title: "Condensation / mold risk",
        detail: "54.0% RH > max 52%",
        entity_id: "binary_sensor.flower_tent_1_condensation_risk",
      },
      {
        kind: "curing_burp_needed",
        severity: "warning",
        title: "Burp needed · Jar 1",
        detail: "66.5% RH ≥ 64%",
        entity_id: "binary_sensor.jar_1_burp",
      },
    ],
    metrics: {
      temp: {
        value: 25.4,
        unit: "°C",
        target_band: [22.0, 26.0],
        status: "in_range",
        entity_id: "sensor.flower_tent_1_temp",
      },
      rh: {
        value: 54.0,
        unit: "%",
        target_band: [40.0, 50.0],
        hard_max: 52.0,
        status: "above_ceiling",
        entity_id: "sensor.flower_tent_1_rh",
      },
      vpd: {
        value: 1.25,
        unit: "kPa",
        target_band: [1.1, 1.5],
        status: "in_range",
        entity_id: "sensor.flower_tent_1_vpd",
      },
    },
    light: {
      is_on: true,
      unavailable: false,
      is_dimmable: true,
      level_pct: 80.0,
      entity_id: "light.grow_light",
    },
    drying: null,
    stability_current_pct: 88.6,
    stability_level: "good",
    camera_entity_id: "camera.hops_tent",
    entities: {
      status: "sensor.flower_tent_1_status",
      temp: "sensor.flower_tent_1_temp",
      rh: "sensor.flower_tent_1_rh",
      vpd: "sensor.flower_tent_1_vpd",
      operating_mode: "select.flower_tent_1_mode",
      growth_phase: "select.flower_tent_1_phase",
      stability_score: "sensor.flower_tent_1_stability",
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Irrigation payload factories
// ---------------------------------------------------------------------------

export function makeIrrigationZone(
  overrides: Partial<IrrigationZonePayload> = {},
): IrrigationZonePayload {
  return {
    zone_id: "zone_1",
    name: "Coco Drip Zone",
    substrate: "coco_rockwool",
    substrate_label: "Coco / Rockwool",
    mode: "moisture_autopilot",
    mode_label: "Pulse & Soak",
    status: "idle",
    status_label: "Idle",
    severity: "ok",
    is_locked: false,
    lockout_reason: null,
    is_pulsing: false,
    is_soaking: false,
    pulse_ends_at_iso: null,
    soak_until_iso: null,
    last_watered_iso: "2026-12-18T18:00:00Z",
    pulses_in_cycle: 0,
    advisor_recommendation: null,
    has_vwc_sensor: true,
    vwc_pct: 46.5,
    vwc_unavailable: false,
    target_vwc_band: [35, 62],
    daily_runtime_s: 36,
    daily_max_s: 180,
    daily_budget_pct: 20,
    pulse_seconds: 15,
    effective_pulse_seconds: 15,
    next_interval_at_iso: null,
    nutrient_drift: false,
    reservoir_empty: false,
    leak_detected: false,
    leak_sensor_unavailable: false,
    ec: {
      value: 1.85,
      min: 0.4,
      max: 3.2,
      unit: "mS/cm",
      status: "ok",
      entity_id: "sensor.coco_ec",
    },
    ph: {
      value: 5.95,
      min: 5.4,
      max: 6.8,
      unit: "",
      status: "ok",
      entity_id: "sensor.coco_ph",
    },
    water_temp: {
      value: 25.4,
      min: 16.0,
      max: 24.0,
      unit: "°C",
      status: "high",
      entity_id: "sensor.coco_water_temp",
    },
    entities: {
      status: "sensor.coco_drip_status",
      soil_moisture: "sensor.coco_drip_vwc",
      daily_runtime: "sensor.coco_drip_daily",
      lockout: "binary_sensor.coco_drip_lockout",
      nutrient_drift: "binary_sensor.coco_drip_drift",
      water_now: "button.coco_drip_water_now",
      reset_lockout: "button.coco_drip_reset_lockout",
      actuator: "switch.irrigation_pump",
    },
    can_water_now: true,
    can_reset_lockout: false,
    ...overrides,
  };
}

export function makeIrrigationPayload(
  overrides: Partial<IrrigationOverviewPayload> = {},
): IrrigationOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Flower Tent 1",
    phase: "late_flower",
    phase_label: "Late Flower / Ripening",
    operating_mode: "autopilot",
    server_now_utc: "2026-12-18T20:15:00Z",
    zones: [makeIrrigationZone()],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Curing payload factories
// ---------------------------------------------------------------------------

export function makeCuringContainer(
  overrides: Partial<CuringContainerPayload> = {},
): CuringContainerPayload {
  return {
    container_id: "jar1",
    name: "Jar 1 — Top Colas",
    humidity_pct: 65.2,
    temperature_c: 19.4,
    has_temp_sensor: true,
    target_rh_band: [58, 62],
    burp_alert_rh_pct: 64.0,
    burp_needed: true,
    rh_status: "burp_needed",
    last_burped_at: null,
    entities: {
      humidity: "sensor.jar_1_jar_humidity",
      burp_needed: "binary_sensor.jar_1_burp_jar_needed",
      temperature: "sensor.demo_jar_1_temperature",
    },
    ...overrides,
  };
}

export function makeCuringDrying(
  overrides: Partial<CuringDryingPayload> = {},
): CuringDryingPayload {
  return {
    drying_day: 4,
    typical_days_band: [10, 14],
    equilibrium_hours: 14.5,
    equilibrium_target_hours: 24.0,
    equilibrium_pct: 60.4,
    equilibrium_ready: false,
    equilibrium_state: "holding",
    equilibrium_rh_band: [58, 62],
    canopy_rh_pct: 59.5,
    temp_check: {
      value: 19.2,
      band: [18, 20],
      unit: "°C",
      status: "ok",
      entity_id: "sensor.drying_tent_canopy_temperature",
    },
    rh_check: {
      value: 59.5,
      band: [55, 60],
      unit: "%",
      status: "ok",
      entity_id: "sensor.drying_tent_canopy_humidity",
    },
    equilibrium_entity_id: "binary_sensor.drying_tent_drying_equilibrium_reached",
    ...overrides,
  };
}

export function makeCuringPayload(
  overrides: Partial<CuringOverviewPayload> = {},
): CuringOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_dry_1",
    growbox: "Drying Tent 60/60",
    phase: "drying",
    phase_label: "Drying (60/60)",
    phase_day: 4,
    operating_mode: "autopilot",
    status_entity_id: "sensor.drying_tent_status",
    journal_path: "/kraut-control/drying-tent-60-60-journal",
    server_now_utc: "2026-12-18T20:00:00+00:00",
    drying: makeCuringDrying(),
    containers: [
      makeCuringContainer(),
      makeCuringContainer({
        container_id: "jar2",
        name: "Jar 2 — Mid Buds",
        humidity_pct: 60.4,
        temperature_c: null,
        has_temp_sensor: true,
        burp_needed: false,
        rh_status: "in_band",
        entities: {
          humidity: "sensor.jar_2_jar_humidity",
          burp_needed: null,
          temperature: "sensor.demo_jar_2_temperature",
        },
      }),
      makeCuringContainer({
        container_id: "jar3",
        name: "Grove Bag A",
        humidity_pct: 53.8,
        temperature_c: null,
        has_temp_sensor: false,
        burp_needed: false,
        rh_status: "too_dry",
        entities: {
          humidity: "sensor.jar_3_jar_humidity",
          burp_needed: "binary_sensor.jar_3_burp_jar_needed",
          temperature: null,
        },
      }),
    ],
    burp_needed_count: 1,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Run payload factories
// ---------------------------------------------------------------------------

export function makeRunEnergy(overrides: Partial<RunEnergyPayload> = {}): RunEnergyPayload {
  return {
    live_power_w: 342,
    live_power_entity_id: "sensor.tent_1_power",
    run_energy_kwh: 184.6,
    lifetime_energy_kwh: 612.4,
    run_cost: 59.07,
    projected_cost: 68.92,
    projected_total_kwh: 215.4,
    avg_daily_cost: 0.79,
    assumed_remaining_days: 12,
    warmup_complete: true,
    warmup_remaining_hours: 0,
    currency: "EUR",
    tariff_per_kwh: 0.3245,
    run_energy_entity_id: "sensor.flower_tent_1_grow_run_energy",
    lifetime_energy_entity_id: "sensor.flower_tent_1_lifetime_energy",
    run_cost_entity_id: "sensor.flower_tent_1_grow_run_electricity_cost",
    projected_cost_entity_id: "sensor.flower_tent_1_projected_run_electricity_cost",
    ...overrides,
  };
}

export function makeRunCarbonFilter(
  overrides: Partial<RunCarbonFilterPayload> = {},
): RunCarbonFilterPayload {
  return {
    wear_hours: 1240,
    max_hours: 8000,
    wear_pct: 15.5,
    status: "ok",
    current_multiplier: 1.0,
    canopy_rh_pct: 54.0,
    entity_id: "sensor.flower_tent_1_carbon_filter_weighted_wear",
    ...overrides,
  };
}

export function makeRunPayload(overrides: Partial<RunOverviewPayload> = {}): RunOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_1",
    growbox: "Flower Tent 1",
    run_id: "run-4",
    run_name: "Winter Run #4",
    phase: "late_flower",
    phase_label: "Late Flower",
    phase_day: 14,
    run_day: 85,
    genetics_type: "photoperiod",
    stability_current_pct: 87.5,
    stability_run_avg_pct: 88.9,
    stability_level: "good",
    limiting_factor: "optimal",
    energy: makeRunEnergy(),
    carbon_filter: makeRunCarbonFilter(),
    entities: {
      status: "sensor.flower_tent_1_controller_status",
      growth_phase: "select.flower_tent_1_growth_phase",
      phase_day: "sensor.flower_tent_1_phase_day",
      run_day: "sensor.flower_tent_1_grow_run_day",
      stability_score: "sensor.flower_tent_1_climate_stability_score",
    },
    server_now_utc: "2026-12-18T20:00:00+00:00",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Settings Catalog payload factories
// ---------------------------------------------------------------------------

const DEFAULT_INTEGRATION_URL = "/config/integrations/integration/kraut_control";

export function makeSettingsRow(overrides: Partial<SettingsRowItem> = {}): SettingsRowItem {
  return {
    id: "entry_alpha:setting",
    key: "setting",
    group: "exhaust",
    label: "Setting",
    description: "Setting description.",
    source: "options",
    source_label: "Options",
    menu_path: "Integration → Configure",
    deep_link: DEFAULT_INTEGRATION_URL,
    value_display: "On",
    is_modified: false,
    is_expert: false,
    requires_reload: false,
    keywords: "setting",
    ...overrides,
  };
}

export function makeSettingsGroup(
  overrides: Partial<SettingsGroupPayload> = {},
): SettingsGroupPayload {
  return {
    key: "exhaust",
    title: "Exhaust & Carbon Filter",
    icon: "mdi:fan",
    configured: true,
    modified_count: 0,
    deep_link: DEFAULT_INTEGRATION_URL,
    rows: [],
    ...overrides,
  };
}

export function makeSettingsGrowbox(
  overrides: Partial<SettingsGrowboxPayload> = {},
): SettingsGrowboxPayload {
  return {
    entry_id: "entry_alpha",
    name: "Tent Alpha",
    phase: "early_flower",
    phase_label: "Early / Mid Flower",
    operating_mode: "autopilot",
    operating_mode_label: "Autopilot",
    status_entity_id: "sensor.tent_alpha_status",
    modified_count: 0,
    groups: [],
    ...overrides,
  };
}

export function makeSettingsCatalogPayload(
  overrides: Partial<SettingsCatalogPayload> = {},
): SettingsCatalogPayload {
  return {
    found: true,
    language: "en",
    scope: "all",
    integration_url: DEFAULT_INTEGRATION_URL,
    global_group: makeSettingsGroup({
      key: "global",
      title: "All Growboxes (Global)",
      icon: "mdi:earth",
      modified_count: 1,
      rows: [
        makeSettingsRow({
          id: "global:register_sidebar_dashboard",
          key: "register_sidebar_dashboard",
          group: "global",
          label: "Sidebar dashboard",
          description: "Automatically register KrautControl in the sidebar.",
          menu_path: "Integration → Configure → Climate, Light & Dashboard",
          value_display: "Mixed (1/2 growboxes)",
          default_display: "On",
          is_modified: true,
          effective_hint: "Different values across growboxes.",
          effective_tone: "info",
          keywords: "sidebar dashboard seitenleiste",
        }),
      ],
    }),
    growboxes: [
      makeSettingsGrowbox({
        modified_count: 2,
        groups: [
          makeSettingsGroup({
            modified_count: 1,
            rows: [
              makeSettingsRow({
                id: "entry_alpha:exhaust_fan",
                key: "exhaust_fan",
                group: "exhaust",
                label: "Exhaust fan",
                description: "Primary tent exhaust actuator.",
                source: "reconfigure",
                source_label: "Setup / Reconfigure",
                menu_path: "Integration → Reconfigure → Step 2",
                value_display: "AC Infinity T6",
                requires_reload: true,
                keywords: "exhaust fan abluft fan.alpha_exhaust",
              }),
              makeSettingsRow({
                id: "entry_alpha:max_exhaust_speed",
                key: "max_exhaust_speed",
                group: "exhaust",
                label: "Maximum exhaust speed",
                description: "Upper speed limit for exhaust noise control.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                value_display: "80%",
                default_display: "100%",
                unit: "%",
                is_modified: true,
                is_active_limit: true,
                effective_hint: "Currently capping actuator at 80% (unconstrained target 100%).",
                effective_tone: "warn",
                keywords: "max exhaust abluft maximum number.alpha_max_exhaust",
                entity_control: {
                  entity_id: "number.alpha_max_exhaust",
                  domain: "number",
                  min: 20,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              }),
            ],
          }),
          makeSettingsGroup({
            key: "light_photoperiod",
            title: "Light & Photoperiod",
            icon: "mdi:white-balance-sunny",
            rows: [
              makeSettingsRow({
                id: "entry_alpha:light_intensity_mode",
                key: "light_intensity_mode",
                group: "light_photoperiod",
                label: "Light intensity mode",
                description: "Fixed max %, phase preset, or PPFD loop.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                value_display: "Manual max %",
                default_display: "Manual max %",
                keywords: "light mode ppfd select.alpha_light_mode",
                entity_control: {
                  entity_id: "select.alpha_light_mode",
                  domain: "select",
                  options: [
                    { value: "manual_percent", label: "Manual max %" },
                    { value: "phase_preset", label: "Phase preset %" },
                    { value: "ppfd_target", label: "PPFD target loop" },
                  ],
                  disabled_in_registry: false,
                },
              }),
              makeSettingsRow({
                id: "entry_alpha:sunrise_ramp_duration",
                key: "sunrise_ramp_duration",
                group: "light_photoperiod",
                label: "Sunrise / sunset ramp",
                description: "Minutes spent smoothly dimming up and down.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                value_display: "20 min",
                default_display: "20 min",
                unit: "min",
                is_expert: true,
                effective_hint: "Disabled by default in HA.",
                effective_tone: "info",
                keywords: "sunrise ramp sonnenaufgang number.alpha_ramp",
                entity_control: {
                  entity_id: "number.alpha_ramp",
                  domain: "number",
                  min: 0,
                  max: 90,
                  step: 5,
                  unit: "min",
                  disabled_in_registry: true,
                },
              }),
            ],
          }),
          makeSettingsGroup({
            key: "quiet_hours",
            title: "Quiet Hours",
            icon: "mdi:weather-night",
            modified_count: 1,
            rows: [
              makeSettingsRow({
                id: "entry_alpha:quiet_hours_enabled",
                key: "quiet_hours_enabled",
                group: "quiet_hours",
                label: "Quiet-hours schedule",
                description: "Arms scheduled quiet fan speed caps.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                value_display: "On",
                default_display: "Off",
                is_modified: true,
                effective_hint: "Armed · next window starts at 22:00.",
                effective_tone: "ok",
                keywords: "quiet hours nachtruhe switch.alpha_quiet",
                entity_control: {
                  entity_id: "switch.alpha_quiet",
                  domain: "switch",
                  disabled_in_registry: false,
                },
              }),
            ],
          }),
          makeSettingsGroup({
            key: "irrigation",
            title: "Irrigation Zones",
            icon: "mdi:watering-can-outline",
            rows: [
              makeSettingsRow({
                id: "entry_alpha:irr:z1:mode",
                key: "irrigation_zone_mode",
                group: "irrigation",
                label: "Actuator, substrate & mode",
                description: "Valve entity, substrate preset, and mode.",
                source: "subentry",
                source_label: "Sub-entry",
                menu_path: "Integration → Irrigation Zone sub-entry",
                value_display: "Zone 1 Valve · Coco · Moisture autopilot",
                keywords: "irrigation bewässerung coco",
                sub_block_id: "z1",
                sub_block_label: "Coco Zone 1",
              }),
            ],
          }),
          makeSettingsGroup({
            key: "curing",
            title: "Curing Containers",
            icon: "mdi:jar-outline",
            configured: false,
            add_hint: "No curing containers configured.",
            rows: [],
          }),
        ],
      }),
      makeSettingsGrowbox({
        entry_id: "entry_beta",
        name: "Tent Beta",
        phase: "drying",
        phase_label: "Drying (60/60)",
        operating_mode: "standby",
        operating_mode_label: "Standby",
        status_entity_id: undefined,
        groups: [
          makeSettingsGroup({
            key: "auxiliary_safety",
            title: "Auxiliary Sensors, Energy & Safety",
            icon: "mdi:shield-check-outline",
            rows: [
              makeSettingsRow({
                id: "entry_beta:manual_hold_minutes",
                key: "manual_hold_minutes",
                group: "auxiliary_safety",
                label: "Manual override hold",
                description: "Minutes KrautControl yields after manual change.",
                menu_path: "Integration → Configure → Climate, Light & Dashboard",
                value_display: "30 min",
                default_display: "30 min",
                unit: "min",
                is_expert: true,
                keywords: "manual hold haltezeit",
              }),
            ],
          }),
        ],
      }),
    ],
    server_now_utc: "2026-06-15T12:00:00+00:00",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Status Telemetry payload factories
// ---------------------------------------------------------------------------

export function makeStatusActuatorChip(
  overrides: Partial<StatusActuatorChip> = {},
): StatusActuatorChip {
  return {
    actuator_id: "fan.exhaust",
    entity_id: "fan.exhaust",
    role: "exhaust_fan",
    role_label: "Exhaust",
    name: "Exhaust Fan",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "25%",
    control_state: "active",
    is_unavailable: false,
    is_limited: false,
    at_capacity: false,
    reason_label: "minimum odor-control exhaust",
    ...overrides,
  };
}

export function makeStatusTelemetryPayload(
  overrides: Partial<StatusTelemetryPayload> = {},
): StatusTelemetryPayload {
  return {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Flower Tent 1",
    stability_current_pct: 95.5,
    stability_run_avg_pct: 92.4,
    stability_level: "good",
    limiting_factor: "optimal",
    stability_entity_id: "sensor.flower_tent_1_climate_stability_score",
    co2_ppm: 640,
    co2_unavailable: false,
    co2_entity_id: "sensor.flower_tent_1_canopy_co2",
    live_power_w: 342,
    live_power_unavailable: false,
    live_power_entity_id: "sensor.flower_tent_1_power",
    quiet_hours_active: false,
    door_open: false,
    door_entity_id: "binary_sensor.flower_tent_1_door",
    lung_room: {
      room_name: "Grow Room",
      temp_c: 20.8,
      rh_pct: 47,
      moisture_delta_g_m3: 1.0,
      cooling_feasible: true,
      drying_feasible: true,
      status_entity_id: "sensor.grow_room_status",
      navigation_path: "/kraut-control/lung-rooms",
    },
    actuators: [
      makeStatusActuatorChip(),
      makeStatusActuatorChip({
        actuator_id: "fan.circ",
        entity_id: "fan.circ",
        role: "circulation_fan",
        role_label: "Circulation",
        name: "Circulation Fan",
        icon: "mdi:fan-auto",
        actual_is_on: true,
        actual_label: "30%",
        reason_label: "canopy baseline airflow",
      }),
      makeStatusActuatorChip({
        actuator_id: "switch.hum",
        entity_id: "switch.hum",
        role: "humidifier",
        role_label: "Humidifier",
        name: "Humidifier",
        icon: "mdi:air-humidifier",
        actual_is_on: false,
        actual_label: "Off",
        reason_label: "target band reached",
      }),
      makeStatusActuatorChip({
        actuator_id: "switch.dehum",
        entity_id: "switch.dehum",
        role: "dehumidifier",
        role_label: "Dehumidifier",
        name: "Dehumidifier",
        icon: "mdi:air-humidifier-off",
        actual_is_on: false,
        actual_label: "Off",
        reason_label: "target band reached",
      }),
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Activity History payload factories
// ---------------------------------------------------------------------------

export function makeActivityEventItem(
  overrides: Partial<ActivityEventItemPayload> = {},
): ActivityEventItemPayload {
  return {
    id: "ev-1",
    timestamp_utc: "2026-06-15T11:30:00+00:00",
    zone_kind: "growbox",
    zone_id: "e1",
    zone_name: "Flower Tent 1",
    category: "climate",
    kind: "actuator",
    reason_key: "high_vpd",
    icon: "mdi:fan",
    message: "Exhaust fan set to 65% (high VPD)",
    priority: "P3",
    role: "exhaust_fan",
    target_entity_id: "fan.exhaust_fan",
    entity_id: "sensor.flower_tent_1_status",
    manual: false,
    is_marker: false,
    marker_tone: null,
    ...overrides,
  };
}

export function makeActivityHistoryPayload(
  overrides: Partial<ActivityHistoryPayload> = {},
): ActivityHistoryPayload {
  const defaultItems: ActivityEventItemPayload[] = overrides.items ?? [
    makeActivityEventItem({
      id: "ev-safety-1",
      timestamp_utc: "2026-06-15T11:45:00+00:00",
      category: "safety",
      kind: "safety",
      reason_key: "botrytis_mold_ceiling",
      icon: "mdi:shield-alert-outline",
      message: "Mold ceiling purge activated (66% RH)",
      priority: "P1",
      target_entity_id: "fan.exhaust_fan",
      is_marker: true,
      marker_tone: "warning",
    }),
    makeActivityEventItem({
      id: "ev-climate-1",
      timestamp_utc: "2026-06-15T10:15:00+00:00",
      category: "climate",
      kind: "actuator",
      reason_key: "target_vpd",
      icon: "mdi:fan",
      message: "Exhaust fan stepped down to 40%",
      priority: "P3",
      target_entity_id: "fan.exhaust_fan",
    }),
    makeActivityEventItem({
      id: "ev-irr-1",
      timestamp_utc: "2026-06-14T19:20:00+00:00",
      category: "irrigation",
      kind: "actuator",
      reason_key: "moisture_autopilot",
      icon: "mdi:water-pump",
      message: "Coco Drip Zone pulsed for 12 s",
      priority: "P2",
      role: "irrigation_valve",
      target_entity_id: "switch.irrigation_pump",
    }),
    makeActivityEventItem({
      id: "ev-manual-1",
      timestamp_utc: "2026-06-14T09:05:00+00:00",
      zone_kind: "lung_room",
      zone_id: "room_grow",
      zone_name: "Grow Room",
      category: "manual_lifecycle",
      kind: "phase_change",
      reason_key: "phase_change",
      icon: "mdi:sprout-outline",
      message: "Window opened — Lung Room paused",
      priority: "P4",
      target_entity_id: null,
      entity_id: "sensor.grow_room_status",
      manual: true,
      is_marker: true,
      marker_tone: "info",
    }),
  ];

  const counts = overrides.category_counts ?? {
    all: defaultItems.length,
    safety: defaultItems.filter((i) => i.category === "safety").length,
    climate: defaultItems.filter((i) => i.category === "climate").length,
    irrigation: defaultItems.filter((i) => i.category === "irrigation").length,
    manual_lifecycle: defaultItems.filter((i) => i.category === "manual_lifecycle").length,
  };

  return {
    found: true,
    language: "en",
    scope: "growbox",
    range: "24h",
    entry_id: "e1",
    growbox: "Flower Tent 1",
    room_key: "room_grow",
    room_name: "Grow Room",
    include_linked_lung_room: false,
    markers_only: false,
    recorder_unavailable: false,
    truncated: false,
    server_now_utc: "2026-06-15T12:00:00+00:00",
    empty_message: null,
    category_counts: counts,
    zones: [
      { kind: "growbox", id: "e1", name: "Flower Tent 1", entry_id: "e1" },
      { kind: "lung_room", id: "room_grow", name: "Grow Room", room_key: "room_grow" },
    ],
    items: defaultItems,
    markers: [],
    ...overrides,
  };
}
