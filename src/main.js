import "./style.css";
import { FFmpeg } from "@ffmpeg/ffmpeg";
import classWorkerURL from "@ffmpeg/ffmpeg/worker?url";
import coreURL from "@ffmpeg/core?url";
import wasmURL from "@ffmpeg/core/wasm?url";

const minClipDuration = 0.2;
const defaultFps = 12;
const defaultTimelineStart = 0;
const defaultTimelineEnd = 10;
const defaultZoom = 48;
const defaultNewClipDuration = 2;
const defaultStageWidth = 960;
const defaultStageHeight = 540;

const stageCanvas = document.getElementById("stageCanvas");
const stageCtx = stageCanvas.getContext("2d");

const fileInput = document.getElementById("fileInput");
const timelineFileInput = document.getElementById("timelineFileInput");
const timelineImportBtn = document.getElementById("timelineImportBtn");
const dropzone = document.getElementById("dropzone");
const assetList = document.getElementById("assetList");
const statusText = document.getElementById("statusText");

const fpsInput = document.getElementById("fpsInput");
const timelineStartInput = document.getElementById("timelineStartInput");
const timelineEndInput = document.getElementById("timelineEndInput");
const zoomInput = document.getElementById("zoomInput");
const newClipDurationInput = document.getElementById("newClipDurationInput");
const qualityInput = document.getElementById("qualityInput");
const stageWidthInput = document.getElementById("stageWidthInput");
const stageHeightInput = document.getElementById("stageHeightInput");
const stageAutoInput = document.getElementById("stageAutoInput");
const playBtn = document.getElementById("playBtn");
const exportBtn = document.getElementById("exportBtn");

const activeTimeLabel = document.getElementById("activeTimeLabel");
const selectedClipLabel = document.getElementById("selectedClipLabel");
const deleteClipBtn = document.getElementById("deleteClipBtn");
const resetTransformBtn = document.getElementById("resetTransformBtn");
const clipStartInput = document.getElementById("clipStartInput");
const clipEndInput = document.getElementById("clipEndInput");
const clipDurationInput = document.getElementById("clipDurationInput");

const xInput = document.getElementById("xInput");
const yInput = document.getElementById("yInput");
const scaleInput = document.getElementById("scaleInput");
const rotationInput = document.getElementById("rotationInput");
const opacityInput = document.getElementById("opacityInput");

const xValue = document.getElementById("xValue");
const yValue = document.getElementById("yValue");
const scaleValue = document.getElementById("scaleValue");
const rotationValue = document.getElementById("rotationValue");
const opacityValue = document.getElementById("opacityValue");

const timelineScroll = document.getElementById("timelineScroll");
const timelineCanvas = document.getElementById("timelineCanvas");
const timeRuler = document.getElementById("timeRuler");
const trackArea = document.getElementById("trackArea");
const rangeHighlight = document.getElementById("rangeHighlight");
const startHandle = document.getElementById("startHandle");
const endHandle = document.getElementById("endHandle");
const clipLayer = document.getElementById("clipLayer");
const playhead = document.getElementById("playhead");

const exportCanvas = document.createElement("canvas");
const exportCtx = exportCanvas.getContext("2d", { alpha: true });

const state = {
  assets: [],
  clips: [],
  selectedClipId: null,
  currentTime: 0,
  timelineStart: defaultTimelineStart,
  timelineEnd: defaultTimelineEnd,
  fps: defaultFps,
  zoom: defaultZoom,
  newClipDuration: defaultNewClipDuration,
  quality: 80,
  stageWidth: defaultStageWidth,
  stageHeight: defaultStageHeight,
  stageAuto: true,
  isPlaying: false,
  playbackRaf: null,
  playbackLastTs: 0,
  clipCounter: 0,
  stageDrag: {
    active: false,
    pointerId: null,
    clipId: null,
    lastX: 0,
    lastY: 0,
  },
  timelineDrag: {
    active: false,
    pointerId: null,
    mode: null,
    clipId: null,
    startX: 0,
    originStart: 0,
    originEnd: 0,
    originValue: 0,
    trailingClips: [],
  },
};

let ffmpeg = null;
let ffmpegLoadingPromise = null;
let pendingTimelineImportTime = null;

function setStatus(message, isError = false) {
  statusText.textContent = message;
  statusText.classList.toggle("error", isError);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function roundTime(value) {
  return Math.round(value * 1000) / 1000;
}

function safeNumber(rawValue, fallback) {
  const parsed = Number(rawValue);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clampStageDimension(value, fallback) {
  return clamp(Math.round(safeNumber(value, fallback)), 1, 8192);
}

function createId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function withTimeout(promise, timeoutMs, errorMessage) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(errorMessage));
    }, timeoutMs);

    promise
      .then((result) => {
        clearTimeout(timeout);
        resolve(result);
      })
      .catch((error) => {
        clearTimeout(timeout);
        reject(error);
      });
  });
}

function formatSeconds(seconds, decimals = 2) {
  return `${seconds.toFixed(decimals)}s`;
}

