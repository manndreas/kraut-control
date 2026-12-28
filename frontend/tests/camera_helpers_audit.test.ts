import { describe, expect, it } from "vitest";

import {
  canLiveViewNow,
  formatJournalTimestamp,
  formatSnapshotClimate,
  isCameraAvailable,
  isCameraStateAvailable,
  resolveActiveCamera,
  resolveCameraPreviewUrl,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "../src/cards/camera/helpers.ts";
import { resolveCameraPreviewUrl as sharedResolveCameraPreviewUrl } from "../src/shared/camera.ts";
import { formatJournalTimestamp as sharedFormatJournalTimestamp } from "../src/shared/format.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  HassEntityState,
  HomeAssistant,
} from "../src/types.ts";
import { makeCameraItem } from "./fixtures/payloads.ts";

function makeMinimalHass(states?: HomeAssistant["states"]): HomeAssistant {
  return {
    states,
    callWS: async () => ({}) as never,
  };
}

describe("camera/helpers re-exports and constants", () => {
  it("re-exports hardened shared preview URL and journal timestamp helpers verbatim", () => {
    expect(SNAPSHOT_COOLDOWN_SECONDS).toBe(5);
    expect(resolveCameraPreviewUrl).toBe(sharedResolveCameraPreviewUrl);
    expect(formatJournalTimestamp).toBe(sharedFormatJournalTimestamp);

    // Spot-check hardened URL and timestamp contracts through the card helper surface.
    expect(
      resolveCameraPreviewUrl(
        {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.tent_top?token=t1#live" },
        },
        3,
      ),
    ).toBe("/api/camera_proxy/camera.tent_top?token=t1&_kc_ts=3#live");
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "javascript:alert(1)" } },
        1,
      ),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "//evil.example/cam.jpg" } },
        1,
      ),
    ).toBeNull();
    expect(
      resolveCameraPreviewUrl(
        { state: "idle", attributes: { entity_picture: "/api/camera_proxy/camera.tent_top" } },
        Number.NaN,
      ),
    ).toBe("/api/camera_proxy/camera.tent_top");

    expect(formatJournalTimestamp(null, "en")).toBe("");
    expect(formatJournalTimestamp("   ", "de")).toBe("");
    expect(formatJournalTimestamp("2026-99-99T12:34:56", "en")).toBe("2026-99-99 12:34");
    expect(formatJournalTimestamp("2026-06-15T14:30:00+00:00", "de").length).toBeGreaterThan(0);
  });
});

describe("canLiveViewNow dark-period safety guard", () => {
  it("allows live view when no block reason is active (null, undefined, empty, or blank)", () => {
    expect(canLiveViewNow(null, false)).toBe(true);
    expect(canLiveViewNow(null, true)).toBe(true);
    expect(canLiveViewNow(undefined, false)).toBe(true);
    expect(canLiveViewNow("" as CameraCaptureBlockReason, false)).toBe(true);
    expect(canLiveViewNow("   \t\n " as CameraCaptureBlockReason, false)).toBe(true);
  });

  it("permits opt-in only for explicit non-flowering dark_period with strict boolean true", () => {
    expect(canLiveViewNow("dark_period", false)).toBe(false);
    expect(canLiveViewNow("dark_period", true)).toBe(true);
    expect(canLiveViewNow("  DARK_PERIOD  " as CameraCaptureBlockReason, true)).toBe(true);
    expect(canLiveViewNow("  DARK_PERIOD  " as CameraCaptureBlockReason, false)).toBe(false);
    // Truthy non-boolean values must never enable live opt-in at runtime.
    expect(canLiveViewNow("dark_period", "false" as unknown as boolean)).toBe(false);
    expect(canLiveViewNow("dark_period", 1 as unknown as boolean)).toBe(false);
  });

  it("fails closed on flowering dark period, unrecognized reasons, prototype keys, and non-strings", () => {
    const blockedReasons: readonly unknown[] = [
      "dark_period_flowering",
      "DARK_PERIOD_FLOWERING",
      " dark_period_flowering ",
      "dark_period_flowering_snapshot_blocked",
      "dark_period_strict",
      "future_block_reason",
      "toString",
      "constructor",
      "__proto__",
      true,
      false,
      1,
      0,
      {},
    ];
    for (const reason of blockedReasons) {
      expect(canLiveViewNow(reason as CameraCaptureBlockReason, false)).toBe(false);
      expect(canLiveViewNow(reason as CameraCaptureBlockReason, true)).toBe(false);
    }
  });
});

