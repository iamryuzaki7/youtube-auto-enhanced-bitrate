(function initQualityEngine(root) {
  "use strict";

  const TARGET_QUALITY = "hd1080";
  const AUTO_QUALITY = "auto";
  const HIGHER_THAN_1080_QUALITIES = new Set(["hd1440", "hd2160", "hd2880", "highres"]);

  const PLAYER_STATES = Object.freeze({
    UNSTARTED: -1,
    ENDED: 0,
    PLAYING: 1,
    PAUSED: 2,
    BUFFERING: 3,
    CUED: 5
  });

  function extractFpsSuffix(label) {
    if (typeof label !== "string") {
      return "";
    }
    const match = label.match(/1080[ps](\d+)/i);
    return match ? match[1] : "";
  }

  function isEnhanced1080pFormat(entry) {
    if (!entry || typeof entry !== "object") {
      return false;
    }
    if (entry.quality !== TARGET_QUALITY || entry.isPlayable !== true) {
      return false;
    }
    // paygatedQualityDetails distinguishes Premium Enhanced bitrate across all UI locales and excludes non-paygated Super Resolution.
    if (!entry.paygatedQualityDetails || typeof entry.paygatedQualityDetails !== "object") {
      return false;
    }
    if (entry.formatId === undefined || entry.formatId === null) {
      return false;
    }
    return String(entry.formatId).trim().length > 0;
  }

  function findEnhanced1080pFormat(qualityData, currentLabel = "") {
    if (!Array.isArray(qualityData) || qualityData.length === 0) {
      return null;
    }

    const candidates = qualityData.filter(isEnhanced1080pFormat);
    if (candidates.length === 0) {
      return null;
    }
    if (candidates.length === 1) {
      return candidates[0];
    }

    const activeFps = extractFpsSuffix(currentLabel);
    const fpsMatch = candidates.find(
      (candidate) => extractFpsSuffix(candidate.qualityLabel) === activeFps
    );
    return fpsMatch || candidates[0];
  }

  function isAlreadyPlayingEnhanced(player, enhancedEntry, upgradedFormatId) {
    const targetFormatId = String(enhancedEntry.formatId);

    if (upgradedFormatId !== null && upgradedFormatId === targetFormatId) {
      return true;
    }

    const statsFmt = player.getVideoStats?.()?.fmt;
    if (statsFmt !== undefined && statsFmt !== null && String(statsFmt) === targetFormatId) {
      return true;
    }

    const activeLabel = player.getPlaybackQualityLabel?.() || "";
    if (enhancedEntry.qualityLabel && activeLabel === enhancedEntry.qualityLabel) {
      return true;
    }

    return /\b(premium|enhanced)\b/i.test(activeLabel);
  }

  function hasHigherThan1080p(levels) {
    return Array.isArray(levels) && levels.some((level) => HIGHER_THAN_1080_QUALITIES.has(level));
  }

  function createQualityController({
    player,
    onStatusChange = () => {},
    isAdPlaying = () => false,
    initialEnabled = true
  }) {
    let enabled = Boolean(initialEnabled);
    let currentVideoId = null;
    let manualOverride = false;
    let upgradedFormatId = null;
    let upgradedLabel = null;
    let pendingAutoReset = false;
    let didLockQualityInSession = false;
    let lastEmittedKey = "";

    function readVideoId() {
      const id = player.getVideoData?.()?.video_id;
      return typeof id === "string" && id.length > 0 ? id : null;
    }

    function readAvailableLevels() {
      const levels = player.getAvailableQualityLevels?.();
      return Array.isArray(levels) ? levels : [];
    }

    function readAvailableQualityData() {
      const data = player.getAvailableQualityData?.();
      return Array.isArray(data) ? data : [];
    }

    function readPlaybackQuality() {
      return player.getPlaybackQuality?.() || "unknown";
    }

    function readPlaybackQualityLabel() {
      return player.getPlaybackQualityLabel?.() || "";
    }

    function resetPlayerToAuto() {
      const levels = readAvailableLevels();
      if (levels.length === 0) {
        pendingAutoReset = true;
        return { attempted: false, levels };
      }

      pendingAutoReset = false;

      if (!levels.includes(AUTO_QUALITY)) {
        return { attempted: false, levels };
      }

      if (typeof player.setPlaybackQualityRange === "function") {
        player.setPlaybackQualityRange(AUTO_QUALITY, AUTO_QUALITY);
      } else if (typeof player.setPlaybackQuality === "function") {
        player.setPlaybackQuality("default");
      }

      didLockQualityInSession = false;
      return { attempted: true, levels };
    }

    function buildStatus() {
      const currentQuality = readPlaybackQuality();
      const currentLabel = readPlaybackQualityLabel();
      const qualityData = readAvailableQualityData();
      const enhanced = findEnhanced1080pFormat(qualityData, currentLabel);
      const adActive = Boolean(isAdPlaying());

      let status = "monitoring";
      if (!enabled) {
        status = "disabled";
      } else if (adActive) {
        status = "ad_playing";
      } else if (manualOverride) {
        status = "manual_override";
      } else if (enhanced && isAlreadyPlayingEnhanced(player, enhanced, upgradedFormatId)) {
        status = "upgraded";
      } else if (currentQuality === TARGET_QUALITY && qualityData.length > 0 && !enhanced) {
        status = "no_enhanced_available";
      }

      return {
        status,
        enabled,
        videoId: currentVideoId,
        currentQuality,
        currentLabel:
          status === "upgraded"
            ? currentLabel || upgradedLabel || enhanced?.qualityLabel || "1080p Enhanced bitrate"
            : currentLabel,
        enhancedAvailable: Boolean(enhanced),
        enhancedLabel: enhanced?.qualityLabel || null,
        manualOverride
      };
    }

    function emitStatus(force = false) {
      const snapshot = buildStatus();
      const key = JSON.stringify(snapshot);
      if (force || key !== lastEmittedKey) {
        lastEmittedKey = key;
        onStatusChange(snapshot);
      }
      return snapshot;
    }

    function syncVideoContext() {
      const videoId = readVideoId();
      if (videoId && videoId !== currentVideoId) {
        currentVideoId = videoId;
        manualOverride = false;
        upgradedFormatId = null;
        upgradedLabel = null;
        pendingAutoReset = true;

        if (enabled && !isAdPlaying()) {
          resetPlayerToAuto();
        }
        return true;
      }
      return false;
    }

    function evaluateQuality({ reportedQuality = null, fromStateCode = null } = {}) {
      syncVideoContext();

      if (!enabled) {
        emitStatus();
        return { action: "disabled" };
      }

      if (isAdPlaying()) {
        emitStatus();
        return { action: "ad_playing" };
      }

      if (manualOverride) {
        emitStatus();
        return { action: "manual_override" };
      }

      if (pendingAutoReset) {
        const hadPriorLock = didLockQualityInSession;
        const { attempted, levels } = resetPlayerToAuto();

        // After clearing a prior video's 1080p lock, let ABR pick 1440p/4K before re-evaluating stale hd1080.
        if (
          attempted &&
          hadPriorLock &&
          (fromStateCode !== PLAYER_STATES.PLAYING || hasHigherThan1080p(levels))
        ) {
          emitStatus();
          return { action: "reset_to_auto" };
        }
      }

      const activeQuality = reportedQuality || readPlaybackQuality();
      if (activeQuality !== TARGET_QUALITY) {
        emitStatus();
        return { action: "monitoring" };
      }

      const qualityData = readAvailableQualityData();
      if (qualityData.length === 0) {
        emitStatus();
        return { action: "waiting_quality_data" };
      }

      const currentLabel = readPlaybackQualityLabel();
      const enhanced = findEnhanced1080pFormat(qualityData, currentLabel);
      if (!enhanced) {
        emitStatus();
        return { action: "no_enhanced_available" };
      }

      if (isAlreadyPlayingEnhanced(player, enhanced, upgradedFormatId)) {
        upgradedFormatId = String(enhanced.formatId);
        upgradedLabel = enhanced.qualityLabel || upgradedLabel;
        emitStatus();
        return { action: "already_upgraded", formatId: upgradedFormatId };
      }

      if (typeof player.setPlaybackQualityRange !== "function") {
        emitStatus();
        return { action: "unsupported_player_api" };
      }

      player.setPlaybackQualityRange(TARGET_QUALITY, TARGET_QUALITY, enhanced.formatId);
      upgradedFormatId = String(enhanced.formatId);
      upgradedLabel = enhanced.qualityLabel || "1080p Enhanced bitrate";
      didLockQualityInSession = true;

      emitStatus();
      return {
        action: "upgraded",
        formatId: upgradedFormatId,
        qualityLabel: upgradedLabel
      };
    }

    function handleVideoContextChange() {
      const changed = syncVideoContext();
      if (changed) {
        emitStatus();
      }
      return evaluateQuality();
    }

    function handlePlaybackQualityChange(newQuality) {
      return evaluateQuality({ reportedQuality: newQuality });
    }

    function handlePlayerStateChange(stateCode) {
      if (stateCode === PLAYER_STATES.UNSTARTED) {
        syncVideoContext();
        emitStatus();
        return { action: "unstarted" };
      }

      if (
        stateCode === PLAYER_STATES.PLAYING ||
        stateCode === PLAYER_STATES.BUFFERING ||
        stateCode === PLAYER_STATES.CUED
      ) {
        return evaluateQuality({ fromStateCode: stateCode });
      }

      emitStatus();
      return { action: "state_ignored" };
    }

    function handleManualQualitySelection({ isAuto = false, isEnhanced = false } = {}) {
      syncVideoContext();

      if (isAuto) {
        manualOverride = false;
        upgradedFormatId = null;
        upgradedLabel = null;
        didLockQualityInSession = false;
        emitStatus(true);
        return { action: "manual_auto_selected" };
      }

      if (isEnhanced) {
        manualOverride = false;
        const enhanced = findEnhanced1080pFormat(
          readAvailableQualityData(),
          readPlaybackQualityLabel()
        );
        if (enhanced) {
          upgradedFormatId = String(enhanced.formatId);
          upgradedLabel = enhanced.qualityLabel || upgradedLabel;
          didLockQualityInSession = true;
        }
        emitStatus(true);
        return { action: "manual_enhanced_selected" };
      }

      manualOverride = true;
      upgradedFormatId = null;
      upgradedLabel = null;
      didLockQualityInSession = false;
      emitStatus(true);
      return { action: "manual_override_set" };
    }

    function setEnabled(nextEnabled) {
      const normalized = Boolean(nextEnabled);
      if (enabled === normalized) {
        emitStatus();
        return;
      }

      enabled = normalized;
      if (enabled && !manualOverride) {
        evaluateQuality();
      } else {
        emitStatus(true);
      }
    }

    function resetToAuto() {
      syncVideoContext();
      manualOverride = false;
      upgradedFormatId = null;
      upgradedLabel = null;
      resetPlayerToAuto();
      emitStatus(true);
      return evaluateQuality();
    }

    function getStatus() {
      return buildStatus();
    }

    return {
      handleVideoContextChange,
      handlePlaybackQualityChange,
      handlePlayerStateChange,
      handleManualQualitySelection,
      setEnabled,
      resetToAuto,
      getStatus
    };
  }

  const api = {
    TARGET_QUALITY,
    AUTO_QUALITY,
    PLAYER_STATES,
    extractFpsSuffix,
    isEnhanced1080pFormat,
    findEnhanced1080pFormat,
    isAlreadyPlayingEnhanced,
    createQualityController
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.YTEnhancedBitrateEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