function formatClock(seconds) {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function timeToPx(time) {
  return time * state.zoom;
}

function pxToTime(px) {
  return px / state.zoom;
}

function getAssetById(id) {
  return state.assets.find((asset) => asset.id === id) ?? null;
}

function getAssetByName(name) {
  return state.assets.find((asset) => asset.name === name) ?? null;
}

function getClipById(id) {
  return state.clips.find((clip) => clip.id === id) ?? null;
}

function getSelectedClip() {
  if (!state.selectedClipId) return null;
  return getClipById(state.selectedClipId);
}

function getClipAsset(clip) {
  if (!clip) return null;
  return getAssetById(clip.assetId);
}

function getSortedClips(excludeClipId = null) {
  return state.clips
    .filter((clip) => clip.id !== excludeClipId)
    .sort((a, b) => a.start - b.start || a.createdOrder - b.createdOrder);
}

function findClipNeighbors(clipId) {
  const clip = getClipById(clipId);
  if (!clip) {
    return { previousClip: null, nextClip: null };
  }

  const otherClips = getSortedClips(clipId);
  let previousClip = null;
  let nextClip = null;

  for (const otherClip of otherClips) {
    if (otherClip.end <= clip.start) {
      previousClip = otherClip;
      continue;
    }

    if (otherClip.start >= clip.end) {
      nextClip = otherClip;
      break;
    }
  }

  return { previousClip, nextClip };
}

function getAvailableStartRanges(duration, excludeClipId = null) {
  const otherClips = getSortedClips(excludeClipId);
  const ranges = [];
  let cursor = 0;

  for (const clip of otherClips) {
    const gapEnd = clip.start;
    const maxStart = gapEnd - duration;

    if (maxStart >= cursor) {
      ranges.push({ minStart: cursor, maxStart });
    }

    cursor = Math.max(cursor, clip.end);
  }

  ranges.push({ minStart: cursor, maxStart: Number.POSITIVE_INFINITY });
  return ranges;
}

function getTrailingClipsSnapshot(boundaryTime, excludeClipId = null) {
  return getSortedClips(excludeClipId)
    .filter((clip) => clip.start >= boundaryTime)
    .map((clip) => ({
      id: clip.id,
      start: clip.start,
      end: clip.end,
    }));
}

function applyTrailingClipShiftFromSnapshot(snapshot, deltaTime) {
  if (deltaTime <= 0) return;

  snapshot.forEach((item) => {
    const clip = getClipById(item.id);
    if (!clip) return;
    clip.start = roundTime(item.start + deltaTime);
    clip.end = roundTime(item.end + deltaTime);
  });
}

function getTrailingShiftDelta(nextBoundary, nextEnd) {
  if (!Number.isFinite(nextBoundary)) return 0;
  return Math.max(0, roundTime(nextEnd - nextBoundary));
}

function shiftTrailingClips(boundaryTime, deltaTime, excludeClipId = null) {
  if (deltaTime <= 0) return;

  getSortedClips(excludeClipId)
    .filter((clip) => clip.start >= boundaryTime)
    .forEach((clip) => {
      clip.start = roundTime(clip.start + deltaTime);
      clip.end = roundTime(clip.end + deltaTime);
    });
}

function resolveNonOverlappingStart(startTime, duration, direction = 1, excludeClipId = null) {
  const proposedStart = Math.max(0, startTime);
  const ranges = getAvailableStartRanges(duration, excludeClipId);

  if (direction < 0) {
    for (let index = ranges.length - 1; index >= 0; index -= 1) {
      const range = ranges[index];

      if (proposedStart > range.maxStart) {
        return roundTime(range.maxStart);
      }

      if (proposedStart >= range.minStart) {
        return roundTime(Math.min(proposedStart, range.maxStart));
      }
    }

    return roundTime(ranges[0]?.minStart ?? 0);
  }

  for (const range of ranges) {
    if (proposedStart < range.minStart) {
      return roundTime(range.minStart);
    }

    if (proposedStart <= range.maxStart) {
      return roundTime(proposedStart);
    }
  }

  return roundTime(ranges[ranges.length - 1]?.minStart ?? proposedStart);
}

function getTimelineMaxSeconds() {
  const maxClipEnd = state.clips.reduce((max, clip) => Math.max(max, clip.end), 0);
  return Math.max(state.timelineEnd + 5, maxClipEnd + 5, 20);
}

function getRulerStep() {
  const targetSeconds = 90 / state.zoom;
  const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  for (const step of candidates) {
    if (step >= targetSeconds) return step;
  }
  return candidates[candidates.length - 1];
}

function getStageReferenceAsset() {
  if (!state.assets.length) return null;

  return state.assets.reduce((largest, asset) => {
    if (!largest) return asset;
    return asset.width * asset.height > largest.width * largest.height ? asset : largest;
  }, null);
}

function createDefaultTransform(asset) {
  return {
    x: stageCanvas.width / 2,
    y: stageCanvas.height / 2,
    scale: 1,
    rotation: 0,
    opacity: 1,
  };
}

function updateTransformBounds() {
  xInput.min = String(-stageCanvas.width);
  xInput.max = String(stageCanvas.width * 2);
  yInput.min = String(-stageCanvas.height);
  yInput.max = String(stageCanvas.height * 2);
}

function applyStageSize(nextWidth, nextHeight) {
  const width = clampStageDimension(nextWidth, state.stageWidth);
  const height = clampStageDimension(nextHeight, state.stageHeight);
  const previousWidth = stageCanvas.width;
  const previousHeight = stageCanvas.height;

  state.stageWidth = width;
  state.stageHeight = height;

  if (previousWidth === width && previousHeight === height) {
    updateTransformBounds();
    return;
  }

  stageCanvas.width = width;
  stageCanvas.height = height;

  const deltaX = (width - previousWidth) / 2;
  const deltaY = (height - previousHeight) / 2;

  state.clips.forEach((clip) => {
    if (!clip.transform) return;
    clip.transform.x = roundTime(clip.transform.x + deltaX);
    clip.transform.y = roundTime(clip.transform.y + deltaY);
  });

  updateTransformBounds();
}

function recalculateStageSize() {
  if (state.stageAuto) {
    const referenceAsset = getStageReferenceAsset();
    applyStageSize(referenceAsset?.width ?? defaultStageWidth, referenceAsset?.height ?? defaultStageHeight);
    return;
  }

  applyStageSize(state.stageWidth, state.stageHeight);
}

function applyManualStageSize() {
  state.stageAuto = false;
  applyStageSize(stageWidthInput.value, stageHeightInput.value);
  syncTopInputs();
  updateTransformInspector();
  renderStage();
}

function getActiveClipAt(time) {
  let candidate = null;
  for (const clip of state.clips) {
    if (time >= clip.start && time < clip.end) {
      if (!candidate || clip.start > candidate.start || (clip.start === candidate.start && clip.createdOrder > candidate.createdOrder)) {
        candidate = clip;
      }
    }
  }
  return candidate;
}

function drawCheckerboard(ctx, width, height, cellSize = 24) {
  ctx.save();
  ctx.fillStyle = "#f3f3f3";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#e8e8e8";
  for (let y = 0; y < height; y += cellSize) {
    for (let x = (y / cellSize) % 2 === 0 ? 0 : cellSize; x < width; x += cellSize * 2) {
      ctx.fillRect(x, y, cellSize, cellSize);
    }
  }
  ctx.restore();
}

function drawClipToContext(ctx, clip) {
  const asset = getClipAsset(clip);
  if (!asset || !clip.transform) return;

  const { x, y, scale, rotation, opacity } = clip.transform;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.globalAlpha = opacity;
  ctx.scale(scale, scale);
  ctx.drawImage(asset.image, -asset.width / 2, -asset.height / 2, asset.width, asset.height);
  ctx.restore();
}

function drawSceneAtTime(ctx, time, withBackground = false) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  if (withBackground) {
    drawCheckerboard(ctx, width, height);
  }

  const activeClip = getActiveClipAt(time);
  if (activeClip) {
    drawClipToContext(ctx, activeClip);
  }

  if (!withBackground || activeClip) return;

  ctx.save();
  ctx.fillStyle = "rgba(31, 41, 51, 0.65)";
  ctx.font = "700 22px Manrope";
  ctx.textAlign = "center";
  ctx.fillText("V tomhle čase není žádný klip", stageCanvas.width / 2, stageCanvas.height / 2);
  ctx.restore();
}

