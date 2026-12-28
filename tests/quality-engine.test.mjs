import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const engine = require("../src/core/quality-engine.js");

function createMockPlayer(initial = {}) {
  const state = {
    videoId: initial.videoId ?? "vid_1",
    quality: initial.quality ?? "hd1080",
    qualityLabel: initial.qualityLabel ?? "1080p",
    fmt: initial.fmt ?? "399",
    levels: initial.levels ?? ["hd1080", "hd720", "large", "medium", "auto"],
    qualityData: initial.qualityData ?? [
      {
        formatId: "721",
        quality: "hd1080",
        qualityLabel: "1080p Premium",
        isPlayable: true,
        paygatedQualityDetails: { paygatedIndicatorText: "Enhanced bitrate" }
      },
      {
        formatId: "399",
        quality: "hd1080",
        qualityLabel: "1080p",
        isPlayable: true
      },
      {
        formatId: "398",
        quality: "hd720",
        qualityLabel: "720p",
        isPlayable: true
      }
    ],
    rangeCalls: []
  };

  const player = {
    state,
    getVideoData: () => ({ video_id: state.videoId }),
    getAvailableQualityLevels: () => state.levels,
    getAvailableQualityData: () => state.qualityData,
    getPlaybackQuality: () => state.quality,
    getPlaybackQualityLabel: () => state.qualityLabel,
    getVideoStats: () => ({ fmt: state.fmt }),
    setPlaybackQualityRange: (min, max, formatId) => {
      state.rangeCalls.push({ min, max, formatId });
      if (formatId) {
        state.fmt = String(formatId);
        const match = state.qualityData.find((d) => String(d.formatId) === String(formatId));
        if (match) {
          state.quality = match.quality;
          state.qualityLabel = match.qualityLabel;
        }
      }
    }
  };

  return player;
}

describe("findEnhanced1080pFormat", () => {
  it("finds playable 1080p Premium format across non-English locales", () => {
    const format = engine.findEnhanced1080pFormat([
      {
        formatId: "616",
        quality: "hd1080",
        qualityLabel: "1080p 高ビットレート",
        isPlayable: true,
        paygatedQualityDetails: { paygatedIndicatorText: "高ビットレート" }
      },
      {
        formatId: "248",
        quality: "hd1080",
        qualityLabel: "1080p",
        isPlayable: true
      }
    ]);

    assert.equal(format?.formatId, "616");
  });

  it("ignores non-playable paygated formats and non-paygated Super Resolution formats", () => {
    const format = engine.findEnhanced1080pFormat([
      {
        formatId: "721",
        quality: "hd1080",
        qualityLabel: "1080p Premium",
        isPlayable: false,
        paygatedQualityDetails: { paygatedIndicatorText: "Enhanced bitrate" }
      },
      {
        formatId: "999",
        quality: "hd1080",
        qualityLabel: "1080p Super resolution",
        isPlayable: true
      }
    ]);

    assert.equal(format, null);
  });

  it("matches 60fps enhanced format when 1080p60 is active", () => {
    const format = engine.findEnhanced1080pFormat(
      [
        {
          formatId: "721",
          quality: "hd1080",
          qualityLabel: "1080p Premium",
          isPlayable: true,
          paygatedQualityDetails: { paygatedIndicatorText: "Enhanced bitrate" }
        },
        {
          formatId: "722",
          quality: "hd1080",
          qualityLabel: "1080p60 Premium",
          isPlayable: true,
          paygatedQualityDetails: { paygatedIndicatorText: "Enhanced bitrate" }
        }
      ],
      "1080p60"
    );

    assert.equal(format?.formatId, "722");
  });
});