describe("shouldPollCameraCard polling gate", () => {
  it("polls only valid ASCII camera.* entities when live, visible, and not using native stream", () => {
    expect(shouldPollCameraCard("camera.tent", true, false, false)).toBe(true);
    expect(shouldPollCameraCard("camera.tent_top_2", true, false, false)).toBe(true);
    expect(shouldPollCameraCard("  CAMERA.TENT_TOP  ", true, false, false)).toBe(true);
  });

  it("blocks polling when live view is disabled, page is hidden, or native stream is active", () => {
    expect(shouldPollCameraCard("camera.tent", false, false, false)).toBe(false);
    expect(shouldPollCameraCard("camera.tent", true, true, false)).toBe(false);
    expect(shouldPollCameraCard("camera.tent", true, false, true)).toBe(false);
    // Non-boolean guard values fail closed.
    expect(shouldPollCameraCard("camera.tent", "true" as unknown as boolean, false, false)).toBe(
      false,
    );
    expect(shouldPollCameraCard("camera.tent", true, undefined as unknown as boolean, false)).toBe(
      false,
    );
    expect(shouldPollCameraCard("camera.tent", true, false, undefined as unknown as boolean)).toBe(
      false,
    );
  });

  it("rejects image.*, non-camera domains, empty/malformed IDs, and non-ASCII case-fold tricks", () => {
    const nonPollable: readonly unknown[] = [
      null,
      undefined,
      "",
      "   ",
      "image.tent",
      "IMAGE.TENT",
      "  image.tent_snap  ",
      "sensor.canopy_temp",
      "camera",
      "camera.",
      "camera.   ",
      "camera..",
      "camera.tent.extra",
      "camera.tent top",
      "camera.tent\ntop",
      "camera.tent/../../etc",
      "camera.tent?token=1",
      "camera.\u0000tent",
      // Kelvin sign (\u212A) and long s (\u017F) fold to ASCII under toLowerCase() but fail ASCII regex.
      "camera.\u212a",
      "camera.\u017f",
      "toString",
      "__proto__",
      123,
    ];
    for (const entityId of nonPollable) {
      expect(shouldPollCameraCard(entityId as string, true, false, false)).toBe(false);
    }
  });
});

describe("resolveActiveCamera selection and fallback", () => {
  it("handles empty, nullish, non-array, and sparse camera lists cleanly without mutating input", () => {
    expect(resolveActiveCamera([], null)).toBeNull();
    expect(resolveActiveCamera([], undefined)).toBeNull();
    expect(resolveActiveCamera(null, "camera.a")).toBeNull();
    expect(resolveActiveCamera(undefined, "camera.a")).toBeNull();
    expect(resolveActiveCamera({} as unknown as CameraCardCameraItem[], "camera.a")).toBeNull();

    const camA = makeCameraItem({ entity_id: "camera.a" });
    const camB = makeCameraItem({ entity_id: "camera.b" });
    const frozenList = Object.freeze([camA, camB]);

    expect(resolveActiveCamera(frozenList, null)).toBe(camA);
    expect(resolveActiveCamera(frozenList, undefined)).toBe(camA);
    expect(resolveActiveCamera(frozenList, "")).toBe(camA);
    expect(resolveActiveCamera(frozenList, "   ")).toBe(camA);
    expect(resolveActiveCamera(frozenList, "camera.b")).toBe(camB);
    expect(resolveActiveCamera(frozenList, "  CAMERA.B  ")).toBe(camB);
    expect(resolveActiveCamera(frozenList, "camera.missing")).toBe(camA);

    // Sparse or corrupt nullish slots are skipped safely.
    const leadingHole = [undefined as unknown as CameraCardCameraItem, camB];
    expect(resolveActiveCamera(leadingHole, null)).toBe(camB);
    expect(resolveActiveCamera(leadingHole, "camera.b")).toBe(camB);
    expect(resolveActiveCamera([undefined as unknown as CameraCardCameraItem], "camera.b")).toBe(
      null,
    );
  });

  it("matches case-insensitive camera IDs without matching blank IDs on whitespace selection", () => {
    const blankCam = makeCameraItem({ entity_id: "   " });
    const realCam = makeCameraItem({ entity_id: "CAMERA.TOP" });
    expect(resolveActiveCamera([realCam, blankCam], "   ")).toBe(realCam);
    expect(resolveActiveCamera([blankCam, realCam], "camera.top")).toBe(realCam);
  });
});