function renderStage() {
  drawSceneAtTime(stageCtx, state.currentTime, true);
}

function updateSelectedClipLabel() {
  const clip = getSelectedClip();
  if (!clip) {
    selectedClipLabel.textContent = "Klip: žádný";
    return;
  }

  const asset = getClipAsset(clip);
  const name = asset ? asset.name : "Neznámý asset";
  selectedClipLabel.textContent = `Klip: ${name} (${formatSeconds(clip.start, 2)} - ${formatSeconds(clip.end, 2)})`;
}

function updateTransformInspector() {
  const clip = getSelectedClip();
  const enabled = Boolean(clip && clip.transform);

  [clipStartInput, clipEndInput, clipDurationInput, xInput, yInput, scaleInput, rotationInput, opacityInput, resetTransformBtn, deleteClipBtn].forEach((el) => {
    el.disabled = !enabled;
  });

  if (!enabled) {
    clipStartInput.value = "";
    clipEndInput.value = "";
    clipDurationInput.value = "";
    xValue.textContent = "-";
    yValue.textContent = "-";
    scaleValue.textContent = "-";
    rotationValue.textContent = "-";
    opacityValue.textContent = "-";
    return;
  }

  clipStartInput.value = clip.start.toFixed(2);
  clipEndInput.value = clip.end.toFixed(2);
  clipDurationInput.value = (clip.end - clip.start).toFixed(2);
  xInput.value = String(Math.round(clip.transform.x));
  yInput.value = String(Math.round(clip.transform.y));
  scaleInput.value = String(clip.transform.scale);
  rotationInput.value = String(clip.transform.rotation);
  opacityInput.value = String(clip.transform.opacity);

  xValue.textContent = `${Math.round(clip.transform.x)}px`;
  yValue.textContent = `${Math.round(clip.transform.y)}px`;
  scaleValue.textContent = clip.transform.scale.toFixed(2);
  rotationValue.textContent = `${Math.round(clip.transform.rotation)}deg`;
  opacityValue.textContent = clip.transform.opacity.toFixed(2);
}

function applySelectedClipTimingFromInputs(mode) {
  const clip = getSelectedClip();
  if (!clip) return;

  const { previousClip, nextClip } = findClipNeighbors(clip.id);
  const minStart = previousClip ? previousClip.end : 0;
  const originalEnd = clip.end;
  const canPushRight = mode === "end" || mode === "duration";
  const maxEnd = canPushRight ? Number.POSITIVE_INFINITY : nextClip ? nextClip.start : Number.POSITIVE_INFINITY;

  if (mode === "start") {
    const nextStart = roundTime(clamp(safeNumber(clipStartInput.value, clip.start), minStart, clip.end - minClipDuration));
    clip.start = nextStart;
  }

  if (mode === "end") {
    const nextEnd = roundTime(clamp(safeNumber(clipEndInput.value, clip.end), clip.start + minClipDuration, maxEnd));
    clip.end = nextEnd;
  }

  if (mode === "duration") {
    const nextDuration = clamp(safeNumber(clipDurationInput.value, clip.end - clip.start), minClipDuration, 36000);
    clip.end = roundTime(clamp(clip.start + nextDuration, clip.start + minClipDuration, maxEnd));
  }

  const trailingBoundary = nextClip ? nextClip.start : Number.POSITIVE_INFINITY;
  shiftTrailingClips(originalEnd, getTrailingShiftDelta(trailingBoundary, clip.end), clip.id);

  const maxClipEnd = state.clips.reduce((max, item) => Math.max(max, item.end), 0);
  if (state.timelineEnd < maxClipEnd) {
    state.timelineEnd = maxClipEnd;
    syncTopInputs();
  }

  renderTimeline();
  updateTransformInspector();
  renderStage();
}

function syncTopInputs() {
  fpsInput.value = String(state.fps);
  timelineStartInput.value = state.timelineStart.toFixed(2);
  timelineEndInput.value = state.timelineEnd.toFixed(2);
  zoomInput.value = String(state.zoom);
  newClipDurationInput.value = state.newClipDuration.toFixed(1);
  qualityInput.value = String(state.quality);
  stageWidthInput.value = String(state.stageWidth);
  stageHeightInput.value = String(state.stageHeight);
  stageAutoInput.checked = state.stageAuto;
}

function ensureCurrentTimeVisible() {
  const targetX = timeToPx(state.currentTime);
  const visibleLeft = timelineScroll.scrollLeft;
  const visibleRight = visibleLeft + timelineScroll.clientWidth;
  const padding = 96;

  if (targetX < visibleLeft + padding) {
    timelineScroll.scrollLeft = Math.max(0, targetX - padding);
  } else if (targetX > visibleRight - padding) {
    timelineScroll.scrollLeft = Math.max(0, targetX - timelineScroll.clientWidth + padding);
  }
}