describe("createQualityController", () => {
  it("resets to Auto on new video and upgrades standard 1080p to Enhanced bitrate once", () => {
    const player = createMockPlayer();
    const statuses = [];
    const controller = engine.createQualityController({
      player,
      onStatusChange: (s) => statuses.push(s)
    });

    const first = controller.handlePlaybackQualityChange("hd1080");
    assert.equal(first.action, "upgraded");
    assert.equal(first.formatId, "721");
    assert.deepEqual(player.state.rangeCalls, [
      { min: "auto", max: "auto", formatId: undefined },
      { min: "hd1080", max: "hd1080", formatId: "721" }
    ]);

    const second = controller.handlePlaybackQualityChange("hd1080");
    assert.equal(second.action, "already_upgraded");
    assert.equal(player.state.rangeCalls.length, 2);
    assert.equal(statuses.at(-1).status, "upgraded");
  });

  it("stays in Auto at 720p and upgrades immediately when Auto ramps up to 1080p", () => {
    const player = createMockPlayer({
      quality: "hd720",
      qualityLabel: "720p",
      fmt: "398"
    });
    const controller = engine.createQualityController({ player });

    const r1 = controller.handlePlaybackQualityChange("hd720");
    assert.equal(r1.action, "monitoring");
    assert.equal(controller.getStatus().status, "monitoring");
    assert.deepEqual(player.state.rangeCalls, [
      { min: "auto", max: "auto", formatId: undefined }
    ]);

    player.state.quality = "hd1080";
    player.state.qualityLabel = "1080p";
    player.state.fmt = "399";

    const r2 = controller.handlePlaybackQualityChange("hd1080");
    assert.equal(r2.action, "upgraded");
    assert.equal(r2.formatId, "721");
  });

  it("does not override 4K or 1440p playback chosen by Auto", () => {
    const player = createMockPlayer({
      quality: "hd2160",
      qualityLabel: "2160p60",
      fmt: "401",
      levels: ["hd2160", "hd1440", "hd1080", "hd720", "auto"]
    });
    const controller = engine.createQualityController({ player });

    const result = controller.handlePlaybackQualityChange("hd2160");
    assert.equal(result.action, "monitoring");
    assert.deepEqual(player.state.rangeCalls, [
      { min: "auto", max: "auto", formatId: undefined }
    ]);
  });

  it("reports no_enhanced_available on non-Premium accounts without switching", () => {
    const player = createMockPlayer({
      qualityData: [
        {
          formatId: "721",
          quality: "hd1080",
          qualityLabel: "1080p Premium",
          isPlayable: false,
          paygatedQualityDetails: { paygatedIndicatorText: "Enhanced bitrate" }
        },
        {
          formatId: "399",
          quality: "hd1080",
          qualityLabel: "1080p",
          isPlayable: true
        }
      ]
    });
    const controller = engine.createQualityController({ player });

    const result = controller.handlePlaybackQualityChange("hd1080");
    assert.equal(result.action, "no_enhanced_available");
    assert.equal(controller.getStatus().status, "no_enhanced_available");
    assert.deepEqual(player.state.rangeCalls, [
      { min: "auto", max: "auto", formatId: undefined }
    ]);
  });

  it("respects manual override for current video and resets to Auto on next video", () => {
    const player = createMockPlayer({ videoId: "vid_A" });
    const controller = engine.createQualityController({ player });

    assert.equal(controller.handlePlaybackQualityChange("hd1080").action, "upgraded");

    controller.handleManualQualitySelection({ isAuto: false, isEnhanced: false });
    player.state.quality = "hd1080";
    player.state.qualityLabel = "1080p";
    player.state.fmt = "399";

    assert.equal(controller.handlePlaybackQualityChange("hd1080").action, "manual_override");
    assert.equal(controller.getStatus().status, "manual_override");
    assert.equal(player.state.rangeCalls.length, 2);

    player.state.videoId = "vid_B";
    const navResult = controller.handleVideoContextChange();
    assert.equal(navResult.action, "upgraded");
    assert.equal(controller.getStatus().manualOverride, false);
    assert.deepEqual(player.state.rangeCalls.slice(2), [
      { min: "auto", max: "auto", formatId: undefined },
      { min: "hd1080", max: "hd1080", formatId: "721" }
    ]);
  });

  it("releases prior 1080p lock cleanly before evaluating a 4K next video", () => {
    const player = createMockPlayer({ videoId: "vid_1080" });
    const controller = engine.createQualityController({ player });

    assert.equal(controller.handlePlaybackQualityChange("hd1080").action, "upgraded");

    player.state.videoId = "vid_4k";
    player.state.levels = [];
    player.state.quality = "hd1080";
    player.state.qualityLabel = "1080p";
    player.state.fmt = "399";
    controller.handlePlayerStateChange(engine.PLAYER_STATES.UNSTARTED);

    player.state.levels = ["hd2160", "hd1440", "hd1080", "hd720", "auto"];
    const bufferingResult = controller.handlePlayerStateChange(engine.PLAYER_STATES.BUFFERING);
    assert.equal(bufferingResult.action, "reset_to_auto");
    assert.deepEqual(player.state.rangeCalls.at(-1), {
      min: "auto",
      max: "auto",
      formatId: undefined
    });

    player.state.quality = "hd2160";
    player.state.qualityLabel = "2160p60";
    player.state.fmt = "401";
    assert.equal(controller.handlePlaybackQualityChange("hd2160").action, "monitoring");
  });

  it("ignores quality events during ads and upgrades once ad finishes", () => {
    let adActive = true;
    const player = createMockPlayer();
    const controller = engine.createQualityController({
      player,
      isAdPlaying: () => adActive
    });

    assert.equal(controller.handlePlaybackQualityChange("hd1080").action, "ad_playing");
    assert.equal(player.state.rangeCalls.length, 0);

    adActive = false;
    assert.equal(controller.handlePlayerStateChange(engine.PLAYER_STATES.PLAYING).action, "upgraded");
    assert.deepEqual(player.state.rangeCalls, [
      { min: "auto", max: "auto", formatId: undefined },
      { min: "hd1080", max: "hd1080", formatId: "721" }
    ]);
  });

  it("supports toggling disabled/enabled and explicit resetToAuto", () => {
    const player = createMockPlayer();
    const controller = engine.createQualityController({ player, initialEnabled: false });

    assert.equal(controller.handlePlaybackQualityChange("hd1080").action, "disabled");
    assert.equal(player.state.rangeCalls.length, 0);

    controller.setEnabled(true);
    assert.equal(controller.getStatus().status, "upgraded");

    controller.handleManualQualitySelection({ isAuto: false, isEnhanced: false });
    player.state.quality = "hd1080";
    player.state.qualityLabel = "1080p";
    player.state.fmt = "399";
    assert.equal(controller.getStatus().status, "manual_override");

    const resetResult = controller.resetToAuto();
    assert.equal(resetResult.action, "upgraded");
    assert.equal(controller.getStatus().status, "upgraded");
  });
});