describe("formatSnapshotClimate locale and numeric edge cases", () => {
  it("formats EN and DE (DIN 5008 NBSP + decimal comma) compact snapshot climate strings", () => {
    const snap = { canopy_temp_c: 24.5, canopy_rh_pct: 54.6, leaf_vpd_kpa: 1.18 };
    expect(formatSnapshotClimate(snap, "en")).toBe("24.5\u00a0°C · 55% · 1.18\u00a0kPa");
    expect(formatSnapshotClimate(snap, "de")).toBe("24,5\u00a0°C · 55\u00a0% · 1,18\u00a0kPa");
    expect(formatSnapshotClimate(snap, "de-AT")).toBe("24,5\u00a0°C · 55\u00a0% · 1,18\u00a0kPa");
    expect(formatSnapshotClimate(snap, "de_CH")).toBe("24,5\u00a0°C · 55\u00a0% · 1,18\u00a0kPa");
    expect(formatSnapshotClimate(snap, null)).toBe("24.5\u00a0°C · 55% · 1.18\u00a0kPa");
    expect(formatSnapshotClimate(snap, undefined)).toBe("24.5\u00a0°C · 55% · 1.18\u00a0kPa");
  });

  it("handles nullish snapshots, partial metrics, negative zero, NaN, infinities, and negatives", () => {
    expect(formatSnapshotClimate(null, "en")).toBe("");
    expect(formatSnapshotClimate(undefined, "de")).toBe("");
    expect(
      formatSnapshotClimate({ canopy_temp_c: null, canopy_rh_pct: null, leaf_vpd_kpa: null }, "en"),
    ).toBe("");
    expect(
      formatSnapshotClimate(
        {
          canopy_temp_c: Number.NaN,
          canopy_rh_pct: Number.POSITIVE_INFINITY,
          leaf_vpd_kpa: Number.NEGATIVE_INFINITY,
        },
        "de",
      ),
    ).toBe("");

    // Normalize -0 and rounded-to-zero negatives without emitting a minus sign.
    expect(
      formatSnapshotClimate({ canopy_temp_c: -0, canopy_rh_pct: -0.4, leaf_vpd_kpa: -0.004 }, "en"),
    ).toBe("0.0\u00a0°C · 0% · 0.00\u00a0kPa");
    expect(
      formatSnapshotClimate({ canopy_temp_c: -0.04, canopy_rh_pct: -0, leaf_vpd_kpa: -0 }, "de"),
    ).toBe("0,0\u00a0°C · 0\u00a0% · 0,00\u00a0kPa");

    // Genuine negative readings use typographic minus (U+2212).
    expect(
      formatSnapshotClimate({ canopy_temp_c: -2.3, canopy_rh_pct: null, leaf_vpd_kpa: 0.45 }, "en"),
    ).toBe("−2.3\u00a0°C · 0.45\u00a0kPa");
    expect(
      formatSnapshotClimate({ canopy_temp_c: -2.3, canopy_rh_pct: null, leaf_vpd_kpa: 0.45 }, "de"),
    ).toBe("−2,3\u00a0°C · 0,45\u00a0kPa");

    // Non-numeric runtime payloads are ignored cleanly.
    expect(
      formatSnapshotClimate(
        {
          canopy_temp_c: "24.5" as unknown as number,
          canopy_rh_pct: 60,
          leaf_vpd_kpa: null,
        },
        "en",
      ),
    ).toBe("60%");
  });
});