function updateTimelineOverlays() {
  const startX = timeToPx(state.timelineStart);
  const endX = timeToPx(state.timelineEnd);
  const playheadX = timeToPx(state.currentTime);

  rangeHighlight.style.left = `${startX}px`;
  rangeHighlight.style.width = `${Math.max(0, endX - startX)}px`;

  startHandle.style.left = `${startX}px`;
  startHandle.setAttribute("data-label", `Start ${formatSeconds(state.timelineStart, 1)}`);

  endHandle.style.left = `${endX}px`;
  endHandle.setAttribute("data-label", `End ${formatSeconds(state.timelineEnd, 1)}`);

  playhead.style.left = `${playheadX}px`;

  activeTimeLabel.textContent = formatSeconds(state.currentTime, 2);
  updateSelectedClipLabel();

  for (const clipElement of clipLayer.querySelectorAll(".clip-block")) {
    clipElement.classList.toggle("selected", clipElement.dataset.clipId === state.selectedClipId);
  }
}

function renderTimeline() {
  const maxSeconds = getTimelineMaxSeconds();
  const widthPx = Math.max(920, Math.ceil(timeToPx(maxSeconds) + 120));
  timelineCanvas.style.width = `${widthPx}px`;

  const step = getRulerStep();
  const majorEvery = step < 1 ? 10 : step < 10 ? 5 : step < 60 ? 3 : 1;

  timeRuler.innerHTML = "";
  let index = 0;
  for (let t = 0; t <= maxSeconds + 0.0001; t += step) {
    const mark = document.createElement("div");
    const isMajor = index % majorEvery === 0;
    mark.className = `ruler-mark${isMajor ? " major" : ""}`;
    mark.style.left = `${timeToPx(t)}px`;

    if (isMajor) {
      const label = document.createElement("span");
      label.textContent = formatClock(t);
      mark.appendChild(label);
    }

    timeRuler.appendChild(mark);
    index += 1;
  }

  clipLayer.innerHTML = "";
  const sortedClips = [...state.clips].sort((a, b) => a.start - b.start || a.createdOrder - b.createdOrder);

  for (const clip of sortedClips) {
    const asset = getClipAsset(clip);
    if (!asset) continue;

    const clipEl = document.createElement("div");
    clipEl.className = "clip-block";
    clipEl.dataset.clipId = clip.id;
    clipEl.style.left = `${timeToPx(clip.start)}px`;
    clipEl.style.width = `${Math.max(30, timeToPx(clip.end - clip.start))}px`;

    const leftHandle = document.createElement("div");
    leftHandle.className = "clip-handle left-handle";

    const rightHandle = document.createElement("div");
    rightHandle.className = "clip-handle right-handle";

    const content = document.createElement("div");
    content.className = "clip-content";

    const thumb = document.createElement("div");
    thumb.className = "clip-thumb";
    const thumbImg = document.createElement("img");
    thumbImg.src = asset.url;
    thumbImg.alt = asset.name;
    thumb.appendChild(thumbImg);

    const textWrap = document.createElement("div");
    const title = document.createElement("p");
    title.className = "clip-title";
    title.textContent = asset.name;

    const time = document.createElement("p");
    time.className = "clip-time";
    time.textContent = `${formatSeconds(clip.start, 2)} - ${formatSeconds(clip.end, 2)}`;

    textWrap.appendChild(title);
    textWrap.appendChild(time);

    content.appendChild(thumb);
    content.appendChild(textWrap);

    clipEl.appendChild(leftHandle);
    clipEl.appendChild(content);
    clipEl.appendChild(rightHandle);

    clipEl.addEventListener("click", (event) => {
      event.stopPropagation();
      selectClip(clip.id, false);
    });

    clipEl.addEventListener("pointerdown", onClipPointerDown);

    clipLayer.appendChild(clipEl);
  }

  updateTimelineOverlays();
}

function setCurrentTime(nextTime, ensureVisible = true) {
  const maxSeconds = getTimelineMaxSeconds();
  state.currentTime = clamp(roundTime(nextTime), 0, maxSeconds);
  updateTimelineOverlays();
  renderStage();
  if (ensureVisible) ensureCurrentTimeVisible();
}

function selectClip(clipId, jumpToClip = true) {
  state.selectedClipId = clipId;
  const clip = getSelectedClip();
  if (!clip) {
    updateTransformInspector();
    updateTimelineOverlays();
    return;
  }

  if (jumpToClip) {
    setCurrentTime(clip.start);
  } else {
    updateTimelineOverlays();
  }

  updateTransformInspector();
}

function insertClip(assetId, startTime) {
  const asset = getAssetById(assetId);
  if (!asset) return null;

  const duration = clamp(state.newClipDuration, minClipDuration, 36000);
  const clipStart = resolveNonOverlappingStart(startTime, duration);
  const clipEnd = roundTime(clipStart + duration);

  const clip = {
    id: createId(),
    createdOrder: ++state.clipCounter,
    assetId,
    start: clipStart,
    end: clipEnd,
    transform: createDefaultTransform(asset),
  };

  state.clips.push(clip);
  if (state.timelineEnd < clip.end) {
    state.timelineEnd = clip.end;
  }

  return clip;
}

function createClipFromAsset(assetId, startTime) {
  const asset = getAssetById(assetId);
  if (!asset) return;

  const clip = insertClip(assetId, startTime);
  if (!clip) return;
  state.selectedClipId = clip.id;

  setStatus(`Nový klip: ${asset.name}, ${formatSeconds(clip.start, 2)} - ${formatSeconds(clip.end, 2)}.`);
  syncTopInputs();
  renderTimeline();
  setCurrentTime(clip.start);
  updateTransformInspector();
}

function deleteSelectedClip() {
  const selectedClip = getSelectedClip();
  if (!selectedClip) return;

  state.clips = state.clips.filter((clip) => clip.id !== selectedClip.id);
  state.selectedClipId = null;
  recalculateStageSize();
  syncTopInputs();
  setStatus("Klip byl smazán.");
  renderTimeline();
  updateTransformInspector();
  renderStage();
}

function resetSelectedTransform() {
  const clip = getSelectedClip();
  const asset = getClipAsset(clip);
  if (!clip || !asset) return;

  clip.transform = createDefaultTransform(asset);
  updateTransformInspector();
  renderStage();
}