describe("zero-polling and manifest verification", () => {
  it("contains no setInterval or setTimeout polling in content scripts or core engine", () => {
    const filesToCheck = [
      "../src/core/quality-engine.js",
      "../src/content/main-world.js",
      "../src/content/bridge.js"
    ];

    for (const relPath of filesToCheck) {
      const source = fs.readFileSync(path.resolve(import.meta.dirname, relPath), "utf8");
      assert.equal(/\bsetInterval\b/.test(source), false, `Unexpected setInterval in ${relPath}`);
      assert.equal(/\bsetTimeout\b/.test(source), false, `Unexpected setTimeout in ${relPath}`);
    }
  });

  it("has a valid Manifest V3 referencing only existing files", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));

    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.content_scripts.length, 2);
    assert.ok(manifest.permissions.includes("storage"));
    assert.ok(manifest.permissions.includes("activeTab"));

    const referencedPaths = [
      manifest.action.default_popup,
      ...Object.values(manifest.action.default_icon),
      ...Object.values(manifest.icons),
      ...manifest.content_scripts.flatMap((cs) => cs.js)
    ];

    for (const rel of referencedPaths) {
      assert.equal(fs.existsSync(path.join(rootDir, rel)), true, `Missing referenced file: ${rel}`);
    }
  });
});

describe("popup YouTube tab detection", () => {
  function runPopupOnTab({ tabUrl, statusResponse }) {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
    const popupSource = fs.readFileSync(path.join(rootDir, "src/popup/popup.js"), "utf8");

    const canReadTabUrl =
      manifest.permissions.includes("activeTab") || manifest.permissions.includes("tabs");

    const elements = {
      enabledToggle: { checked: true, addEventListener() {} },
      statusBadge: { textContent: "", className: "" },
      qualityValue: { textContent: "" },
      statusHint: { textContent: "" },
      resetAutoBtn: { hidden: true, addEventListener() {} }
    };

    const sentMessages = [];
    const context = {
      document: { getElementById: (id) => elements[id] },
      setTimeout,
      chrome: {
        runtime: { lastError: null },
        storage: {
          local: {
            get: (defaults, cb) => cb({ ...defaults, enabled: true }),
            set: (_items, cb) => cb?.()
          }
        },
        tabs: {
          query: (_query, cb) => {
            const tab = { id: 42 };
            if (canReadTabUrl) {
              tab.url = tabUrl;
            }
            cb([tab]);
          },
          sendMessage: (tabId, message, cb) => {
            sentMessages.push({ tabId, message });
            cb(statusResponse);
          }
        }
      }
    };

    vm.runInNewContext(popupSource, context);
    return { elements, sentMessages };
  }

  it("detects a YouTube watch URL and displays upgraded status", () => {
    const { elements, sentMessages } = runPopupOnTab({
      tabUrl: "https://www.youtube.com/watch?v=abcDEF12345&t=120s",
      statusResponse: {
        ok: true,
        status: {
          status: "upgraded",
          currentQuality: "hd1080",
          currentLabel: "1080p Premium"
        }
      }
    });

    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].tabId, 42);
    assert.equal(sentMessages[0].message.type, "GET_STATUS");
    assert.equal(elements.statusBadge.textContent, "Upgraded");
    assert.equal(elements.qualityValue.textContent, "1080p Premium");
  });

  it("shows Not on YouTube for non-YouTube URLs without messaging the tab", () => {
    const { elements, sentMessages } = runPopupOnTab({
      tabUrl: "https://example.com/",
      statusResponse: null
    });

    assert.equal(sentMessages.length, 0);
    assert.equal(elements.statusBadge.textContent, "Not on YouTube");
  });
});