describe("isCameraStateAvailable and isCameraAvailable", () => {
  it("matches shared/camera availability rules for missing, blank, cased, and non-string states", () => {
    expect(isCameraStateAvailable(undefined)).toBe(false);
    expect(isCameraStateAvailable(null)).toBe(false);
    expect(isCameraStateAvailable({} as HassEntityState)).toBe(false);
    expect(isCameraStateAvailable({ state: null as unknown as string })).toBe(false);
    expect(isCameraStateAvailable({ state: 123 as unknown as string })).toBe(false);
    expect(isCameraStateAvailable({ state: "" })).toBe(false);
    expect(isCameraStateAvailable({ state: "   \t\n " })).toBe(false);
    expect(isCameraStateAvailable({ state: "unavailable" })).toBe(false);
    expect(isCameraStateAvailable({ state: "UNAVAILABLE" })).toBe(false);
    expect(isCameraStateAvailable({ state: "  Unavailable  " })).toBe(false);
    expect(isCameraStateAvailable({ state: "unknown" })).toBe(false);
    expect(isCameraStateAvailable({ state: "Unknown" })).toBe(false);
    expect(isCameraStateAvailable({ state: "  UNKNOWN  " })).toBe(false);

    expect(isCameraStateAvailable({ state: "idle" })).toBe(true);
    expect(isCameraStateAvailable({ state: "streaming" })).toBe(true);
    expect(isCameraStateAvailable({ state: "recording" })).toBe(true);
    expect(isCameraStateAvailable({ state: "2026-06-15T12:00:00+00:00" })).toBe(true);
  });

  it("prefers live HA entity state over backend fallback, including case/whitespace normalization", () => {
    const hass = makeMinimalHass({
      "camera.tent_top": { state: "idle" },
      "camera.tent_side": { state: " UNAVAILABLE " },
      "camera.tent_blank": { state: "   " },
      "camera.tent_undef": undefined,
    });

    expect(isCameraAvailable({ entity_id: "camera.tent_top", is_available: false }, hass)).toBe(
      true,
    );
    expect(isCameraAvailable({ entity_id: "camera.tent_side", is_available: true }, hass)).toBe(
      false,
    );
    expect(isCameraAvailable({ entity_id: "  CAMERA.TENT_SIDE  ", is_available: true }, hass)).toBe(
      false,
    );
    expect(isCameraAvailable({ entity_id: "  CAMERA.TENT_TOP  ", is_available: false }, hass)).toBe(
      true,
    );
    expect(isCameraAvailable({ entity_id: "camera.tent_blank", is_available: true }, hass)).toBe(
      false,
    );

    // Missing or undefined state entries fall back to strict boolean backend is_available.
    expect(isCameraAvailable({ entity_id: "camera.tent_undef", is_available: true }, hass)).toBe(
      true,
    );
    expect(isCameraAvailable({ entity_id: "camera.tent_undef", is_available: false }, hass)).toBe(
      false,
    );
    expect(isCameraAvailable({ entity_id: "camera.absent", is_available: true }, hass)).toBe(true);
    expect(isCameraAvailable({ entity_id: "  CAMERA.ABSENT  ", is_available: false }, hass)).toBe(
      false,
    );
    expect(
      isCameraAvailable(
        { entity_id: "camera.absent", is_available: "true" as unknown as boolean },
        hass,
      ),
    ).toBe(false);
  });

  it("blocks prototype-key leaks on hass.states and handles null-prototype or missing hass/cam", () => {
    const emptyHass = makeMinimalHass({});
    for (const protoKey of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
      expect(isCameraAvailable({ entity_id: protoKey, is_available: false }, emptyHass)).toBe(
        false,
      );
      expect(isCameraAvailable({ entity_id: protoKey, is_available: true }, emptyHass)).toBe(true);
    }

    const nullProtoStates = Object.create(null) as Record<string, HassEntityState | undefined>;
    nullProtoStates["camera.tent_top"] = { state: "unavailable" };
    const nullProtoHass = makeMinimalHass(nullProtoStates);
    expect(
      isCameraAvailable({ entity_id: "camera.tent_top", is_available: true }, nullProtoHass),
    ).toBe(false);
    expect(
      isCameraAvailable({ entity_id: "camera.other", is_available: true }, nullProtoHass),
    ).toBe(true);

    // Null/missing camera, empty entity ID, null/missing hass, or non-object states degrade cleanly.
    expect(isCameraAvailable(null, emptyHass)).toBe(false);
    expect(isCameraAvailable(undefined, emptyHass)).toBe(false);
    expect(isCameraAvailable({ entity_id: "", is_available: true }, emptyHass)).toBe(false);
    expect(isCameraAvailable({ entity_id: "   ", is_available: true }, emptyHass)).toBe(false);
    expect(
      isCameraAvailable({ entity_id: null as unknown as string, is_available: true }, emptyHass),
    ).toBe(false);
    expect(isCameraAvailable({ entity_id: "camera.tent_top", is_available: true }, null)).toBe(
      true,
    );
    expect(
      isCameraAvailable({ entity_id: "camera.tent_top", is_available: false }, undefined),
    ).toBe(false);
    expect(
      isCameraAvailable(
        { entity_id: "camera.tent_top", is_available: true },
        makeMinimalHass(undefined),
      ),
    ).toBe(true);
    expect(
      isCameraAvailable(
        { entity_id: "camera.tent_top", is_available: true },
        makeMinimalHass("invalid" as unknown as HomeAssistant["states"]),
      ),
    ).toBe(true);
  });
});