function renderAssets() {
  assetList.innerHTML = "";

  if (!state.assets.length) {
    assetList.innerHTML = '<p class="asset-empty">Žádné assety. Nahraj aspoň jeden obrázek.</p>';
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const asset of state.assets) {
    const card = document.createElement("article");
    card.className = "asset-card";
    card.draggable = true;

    const img = document.createElement("img");
    img.src = asset.url;
    img.alt = asset.name;

    const meta = document.createElement("div");
    meta.className = "asset-meta";

    const name = document.createElement("p");
    name.className = "asset-name";
    name.textContent = asset.name;

    const size = document.createElement("p");
    size.className = "asset-size";
    size.textContent = `${asset.width}x${asset.height}`;

    meta.appendChild(name);
    meta.appendChild(size);

    card.appendChild(img);
    card.appendChild(meta);

    card.addEventListener("dragstart", (event) => {
      event.dataTransfer?.setData("text/asset-id", asset.id);
      event.dataTransfer.effectAllowed = "copy";
    });

    card.addEventListener("click", () => {
      createClipFromAsset(asset.id, state.currentTime);
    });

    fragment.appendChild(card);
  }

  assetList.appendChild(fragment);
}

function revokeAssetUrl(asset) {
  if (asset?.url) {
    URL.revokeObjectURL(asset.url);
  }
}

async function imageFromFile(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();

    return {
      id: createId(),
      name: file.name,
      url,
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function replaceAssetContent(targetAsset, nextAsset) {
  revokeAssetUrl(targetAsset);
  targetAsset.url = nextAsset.url;
  targetAsset.image = nextAsset.image;
  targetAsset.width = nextAsset.width;
  targetAsset.height = nextAsset.height;
  return targetAsset;
}

async function addFiles(fileList, { createAtTime = null } = {}) {
  const files = Array.from(fileList).filter((file) => file.type.startsWith("image/"));
  if (!files.length) {
    setStatus("Vyber obrázky (PNG/JPG/WebP/...).", true);
    return;
  }

  setStatus("Nahrávám obrázky...");

  try {
    const createdAssets = [];
    let replacedCount = 0;
    for (const file of files) {
      const nextAsset = await imageFromFile(file);
      const existingAsset = getAssetByName(nextAsset.name);

      if (existingAsset) {
        createdAssets.push(replaceAssetContent(existingAsset, nextAsset));
        replacedCount += 1;
        continue;
      }

      state.assets.push(nextAsset);
      createdAssets.push(nextAsset);
    }

    recalculateStageSize();
    syncTopInputs();

    let firstClip = null;
    let lastClip = null;
    if (createAtTime !== null) {
      createdAssets.forEach((asset, index) => {
        const clip = insertClip(asset.id, createAtTime + index * state.newClipDuration);
        if (!firstClip) {
          firstClip = clip;
        }
        lastClip = clip;
      });
    }

    renderAssets();
    if (firstClip && lastClip) {
      state.selectedClipId = lastClip.id;
      syncTopInputs();
      renderTimeline();
      setCurrentTime(firstClip.start);
      updateTransformInspector();
      setStatus(`Nahráno a vloženo ${createdAssets.length} klipů přímo na timeline.${replacedCount ? ` Aktualizováno assetů: ${replacedCount}.` : ""}`);
    } else {
      setStatus(
        replacedCount
          ? `Nahráno: ${files.length} obrázků. Aktualizováno assetů: ${replacedCount}.`
          : `Nahráno: ${files.length} obrázků.`
      );
      renderTimeline();
      renderStage();
      updateTransformInspector();
    }
  } catch (error) {
    console.error(error);
    setStatus("Některý soubor se nepodařilo načíst.", true);
  } finally {
    fileInput.value = "";
    timelineFileInput.value = "";
  }
}

function openTimelineImportPicker(insertAtTime = state.currentTime) {
  pendingTimelineImportTime = roundTime(Math.max(0, insertAtTime));
  timelineFileInput.click();
}

function updateSelectedTransformFromInputs() {
  const clip = getSelectedClip();
  if (!clip?.transform) return;

  clip.transform.x = Number(xInput.value);
  clip.transform.y = Number(yInput.value);
  clip.transform.scale = Number(scaleInput.value);
  clip.transform.rotation = Number(rotationInput.value);
  clip.transform.opacity = Number(opacityInput.value);

  updateTransformInspector();
  renderStage();
}

function getCanvasPoint(event) {
  const rect = stageCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) * stageCanvas.width) / rect.width,
    y: ((event.clientY - rect.top) * stageCanvas.height) / rect.height,
  };
}

function hitTestClipAtPoint(clip, px, py) {
  const asset = getClipAsset(clip);
  if (!asset || !clip.transform) return false;

  const { x, y, scale, rotation } = clip.transform;
  const dx = px - x;
  const dy = py - y;
  const rad = (-rotation * Math.PI) / 180;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  const halfW = (asset.width * scale) / 2;
  const halfH = (asset.height * scale) / 2;

  return rx >= -halfW && rx <= halfW && ry >= -halfH && ry <= halfH;
}

function onStagePointerDown(event) {
  const activeClip = getActiveClipAt(state.currentTime);
  if (!activeClip) return;

  const point = getCanvasPoint(event);
  if (!hitTestClipAtPoint(activeClip, point.x, point.y)) return;

  state.selectedClipId = activeClip.id;
  updateTransformInspector();
  updateTimelineOverlays();

  state.stageDrag.active = true;
  state.stageDrag.pointerId = event.pointerId;
  state.stageDrag.clipId = activeClip.id;
  state.stageDrag.lastX = point.x;
  state.stageDrag.lastY = point.y;

  stageCanvas.classList.add("grabbing");
  stageCanvas.setPointerCapture(event.pointerId);
}

function onStagePointerMove(event) {
  if (!state.stageDrag.active || state.stageDrag.pointerId !== event.pointerId) return;

  const clip = getClipById(state.stageDrag.clipId);
  if (!clip?.transform) return;

  const point = getCanvasPoint(event);
  const dx = point.x - state.stageDrag.lastX;
  const dy = point.y - state.stageDrag.lastY;

  state.stageDrag.lastX = point.x;
  state.stageDrag.lastY = point.y;

  clip.transform.x = clamp(clip.transform.x + dx, -stageCanvas.width, stageCanvas.width * 2);
  clip.transform.y = clamp(clip.transform.y + dy, -stageCanvas.height, stageCanvas.height * 2);

  updateTransformInspector();
  renderStage();
}

function onStagePointerUp(event) {
  if (!state.stageDrag.active || state.stageDrag.pointerId !== event.pointerId) return;

  state.stageDrag.active = false;
  state.stageDrag.pointerId = null;
  state.stageDrag.clipId = null;
  stageCanvas.classList.remove("grabbing");
  stageCanvas.releasePointerCapture(event.pointerId);
}

function beginTimelineDrag(mode, event, payload) {
  state.timelineDrag.active = true;
  state.timelineDrag.mode = mode;
  state.timelineDrag.pointerId = event.pointerId;
  state.timelineDrag.startX = event.clientX;
  state.timelineDrag.clipId = payload.clipId ?? null;
  state.timelineDrag.originStart = payload.originStart ?? 0;
  state.timelineDrag.originEnd = payload.originEnd ?? 0;
  state.timelineDrag.originValue = payload.originValue ?? 0;
  state.timelineDrag.trailingClips = payload.trailingClips ?? [];

  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", onTimelinePointerMove);
  window.addEventListener("pointerup", onTimelinePointerUp);
  window.addEventListener("pointercancel", onTimelinePointerUp);
}

function onClipPointerDown(event) {
  const clipElement = event.currentTarget;
  const clipId = clipElement.dataset.clipId;
  const clip = getClipById(clipId);
  if (!clip) return;

  state.selectedClipId = clipId;
  updateTransformInspector();
  updateTimelineOverlays();

  const leftHandle = event.target.closest(".left-handle");
  const rightHandle = event.target.closest(".right-handle");
  const mode = leftHandle ? "resize-left" : rightHandle ? "resize-right" : "move-clip";

  beginTimelineDrag(mode, event, {
    clipId,
    originStart: clip.start,
    originEnd: clip.end,
    trailingClips: mode === "resize-right" ? getTrailingClipsSnapshot(clip.end, clip.id) : [],
  });

  event.preventDefault();
  event.stopPropagation();
}

function onTimelinePointerMove(event) {
  if (!state.timelineDrag.active || state.timelineDrag.pointerId !== event.pointerId) return;

  const deltaTime = (event.clientX - state.timelineDrag.startX) / state.zoom;
  const drag = state.timelineDrag;

  if (drag.mode === "move-start-marker") {
    state.timelineStart = roundTime(clamp(drag.originValue + deltaTime, 0, state.timelineEnd - minClipDuration));
    if (state.currentTime < state.timelineStart) {
      state.currentTime = state.timelineStart;
    }
    syncTopInputs();
    renderTimeline();
    renderStage();
    return;
  }

  if (drag.mode === "move-end-marker") {
    state.timelineEnd = roundTime(Math.max(state.timelineStart + minClipDuration, drag.originValue + deltaTime));
    if (state.currentTime > state.timelineEnd) {
      state.currentTime = state.timelineEnd;
    }
    syncTopInputs();
    renderTimeline();
    renderStage();
    return;
  }

  const clip = getClipById(drag.clipId);
  if (!clip) return;

  if (drag.mode === "move-clip") {
    const duration = drag.originEnd - drag.originStart;
    const proposedStart = Math.max(0, drag.originStart + deltaTime);
    const direction = Math.sign(deltaTime) || 1;
    const resolvedStart = resolveNonOverlappingStart(proposedStart, duration, direction, clip.id);
    clip.start = resolvedStart;
    clip.end = roundTime(resolvedStart + duration);
  }

  if (drag.mode === "resize-left") {
    const { previousClip } = findClipNeighbors(clip.id);
    const minStart = previousClip ? previousClip.end : 0;
    clip.start = roundTime(clamp(drag.originStart + deltaTime, minStart, clip.end - minClipDuration));
  }

  if (drag.mode === "resize-right") {
    clip.end = roundTime(Math.max(clip.start + minClipDuration, drag.originEnd + deltaTime));
    const trailingBoundary = drag.trailingClips[0]?.start ?? Number.POSITIVE_INFINITY;
    applyTrailingClipShiftFromSnapshot(drag.trailingClips, getTrailingShiftDelta(trailingBoundary, clip.end));
  }

  const maxClipEnd = state.clips.reduce((max, item) => Math.max(max, item.end), 0);
  if (state.timelineEnd < maxClipEnd) {
    state.timelineEnd = maxClipEnd;
    syncTopInputs();
  }

  renderTimeline();
  updateTransformInspector();
  renderStage();
}

function onTimelinePointerUp(event) {
  if (!state.timelineDrag.active || state.timelineDrag.pointerId !== event.pointerId) return;

  state.timelineDrag.active = false;
  state.timelineDrag.pointerId = null;
  state.timelineDrag.mode = null;
  state.timelineDrag.clipId = null;
  state.timelineDrag.trailingClips = [];

  document.body.style.userSelect = "";
  window.removeEventListener("pointermove", onTimelinePointerMove);
  window.removeEventListener("pointerup", onTimelinePointerUp);
  window.removeEventListener("pointercancel", onTimelinePointerUp);
}

function trackTimeFromPointer(event) {
  const rect = trackArea.getBoundingClientRect();
  const x = clamp(event.clientX - rect.left, 0, rect.width);
  return pxToTime(x);
}

function onTrackClick(event) {
  if (state.timelineDrag.active) return;
  setCurrentTime(trackTimeFromPointer(event));
}

function onTrackDoubleClick(event) {
  if (state.timelineDrag.active) return;
  const insertAtTime = trackTimeFromPointer(event);
  setCurrentTime(insertAtTime);
  openTimelineImportPicker(insertAtTime);
}

function extractClipboardImageFiles(event) {
  const items = Array.from(event.clipboardData?.items ?? []);

  return items
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter(Boolean);
}

function onDocumentPaste(event) {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;

  const files = extractClipboardImageFiles(event);
  if (!files.length) return;

  event.preventDefault();
  addFiles(files, { createAtTime: state.currentTime });
}

function parseAndApplyRangeInputs() {
  let start = Math.max(0, safeNumber(timelineStartInput.value, state.timelineStart));
  let end = Math.max(0, safeNumber(timelineEndInput.value, state.timelineEnd));

  if (end <= start) {
    end = start + minClipDuration;
  }

  state.timelineStart = roundTime(start);
  state.timelineEnd = roundTime(end);

  if (state.currentTime < state.timelineStart) {
    state.currentTime = state.timelineStart;
  }
  if (state.currentTime > state.timelineEnd) {
    state.currentTime = state.timelineEnd;
  }

  syncTopInputs();
  renderTimeline();
  renderStage();
}

function startPlayback() {
  if (state.isPlaying) return;

  const span = state.timelineEnd - state.timelineStart;
  if (span <= 0) {
    setStatus("Rozsah Start/End je neplatný.", true);
    return;
  }

  if (state.currentTime < state.timelineStart || state.currentTime > state.timelineEnd) {
    state.currentTime = state.timelineStart;
  }

  state.isPlaying = true;
  state.playbackLastTs = 0;
  playBtn.textContent = "Stop";
  state.playbackRaf = requestAnimationFrame(onPlaybackFrame);
}

function stopPlayback() {
  state.isPlaying = false;
  playBtn.textContent = "Play";

  if (state.playbackRaf) {
    cancelAnimationFrame(state.playbackRaf);
    state.playbackRaf = null;
  }
}

function onPlaybackFrame(timestamp) {
  if (!state.isPlaying) return;

  if (!state.playbackLastTs) {
    state.playbackLastTs = timestamp;
  }

  const deltaSeconds = (timestamp - state.playbackLastTs) / 1000;
  state.playbackLastTs = timestamp;

  const range = state.timelineEnd - state.timelineStart;
  let nextTime = state.currentTime + deltaSeconds;

  if (range > 0 && nextTime > state.timelineEnd) {
    const overflow = nextTime - state.timelineStart;
    nextTime = state.timelineStart + (overflow % range);
  }

  setCurrentTime(nextTime, false);
  state.playbackRaf = requestAnimationFrame(onPlaybackFrame);
}

function buildExportSegments() {
  const segments = [];
  const clips = getSortedClips().filter((clip) => clip.end > state.timelineStart && clip.start < state.timelineEnd);
  let cursor = state.timelineStart;

  for (const clip of clips) {
    const clipStart = Math.max(clip.start, state.timelineStart);
    const clipEnd = Math.min(clip.end, state.timelineEnd);
    if (clipEnd <= clipStart) continue;

    if (clipStart > cursor) {
      segments.push({
        start: cursor,
        end: clipStart,
        clip: null,
      });
    }

    segments.push({
      start: clipStart,
      end: clipEnd,
      clip,
    });

    cursor = clipEnd;
  }

  if (cursor < state.timelineEnd) {
    segments.push({
      start: cursor,
      end: state.timelineEnd,
      clip: null,
    });
  }

  return segments.filter((segment) => segment.end - segment.start > 0.0001);
}

async function ensureFfmpeg() {
  if (ffmpeg) return ffmpeg;
  if (ffmpegLoadingPromise) {
    await ffmpegLoadingPromise;
    return ffmpeg;
  }

  ffmpeg = new FFmpeg();
  ffmpeg.on("log", ({ message }) => {
    if (message && (message.includes("frame=") || message.includes("time="))) {
      setStatus(`Export: ${message}`);
    }
  });

  ffmpegLoadingPromise = (async () => {
    await withTimeout(
      ffmpeg.load({
        classWorkerURL,
        coreURL,
        wasmURL,
      }),
      120000,
      "Načtení FFmpeg trvalo příliš dlouho. Zkus to prosím znovu."
    );
  })();

  await ffmpegLoadingPromise;
  setStatus("FFmpeg připravený pro export.");
  return ffmpeg;
}

async function exportWebP() {
  stopPlayback();

  const duration = state.timelineEnd - state.timelineStart;
  if (duration <= 0) {
    setStatus("Rozsah Start/End je neplatný.", true);
    return;
  }

  const quality = clamp(Math.round(state.quality), 1, 100);
  const segments = buildExportSegments();

  exportBtn.disabled = true;
  playBtn.disabled = true;

  const generatedFiles = [];

  try {
    const encoder = await ensureFfmpeg();
    exportCanvas.width = stageCanvas.width;
    exportCanvas.height = stageCanvas.height;

    setStatus(`Export: připravuju ${segments.length} časových segmentů...`);

    const concatLines = ["ffconcat version 1.0"];

    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      const segmentDuration = roundTime(segment.end - segment.start);
      const fileName = `segment_${String(index).padStart(6, "0")}.png`;

      exportCtx.clearRect(0, 0, exportCanvas.width, exportCanvas.height);
      if (segment.clip) {
        drawClipToContext(exportCtx, segment.clip);
      }

      const pngBlob = await new Promise((resolve, reject) => {
        exportCanvas.toBlob((result) => {
          if (!result) {
            reject(new Error("Nepodařilo se vyrenderovat snímek do PNG."));
            return;
          }
          resolve(result);
        }, "image/png");
      });

      const pngData = new Uint8Array(await pngBlob.arrayBuffer());
      generatedFiles.push(fileName);
      await encoder.writeFile(fileName, pngData);
      concatLines.push(`file '${fileName}'`);
      concatLines.push(`duration ${segmentDuration.toFixed(3)}`);
      setStatus(`Export: segment ${index + 1}/${segments.length}`);
    }

    const concatFile = "timeline.ffconcat";
    const lastFileName = generatedFiles[generatedFiles.length - 1];
    if (lastFileName) {
      concatLines.push(`file '${lastFileName}'`);
    }
    await encoder.writeFile(concatFile, new TextEncoder().encode(concatLines.join("\n")));
    generatedFiles.push(concatFile);

    const outputFile = "animation.webp";
    await encoder.exec([
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatFile,
      "-vsync",
      "vfr",
      "-c:v",
      "libwebp_anim",
      "-lossless",
      "0",
      "-q:v",
      String(quality),
      "-pix_fmt",
      "yuva420p",
      "-loop",
      "0",
      outputFile,
    ]);

    const output = await encoder.readFile(outputFile);
    generatedFiles.push(outputFile);

    const webpBlob = new Blob([output], { type: "image/webp" });
    const downloadUrl = URL.createObjectURL(webpBlob);

    const anchor = document.createElement("a");
    anchor.href = downloadUrl;
    anchor.download = `webp-animation-${Date.now()}.webp`;
    anchor.click();

    URL.revokeObjectURL(downloadUrl);
    setStatus(`Hotovo. Exportováno ${segments.length} časových segmentů do WebP.`);
  } catch (error) {
    console.error(error);
    setStatus(`Export selhal: ${error.message}`, true);
  } finally {
    const encoder = ffmpeg;
    if (encoder) {
      for (const fileName of generatedFiles) {
        try {
          await encoder.deleteFile(fileName);
        } catch {
          // Ignore cleanup errors.
        }
      }
    }

    exportBtn.disabled = false;
    playBtn.disabled = false;
  }
}

function wireEvents() {
  fileInput.addEventListener("change", (event) => {
    if (event.target.files) {
      addFiles(event.target.files);
    }
  });

  timelineFileInput.addEventListener("change", (event) => {
    if (event.target.files?.length) {
      const insertAtTime = pendingTimelineImportTime ?? state.currentTime;
      addFiles(event.target.files, { createAtTime: insertAtTime });
    }
    pendingTimelineImportTime = null;
  });

  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("drag-over");
  });

  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("drag-over");
  });

  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("drag-over");
    if (event.dataTransfer?.files?.length) {
      addFiles(event.dataTransfer.files);
    }
  });

  fpsInput.addEventListener("change", () => {
    state.fps = clamp(Math.round(safeNumber(fpsInput.value, state.fps)), 1, 60);
    syncTopInputs();
    setStatus(`FPS nastaveno na ${state.fps}.`);
  });

  timelineStartInput.addEventListener("change", parseAndApplyRangeInputs);
  timelineEndInput.addEventListener("change", parseAndApplyRangeInputs);

  zoomInput.addEventListener("change", () => {
    state.zoom = clamp(Math.round(safeNumber(zoomInput.value, state.zoom)), 8, 220);
    syncTopInputs();
    renderTimeline();
    ensureCurrentTimeVisible();
  });

  newClipDurationInput.addEventListener("change", () => {
    state.newClipDuration = clamp(safeNumber(newClipDurationInput.value, state.newClipDuration), minClipDuration, 36000);
    syncTopInputs();
  });

  qualityInput.addEventListener("change", () => {
    state.quality = clamp(Math.round(safeNumber(qualityInput.value, state.quality)), 1, 100);
    syncTopInputs();
  });

  stageWidthInput.addEventListener("change", applyManualStageSize);
  stageHeightInput.addEventListener("change", applyManualStageSize);
  stageAutoInput.addEventListener("change", () => {
    state.stageAuto = stageAutoInput.checked;
    if (!state.stageAuto) {
      applyStageSize(stageCanvas.width, stageCanvas.height);
    } else {
      recalculateStageSize();
    }
    syncTopInputs();
    updateTransformInspector();
    renderStage();
  });

  clipStartInput.addEventListener("change", () => {
    applySelectedClipTimingFromInputs("start");
  });

  clipEndInput.addEventListener("change", () => {
    applySelectedClipTimingFromInputs("end");
  });

  clipDurationInput.addEventListener("change", () => {
    applySelectedClipTimingFromInputs("duration");
  });

  [xInput, yInput, scaleInput, rotationInput, opacityInput].forEach((input) => {
    input.addEventListener("input", updateSelectedTransformFromInputs);
  });

  deleteClipBtn.addEventListener("click", deleteSelectedClip);
  resetTransformBtn.addEventListener("click", resetSelectedTransform);

  playBtn.addEventListener("click", () => {
    if (state.isPlaying) {
      stopPlayback();
      return;
    }
    startPlayback();
  });

  exportBtn.addEventListener("click", exportWebP);
  timelineImportBtn.addEventListener("click", () => {
    openTimelineImportPicker(state.currentTime);
  });

  stageCanvas.addEventListener("pointerdown", onStagePointerDown);
  stageCanvas.addEventListener("pointermove", onStagePointerMove);
  stageCanvas.addEventListener("pointerup", onStagePointerUp);
  stageCanvas.addEventListener("pointercancel", onStagePointerUp);
  stageCanvas.addEventListener("pointerleave", onStagePointerUp);

  trackArea.addEventListener("click", onTrackClick);
  trackArea.addEventListener("dblclick", onTrackDoubleClick);

  trackArea.addEventListener("dragover", (event) => {
    event.preventDefault();
    trackArea.classList.add("drag-over");
  });

  trackArea.addEventListener("dragleave", () => {
    trackArea.classList.remove("drag-over");
  });

  trackArea.addEventListener("drop", (event) => {
    event.preventDefault();
    trackArea.classList.remove("drag-over");
    if (event.dataTransfer?.files?.length) {
      addFiles(event.dataTransfer.files, { createAtTime: trackTimeFromPointer(event) });
      return;
    }
    const assetId = event.dataTransfer?.getData("text/asset-id");
    if (!assetId) return;
    createClipFromAsset(assetId, trackTimeFromPointer(event));
  });

  startHandle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    beginTimelineDrag("move-start-marker", event, { originValue: state.timelineStart });
  });

  endHandle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    beginTimelineDrag("move-end-marker", event, { originValue: state.timelineEnd });
  });

  document.addEventListener("paste", onDocumentPaste);
}

function init() {
  recalculateStageSize();
  syncTopInputs();
  wireEvents();
  renderAssets();
  renderTimeline();
  setCurrentTime(state.timelineStart);
  updateTransformInspector();
}

init();
