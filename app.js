(() => {
  'use strict';

  const MODEL_URL = './models';

  const LABELS_AR = {
    male: 'ذكر',
    female: 'أنثى',
    uncertain: 'غير مؤكد',
  };

  const COLORS = {
    male: { stroke: '#3b82f6', fill: 'rgba(59, 130, 246, 0.14)', badge: '#2563eb' },
    female: { stroke: '#ec4899', fill: 'rgba(236, 72, 153, 0.14)', badge: '#db2777' },
    uncertain: { stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.14)', badge: '#d97706' },
  };

  const state = {
    mode: 'camera', // 'camera' | 'video' | 'image'
    theme: 'dark',
    filter: 'all',

    // Models
    modelsLoaded: {
      tiny: false,
      ssd: false,
      ageGender: false,
      landmarkTiny: false,
      recognition: false,
    },
    modelsReady: false,
    loadingPromise: null,

    // Settings
    detector: 'tiny', // 'tiny' | 'ssd'
    confThreshold: 0.6,
    scoreThreshold: 0.5,
    enableReId: true,
    showId: true,
    showConf: true,
    showAge: true,
    showFps: false,
    privacyBlur: false,
    mirrorCamera: true,
    facingMode: 'user',

    // Active Media
    cameraStream: null,
    cameraActive: false,
    videoUrl: null,
    videoLoaded: false,
    imageUrl: null,
    imageLoaded: false,
    isScanningVideo: false,
    cancelScanRequested: false,
    isDetecting: false,
    loopId: null,
    lastFrameTime: 0,
    fpsSmooth: 0,

    // Data
    nextPersonId: 1,
    persons: [], // { id, maleProbEma, ageEma, bestArea, thumbUrl, descriptor, firstSeenSec, lastSeenSec, lastBox, lastFrameStamp, sightings, manualOverride }
    currentDetections: [], // latest rendered frame detections
    timeline: [], // [{ t, male, female, uncertain }]
    frameCounter: 0,
    videoDuration: 0,
    activePersonIdsInFrame: new Set(),
    renderedListHash: '',
    dirtyList: false,
    lastUiRefresh: 0,
  };

  // DOM References
  const el = {
    modelStatus: document.getElementById('model-status'),
    modelStatusText: document.getElementById('model-status-text'),
    fileWarning: document.getElementById('file-protocol-warning'),

    modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
    mediaStage: document.getElementById('media-stage'),
    video: document.getElementById('media-video'),
    image: document.getElementById('media-image'),
    canvas: document.getElementById('overlay-canvas'),
    dropOverlay: document.getElementById('drop-overlay'),

    emptyCamera: document.getElementById('empty-camera'),
    emptyVideo: document.getElementById('empty-video'),
    emptyImage: document.getElementById('empty-image'),

    stageHud: document.getElementById('stage-hud'),
    hudLiveBadge: document.getElementById('hud-live-badge'),
    hudLiveText: document.getElementById('hud-live-text'),
    hudFrameCount: document.getElementById('hud-frame-count'),
    hudFrameMale: document.getElementById('hud-frame-male'),
    hudFrameFemale: document.getElementById('hud-frame-female'),
    hudFpsPill: document.getElementById('hud-fps-pill'),
    hudFps: document.getElementById('hud-fps'),
    hudModelPill: document.getElementById('hud-model-pill'),

    scanBanner: document.getElementById('scan-progress-banner'),
    scanLabel: document.getElementById('scan-progress-label'),
    scanPct: document.getElementById('scan-progress-pct'),
    scanFill: document.getElementById('scan-progress-fill'),
    btnCancelScan: document.getElementById('btn-cancel-scan'),

    controlsCamera: document.getElementById('controls-camera'),
    controlsVideo: document.getElementById('controls-video'),
    controlsImage: document.getElementById('controls-image'),

    btnToggleCamera: document.getElementById('btn-toggle-camera'),
    btnToggleCameraText: document.getElementById('btn-toggle-camera-text'),
    btnFlipCamera: document.getElementById('btn-flip-camera'),
    btnMirrorCamera: document.getElementById('btn-mirror-camera'),
    btnEmptyStartCamera: document.getElementById('btn-empty-start-camera'),
    btnEmptySwitchVideo: document.getElementById('btn-empty-switch-video'),

    videoInput: document.getElementById('video-input'),
    btnUploadVideo: document.getElementById('btn-upload-video'),
    btnEmptyUploadVideo: document.getElementById('btn-empty-upload-video'),
    btnPlayVideo: document.getElementById('btn-play-video'),
    iconPlay: document.getElementById('icon-play'),
    iconPause: document.getElementById('icon-pause'),
    btnPlayText: document.getElementById('btn-play-text'),
    btnFullScan: document.getElementById('btn-full-scan'),
    selectSampleFps: document.getElementById('select-sample-fps'),

    imageInput: document.getElementById('image-input'),
    btnUploadImage: document.getElementById('btn-upload-image'),
    btnEmptyUploadImage: document.getElementById('btn-empty-upload-image'),
    btnRescanImage: document.getElementById('btn-rescan-image'),

    btnPrivacyBlur: document.getElementById('btn-privacy-blur'),
    btnSaveSnapshot: document.getElementById('btn-save-snapshot'),

    timelinePanel: document.getElementById('timeline-panel'),
    timelineWrap: document.getElementById('timeline-canvas-wrap'),
    timelineCanvas: document.getElementById('timeline-canvas'),
    videoScrubber: document.getElementById('video-scrubber'),
    videoTimeReadout: document.getElementById('video-time-readout'),

    statTotal: document.getElementById('stat-total'),
    statMale: document.getElementById('stat-male'),
    statMalePct: document.getElementById('stat-male-pct'),
    statFemale: document.getElementById('stat-female'),
    statFemalePct: document.getElementById('stat-female-pct'),
    ratioMale: document.getElementById('ratio-male'),
    ratioFemale: document.getElementById('ratio-female'),
    ratioUncertain: document.getElementById('ratio-uncertain'),

    filterChips: Array.from(document.querySelectorAll('.filter-row .filter-chip')),
    countAll: document.getElementById('count-all'),
    countMale: document.getElementById('count-male'),
    countFemale: document.getElementById('count-female'),
    countUncertain: document.getElementById('count-uncertain'),

    peopleList: document.getElementById('people-list'),
    peopleEmpty: document.getElementById('people-empty'),

    btnExportCsv: document.getElementById('btn-export-csv'),
    btnExportJson: document.getElementById('btn-export-json'),
    btnClearLog: document.getElementById('btn-clear-log'),

    btnSettings: document.getElementById('btn-settings'),
    btnCloseSettings: document.getElementById('btn-close-settings'),
    drawerBackdrop: document.getElementById('drawer-backdrop'),
    settingsDrawer: document.getElementById('settings-drawer'),

    settingDetector: document.getElementById('setting-detector'),
    settingConfThreshold: document.getElementById('setting-conf-threshold'),
    valConfThreshold: document.getElementById('val-conf-threshold'),
    settingScoreThreshold: document.getElementById('setting-score-threshold'),
    valScoreThreshold: document.getElementById('val-score-threshold'),
    settingReId: document.getElementById('setting-reid'),
    settingShowId: document.getElementById('setting-show-id'),
    settingShowConf: document.getElementById('setting-show-conf'),
    settingShowAge: document.getElementById('setting-show-age'),
    settingShowFps: document.getElementById('setting-show-fps'),

    btnTheme: document.getElementById('btn-theme'),
    iconSun: document.getElementById('icon-sun'),
    iconMoon: document.getElementById('icon-moon'),

    toastContainer: document.getElementById('toast-container'),
  };

  const ctx = el.canvas.getContext('2d');
  const cropCanvas = document.createElement('canvas');
  const cropCtx = cropCanvas.getContext('2d');

  // Utilities
  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3000);
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatCountAr(n, zero, one, two, few, many) {
    if (n === 0) return zero;
    if (n === 1) return one;
    if (n === 2) return two;
    if (n >= 3 && n <= 10) return `${n} ${few}`;
    return `${n} ${many}`;
  }

  function formatSummaryAr(total, male, female) {
    const t = formatCountAr(total, '0 أشخاص', 'شخص واحد', 'شخصان', 'أشخاص', 'شخصاً');
    const m = formatCountAr(male, '0 ذكور', 'ذكر واحد', 'ذكران', 'ذكور', 'ذكراً');
    const f = formatCountAr(female, '0 إناث', 'أنثى واحدة', 'أنثيان', 'إناث', 'أنثى');
    return `${t} (${m}، ${f})`;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function setModelStatus(kind, text) {
    el.modelStatus.classList.remove('loading', 'ready', 'error');
    el.modelStatus.classList.add(kind);
    el.modelStatusText.textContent = text;
  }

  // Model Loading
  async function loadBaseModels() {
    if (state.modelsReady) return true;
    if (state.loadingPromise) return state.loadingPromise;

    state.loadingPromise = (async () => {
      if (window.location.protocol === 'file:') {
        el.fileWarning.classList.remove('hidden');
      }

      if (typeof faceapi === 'undefined') {
        setModelStatus('error', 'تعذر تحميل مكتبة الذكاء');
        showToast('تعذر العثور على ملفات lib/face-api.js', 'error');
        return false;
      }

      try {
        setModelStatus('loading', 'جاري تحميل النماذج الأساسية...');
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
          faceapi.nets.ageGenderNet.loadFromUri(MODEL_URL),
        ]);
        state.modelsLoaded.tiny = true;
        state.modelsLoaded.ageGender = true;
        state.modelsReady = true;
        setModelStatus('ready', 'جاهز محلياً');
        updateHudModelPill();
        return true;
      } catch (err) {
        console.error('Model load failed:', err);
        setModelStatus('error', 'فشل التحميل');
        showToast('تعذر تحميل ملفات النماذج من مجلد models/', 'error');
        return false;
      } finally {
        state.loadingPromise = null;
      }
    })();

    return state.loadingPromise;
  }

  async function ensureDetectorLoaded(detectorType) {
    const ok = await loadBaseModels();
    if (!ok) return null;
    if (detectorType === 'ssd' && !state.modelsLoaded.ssd) {
      try {
        setModelStatus('loading', 'تحميل الدقيق...');
        await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL);
        state.modelsLoaded.ssd = true;
        setModelStatus('ready', 'جاهز محلياً');
        return 'ssd';
      } catch (err) {
        console.warn('SSD model unavailable, falling back to TinyFaceDetector:', err);
        setModelStatus('ready', 'جاهز محلياً');
        return 'tiny';
      }
    }
    return detectorType;
  }

  async function ensureReIdLoaded() {
    const ok = await loadBaseModels();
    if (!ok) return false;
    if (!state.modelsLoaded.landmarkTiny || !state.modelsLoaded.recognition) {
      try {
        setModelStatus('loading', 'تحميل البصمة...');
        const tasks = [];
        if (!state.modelsLoaded.landmarkTiny) {
          tasks.push(faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL));
        }
        if (!state.modelsLoaded.recognition) {
          tasks.push(faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL));
        }
        await Promise.all(tasks);
        state.modelsLoaded.landmarkTiny = true;
        state.modelsLoaded.recognition = true;
        setModelStatus('ready', 'جاهز محلياً');
        return true;
      } catch (err) {
        console.warn('Re-ID model unavailable, using spatial tracking only:', err);
        setModelStatus('ready', 'جاهز محلياً');
        return false;
      }
    }
    return true;
  }

  function updateHudModelPill() {
    el.hudModelPill.textContent = state.detector === 'ssd' ? 'SSD' : 'Tiny';
  }

  // Classification Helpers
  function getEffectiveClass(person) {
    if (person.manualOverride) {
      return {
        label: person.manualOverride,
        confidence: person.maleProbEma >= 0.5 ? person.maleProbEma : 1 - person.maleProbEma,
      };
    }
    const maleProb = person.maleProbEma;
    const isMale = maleProb >= 0.5;
    const confidence = isMale ? maleProb : 1 - maleProb;
    if (confidence < state.confThreshold) {
      return { label: 'uncertain', confidence };
    }
    return { label: isMale ? 'male' : 'female', confidence };
  }

  function computeIoU(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.width, b.x + b.width);
    const y2 = Math.min(a.y + a.height, b.y + b.height);
    const interW = Math.max(0, x2 - x1);
    const interH = Math.max(0, y2 - y1);
    const inter = interW * interH;
    if (inter <= 0) return 0;
    const areaA = a.width * a.height;
    const areaB = b.width * b.height;
    return inter / (areaA + areaB - inter);
  }

  function euclideanDistance(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      sum += d * d;
    }
    return Math.sqrt(sum);
  }

  function captureFaceThumbnail(sourceEl, box) {
    const srcW = sourceEl.videoWidth || sourceEl.naturalWidth || 0;
    const srcH = sourceEl.videoHeight || sourceEl.naturalHeight || 0;
    if (!srcW || !srcH) return '';

    const padX = box.width * 0.25;
    const padY = box.height * 0.28;
    const sx = clamp(box.x - padX, 0, srcW - 1);
    const sy = clamp(box.y - padY, 0, srcH - 1);
    const sw = clamp(box.width + padX * 2, 10, srcW - sx);
    const sh = clamp(box.height + padY * 2, 10, srcH - sy);

    const outSize = 112;
    cropCanvas.width = outSize;
    cropCanvas.height = outSize;
    cropCtx.clearRect(0, 0, outSize, outSize);
    cropCtx.drawImage(sourceEl, sx, sy, sw, sh, 0, 0, outSize, outSize);
    try {
      return cropCanvas.toDataURL('image/jpeg', 0.82);
    } catch {
      return '';
    }
  }

  function matchOrCreatePerson(det, sourceEl, timeSec, frameStamp, allowReId) {
    const box = det.detection.box;
    const rawMaleProb = det.gender === 'male' ? det.genderProbability : 1 - det.genderProbability;
    const area = box.width * box.height;
    const descriptor = det.descriptor ? Array.from(det.descriptor) : null;
    const usedIds = state.activePersonIdsInFrame;

    // 1. Fast spatial matching against recently seen tracks
    let bestPerson = null;
    let bestScore = 0;
    const maxRecentGap = state.mode === 'video' ? 12 : 25;

    for (const p of state.persons) {
      if (usedIds.has(p.id)) continue;
      if (frameStamp - p.lastFrameStamp > maxRecentGap) continue;
      const iou = computeIoU(box, p.lastBox);
      const cxA = box.x + box.width / 2;
      const cyA = box.y + box.height / 2;
      const cxB = p.lastBox.x + p.lastBox.width / 2;
      const cyB = p.lastBox.y + p.lastBox.height / 2;
      const maxDim = Math.max(box.width, box.height, p.lastBox.width, p.lastBox.height, 1);
      const normDist = Math.hypot(cxA - cxB, cyA - cyB) / maxDim;

      if (iou > 0.25 || normDist < 0.72) {
        const score = iou * 2 + (1 - Math.min(normDist, 1));
        if (score > bestScore) {
          bestScore = score;
          bestPerson = p;
        }
      }
    }

    // 2. Re-ID via 128-d face embedding if enabled and not matched spatially
    if (!bestPerson && allowReId && descriptor) {
      let bestDist = 0.56;
      for (const p of state.persons) {
        if (usedIds.has(p.id) || !p.descriptor) continue;
        const dist = euclideanDistance(descriptor, p.descriptor);
        if (dist < bestDist) {
          bestDist = dist;
          bestPerson = p;
        }
      }
    }

    if (bestPerson) {
      // Exponential moving average for flicker-free labels
      const alpha = bestPerson.sightings < 4 ? 0.45 : 0.22;
      bestPerson.maleProbEma = bestPerson.maleProbEma * (1 - alpha) + rawMaleProb * alpha;
      bestPerson.ageEma = bestPerson.ageEma * (1 - alpha) + det.age * alpha;
      bestPerson.lastBox = { x: box.x, y: box.y, width: box.width, height: box.height };
      bestPerson.lastFrameStamp = frameStamp;
      bestPerson.sightings += 1;
      if (timeSec !== null) {
        bestPerson.firstSeenSec = Math.min(bestPerson.firstSeenSec, timeSec);
        bestPerson.lastSeenSec = Math.max(bestPerson.lastSeenSec, timeSec);
      }
      if (area > bestPerson.bestArea * 1.15 || !bestPerson.thumbUrl) {
        bestPerson.bestArea = area;
        const thumb = captureFaceThumbnail(sourceEl, box);
        if (thumb) bestPerson.thumbUrl = thumb;
      }
      if (descriptor && (!bestPerson.descriptor || area > bestPerson.bestArea)) {
        bestPerson.descriptor = descriptor;
      }
      usedIds.add(bestPerson.id);
      state.dirtyList = true;
      return bestPerson;
    }

    const newPerson = {
      id: state.nextPersonId++,
      maleProbEma: rawMaleProb,
      ageEma: det.age,
      bestArea: area,
      thumbUrl: captureFaceThumbnail(sourceEl, box),
      descriptor,
      firstSeenSec: timeSec !== null ? timeSec : 0,
      lastSeenSec: timeSec !== null ? timeSec : 0,
      lastBox: { x: box.x, y: box.y, width: box.width, height: box.height },
      lastFrameStamp: frameStamp,
      sightings: 1,
      manualOverride: null,
    };

    state.persons.push(newPerson);
    usedIds.add(newPerson.id);
    state.dirtyList = true;
    return newPerson;
  }

  // Exact mapping for object-fit: contain media inside stage
  function getMediaMetrics(sourceEl) {
    const stageRect = el.mediaStage.getBoundingClientRect();
    const cssW = stageRect.width;
    const cssH = stageRect.height;
    const srcW = sourceEl.videoWidth || sourceEl.naturalWidth || 0;
    const srcH = sourceEl.videoHeight || sourceEl.naturalHeight || 0;

    if (!srcW || !srcH || !cssW || !cssH) {
      return null;
    }

    const scale = Math.min(cssW / srcW, cssH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const offsetX = (cssW - drawW) / 2;
    const offsetY = (cssH - drawH) / 2;

    return { cssW, cssH, srcW, srcH, drawW, drawH, offsetX, offsetY, scale };
  }

  function syncCanvasSize() {
    const rect = el.mediaStage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (el.canvas.width !== targetW || el.canvas.height !== targetH) {
      el.canvas.width = targetW;
      el.canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { cssW: rect.width, cssH: rect.height };
  }

  function clearOverlay() {
    const { cssW, cssH } = syncCanvasSize();
    ctx.clearRect(0, 0, cssW, cssH);
  }

  function drawCornerBracketRect(targetCtx, x, y, w, h, color, lineWidth = 2.5) {
    const len = Math.max(10, Math.min(24, Math.min(w, h) * 0.24));
    const r = Math.min(6, len * 0.35);

    targetCtx.save();
    targetCtx.strokeStyle = color;
    targetCtx.lineWidth = lineWidth;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';

    // Top-left
    targetCtx.beginPath();
    targetCtx.moveTo(x, y + len);
    targetCtx.lineTo(x, y + r);
    targetCtx.quadraticCurveTo(x, y, x + r, y);
    targetCtx.lineTo(x + len, y);
    targetCtx.stroke();

    // Top-right
    targetCtx.beginPath();
    targetCtx.moveTo(x + w - len, y);
    targetCtx.lineTo(x + w - r, y);
    targetCtx.quadraticCurveTo(x + w, y, x + w, y + r);
    targetCtx.lineTo(x + w, y + len);
    targetCtx.stroke();

    // Bottom-right
    targetCtx.beginPath();
    targetCtx.moveTo(x + w, y + h - len);
    targetCtx.lineTo(x + w, y + h - r);
    targetCtx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    targetCtx.lineTo(x + w - len, y + h);
    targetCtx.stroke();

    // Bottom-left
    targetCtx.beginPath();
    targetCtx.moveTo(x + len, y + h);
    targetCtx.lineTo(x + r, y + h);
    targetCtx.quadraticCurveTo(x, y + h, x, y + h - r);
    targetCtx.lineTo(x, y + h - len);
    targetCtx.stroke();

    targetCtx.restore();
  }

  function drawRoundedRect(targetCtx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    targetCtx.beginPath();
    targetCtx.moveTo(x + radius, y);
    targetCtx.lineTo(x + w - radius, y);
    targetCtx.quadraticCurveTo(x + w, y, x + w, y + radius);
    targetCtx.lineTo(x + w, y + h - radius);
    targetCtx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    targetCtx.lineTo(x + radius, y + h);
    targetCtx.quadraticCurveTo(x, y + h, x, y + h - radius);
    targetCtx.lineTo(x, y + radius);
    targetCtx.quadraticCurveTo(x, y, x + radius, y);
    targetCtx.closePath();
  }

  const REC_COLORS = {
    match: { stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.14)', badge: '#059669' },
    needs_verification: { stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.14)', badge: '#d97706' },
    unknown: { stroke: '#94a3b8', fill: 'rgba(148, 163, 184, 0.12)', badge: '#475569' },
  };

  function buildDetectionLabel(person, effective) {
    const ltr = (s) => `\u2066${s}\u2069`;
    const recActive = Boolean(window.RasdRecUI && window.RasdRecUI.isRecognitionActive() && person.matchResult);
    if (recActive) {
      const m = person.matchResult;
      const parts = [];
      if (state.showId) parts.push(ltr(`#${person.id}`));
      if (m.status === 'match' && m.person) {
        parts.push(m.person.fullName);
        if (state.showConf) parts.push(ltr(`${m.similarity}%`));
      } else if (m.status === 'needs_verification' && m.person) {
        parts.push(ltr('Needs Verification'));
        parts.push(m.person.fullName);
        if (state.showConf) parts.push(ltr(`${m.similarity}%`));
      } else {
        parts.push(ltr('Unknown Person'));
      }
      return parts.join(' · ');
    }

    const parts = [];
    if (state.showId) parts.push(ltr(`#${person.id}`));
    parts.push(LABELS_AR[effective.label]);
    if (state.showConf) parts.push(ltr(`${Math.round(effective.confidence * 100)}%`));
    if (state.showAge && Number.isFinite(person.ageEma)) {
      parts.push(`${ltr(`~${Math.round(person.ageEma)}`)}س`);
    }
    return parts.join(' · ');
  }

  function renderDetectionsOnCanvas(targetCtx, sourceEl, detections, transform, isMirrored, fontScale = 1) {
    let frameMale = 0;
    let frameFemale = 0;
    let frameMatch = 0;
    const recOn = Boolean(window.RasdRecUI && window.RasdRecUI.isRecognitionActive());

    for (const item of detections) {
      const { box, person } = item;
      const effective = getEffectiveClass(person);
      const useRecPalette = recOn && person.matchResult && REC_COLORS[person.matchResult.status];
      const palette = useRecPalette ? REC_COLORS[person.matchResult.status] : COLORS[effective.label];

      if (effective.label === 'male') frameMale++;
      else if (effective.label === 'female') frameFemale++;
      if (recOn && person.matchResult && person.matchResult.status === 'match') frameMatch++;

      const bx = transform.offsetX + (isMirrored
        ? transform.drawW - (box.x + box.width) * transform.scale
        : box.x * transform.scale);
      const by = transform.offsetY + box.y * transform.scale;
      const bw = box.width * transform.scale;
      const bh = box.height * transform.scale;

      // Privacy blur if enabled
      if (state.privacyBlur && sourceEl) {
        targetCtx.save();
        drawRoundedRect(targetCtx, bx, by, bw, bh, 10 * fontScale);
        targetCtx.clip();
        targetCtx.filter = `blur(${Math.round(14 * fontScale)}px)`;
        if (isMirrored) {
          targetCtx.translate(transform.offsetX * 2 + transform.drawW, 0);
          targetCtx.scale(-1, 1);
          targetCtx.drawImage(
            sourceEl,
            box.x - 10, box.y - 10, box.width + 20, box.height + 20,
            transform.offsetX + (box.x - 10) * transform.scale,
            transform.offsetY + (box.y - 10) * transform.scale,
            (box.width + 20) * transform.scale,
            (box.height + 20) * transform.scale
          );
        } else {
          targetCtx.drawImage(
            sourceEl,
            box.x - 10, box.y - 10, box.width + 20, box.height + 20,
            bx - 10 * transform.scale,
            by - 10 * transform.scale,
            bw + 20 * transform.scale,
            bh + 20 * transform.scale
          );
        }
        targetCtx.restore();
      } else {
        // Subtle tint box fill
        targetCtx.save();
        targetCtx.fillStyle = palette.fill;
        drawRoundedRect(targetCtx, bx, by, bw, bh, 6 * fontScale);
        targetCtx.fill();
        targetCtx.restore();
      }

      // Thin outline + crisp corner brackets
      targetCtx.save();
      targetCtx.strokeStyle = palette.stroke;
      targetCtx.globalAlpha = 0.45;
      targetCtx.lineWidth = Math.max(1, 1.2 * fontScale);
      drawRoundedRect(targetCtx, bx, by, bw, bh, 6 * fontScale);
      targetCtx.stroke();
      targetCtx.restore();

      drawCornerBracketRect(targetCtx, bx, by, bw, bh, palette.stroke, Math.max(2, 2.8 * fontScale));

      // Label Pill
      const text = buildDetectionLabel(person, effective);
      const fontSize = Math.round(clamp(12 * fontScale, 11, 28));
      const padX = Math.round(9 * fontScale);
      const pillH = Math.round(fontSize * 1.85);

      targetCtx.save();
      targetCtx.font = `600 ${fontSize}px "IBM Plex Sans Arabic", "Cairo", "Noto Sans Arabic", system-ui, sans-serif`;
      const textWidth = targetCtx.measureText(text).width;
      const pillW = textWidth + padX * 2;

      let pillX = bx + (bw - pillW) / 2;
      pillX = clamp(pillX, transform.offsetX + 4, transform.offsetX + transform.drawW - pillW - 4);
      let pillY = by - pillH - 6 * fontScale;
      if (pillY < transform.offsetY + 4) {
        pillY = Math.min(by + bh + 6 * fontScale, transform.offsetY + transform.drawH - pillH - 4);
      }

      targetCtx.fillStyle = palette.badge;
      drawRoundedRect(targetCtx, pillX, pillY, pillW, pillH, pillH / 2);
      targetCtx.fill();

      targetCtx.fillStyle = '#ffffff';
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';
      targetCtx.direction = 'rtl';
      targetCtx.fillText(text, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
      targetCtx.restore();
    }

    const matchEl = document.getElementById('hud-frame-match');
    if (matchEl) matchEl.textContent = String(frameMatch);

    return { total: detections.length, male: frameMale, female: frameFemale };
  }

  function redrawCurrentOverlay() {
    const { cssW, cssH } = syncCanvasSize();
    ctx.clearRect(0, 0, cssW, cssH);

    const sourceEl = getActiveSourceElement();
    if (!sourceEl || !state.currentDetections.length) return;

    const transform = getMediaMetrics(sourceEl);
    if (!transform) return;

    const isMirrored = state.mode === 'camera' && state.mirrorCamera;
    const stats = renderDetectionsOnCanvas(ctx, sourceEl, state.currentDetections, transform, isMirrored, 1);

    el.hudFrameCount.textContent = String(stats.total);
    el.hudFrameMale.textContent = String(stats.male);
    el.hudFrameFemale.textContent = String(stats.female);
  }

  function getActiveSourceElement() {
    if (state.mode === 'camera' && state.cameraActive) return el.video;
    if (state.mode === 'video' && state.videoLoaded) return el.video;
    if (state.mode === 'image' && state.imageLoaded) return el.image;
    return null;
  }

  // Core Detection Call
  async function runDetectionOnSource(sourceEl, { timeSec = null, useReId = false, detectorOverride = null } = {}) {
    const requestedDetector = detectorOverride || state.detector;
    const detector = await ensureDetectorLoaded(requestedDetector);
    if (!detector) return [];
    el.hudModelPill.textContent = detector === 'ssd' ? 'SSD' : 'Tiny';

    const recActive = Boolean(window.RasdRecUI && window.RasdRecUI.isRecognitionActive());
    const needDescriptors = useReId || recActive;

    if (needDescriptors && !state.modelsLoaded.recognition) {
      await ensureReIdLoaded();
    }

    const options =
      detector === 'ssd'
        ? new faceapi.SsdMobilenetv1Options({ minConfidence: state.scoreThreshold, maxResults: 40 })
        : new faceapi.TinyFaceDetectorOptions({
            inputSize: state.mode === 'camera' ? 320 : 512,
            scoreThreshold: state.scoreThreshold,
          });

    let chain = faceapi.detectAllFaces(sourceEl, options);
    let results;

    if (needDescriptors && state.modelsLoaded.landmarkTiny && state.modelsLoaded.recognition) {
      results = await chain.withFaceLandmarks(true).withAgeAndGender().withFaceDescriptors();
    } else {
      results = await chain.withAgeAndGender();
    }

    state.frameCounter += 1;
    state.activePersonIdsInFrame = new Set();

    const frameDetections = [];
    for (const det of results) {
      const person = matchOrCreatePerson(det, sourceEl, timeSec, state.frameCounter, needDescriptors);
      if (recActive && det.descriptor) {
        person.matchResult = window.RasdRecUI.matchDescriptor(det.descriptor, state.mode, String(person.id));
        person.matchResult.source = state.mode;
        state.dirtyList = true;
      } else {
        person.matchResult = null;
      }
      frameDetections.push({
        box: det.detection.box,
        person,
      });
    }

    state.currentDetections = frameDetections;
    redrawCurrentOverlay();

    // Update HUD counts
    let fm = 0;
    let ff = 0;
    for (const d of frameDetections) {
      const eff = getEffectiveClass(d.person).label;
      if (eff === 'male') fm++;
      else if (eff === 'female') ff++;
    }
    el.hudFrameCount.textContent = String(frameDetections.length);
    el.hudFrameMale.textContent = String(fm);
    el.hudFrameFemale.textContent = String(ff);

    const now = performance.now();
    if (state.dirtyList && now - state.lastUiRefresh > 220) {
      refreshInspectorUI();
      state.lastUiRefresh = now;
    }

    return frameDetections;
  }

  // Inspector & Summary Rendering
  function getSummaryCounts() {
    let male = 0;
    let female = 0;
    let uncertain = 0;
    for (const p of state.persons) {
      const c = getEffectiveClass(p).label;
      if (c === 'male') male++;
      else if (c === 'female') female++;
      else uncertain++;
    }
    return { total: state.persons.length, male, female, uncertain };
  }

  function refreshInspectorUI(force = false) {
    state.dirtyList = false;
    const { total, male, female, uncertain } = getSummaryCounts();

    el.statTotal.textContent = String(total);
    el.statMale.textContent = String(male);
    el.statFemale.textContent = String(female);

    const malePct = total ? Math.round((male / total) * 100) : 0;
    const femalePct = total ? Math.round((female / total) * 100) : 0;
    const uncertainPct = total ? Math.max(0, 100 - malePct - femalePct) : 0;

    el.statMalePct.textContent = `${malePct}%`;
    el.statFemalePct.textContent = `${femalePct}%`;

    el.ratioMale.style.width = `${malePct}%`;
    el.ratioFemale.style.width = `${femalePct}%`;
    el.ratioUncertain.style.width = `${uncertainPct}%`;

    el.countAll.textContent = String(total);
    el.countMale.textContent = String(male);
    el.countFemale.textContent = String(female);
    el.countUncertain.textContent = String(uncertain);

    const hasData = total > 0;
    el.btnExportCsv.disabled = !hasData;
    el.btnExportJson.disabled = !hasData;
    el.btnClearLog.disabled = !hasData;

    const filtered = state.persons.filter((p) => {
      if (state.filter === 'all') return true;
      return getEffectiveClass(p).label === state.filter;
    });

    if (!filtered.length) {
      el.peopleList.innerHTML = '';
      el.peopleEmpty.classList.remove('hidden');
      el.peopleList.appendChild(el.peopleEmpty);
      state.renderedListHash = 'empty';
      return;
    }

    el.peopleEmpty.classList.add('hidden');
    const hash = filtered
      .map((p) => {
        const eff = getEffectiveClass(p);
        const active = state.activePersonIdsInFrame.has(p.id) ? 1 : 0;
        const mKey = p.matchResult ? `${p.matchResult.status}:${p.matchResult.person?.id || ''}:${p.matchResult.similarity}` : '';
        return `${p.id}:${eff.label}:${Math.round(eff.confidence * 100)}:${Math.round(p.ageEma)}:${p.sightings}:${active}:${p.manualOverride || ''}:${Math.round(p.firstSeenSec)}:${Math.round(p.lastSeenSec)}:${mKey}`;
      })
      .join('|');

    if (!force && hash === state.renderedListHash) return;
    state.renderedListHash = hash;

    const frag = document.createDocumentFragment();
    for (const p of filtered) {
      const eff = getEffectiveClass(p);
      const pct = Math.round(eff.confidence * 100);
      const isInFrame = state.activePersonIdsInFrame.has(p.id);
      const match = window.RasdRecUI && window.RasdRecUI.isRecognitionActive() ? p.matchResult : null;

      const card = document.createElement('div');
      let extraCls = isInFrame ? ' active-frame' : '';
      if (match?.status === 'match') extraCls += ' match-ok clickable';
      else if (match?.status === 'needs_verification') extraCls += ' match-verify clickable';
      card.className = `person-card${extraCls}`;

      const thumb = document.createElement('img');
      thumb.className = 'person-thumb';
      thumb.src = (match?.person?.avatarDataUrl && match.status === 'match')
        ? match.person.avatarDataUrl
        : (p.thumbUrl || 'assets/sample_duo.jpg');
      thumb.alt = `شخص #${p.id}`;

      const info = document.createElement('div');
      info.className = 'person-info';

      const top = document.createElement('div');
      top.className = 'person-top';

      const name = document.createElement('span');
      name.className = 'person-name';
      if (match?.status === 'match' && match.person) {
        name.textContent = match.person.fullName;
      } else {
        name.innerHTML = `شخص <span class="mono">#${p.id}</span>${p.manualOverride ? '<span class="edited-tag">(معدّل)</span>' : ''}`;
      }

      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = `gender-badge ${eff.label}`;
      badge.title = 'انقر لتعديل التصنيف يدوياً';
      badge.textContent = LABELS_AR[eff.label];
      badge.addEventListener('click', (e) => {
        e.stopPropagation();
        cyclePersonGender(p);
      });

      top.appendChild(name);
      top.appendChild(badge);

      const barTrack = document.createElement('div');
      barTrack.className = 'conf-bar-track';
      const barFill = document.createElement('div');
      barFill.className = `conf-bar-fill ${eff.label}`;
      barFill.style.width = `${pct}%`;
      barTrack.appendChild(barFill);

      const meta = document.createElement('div');
      meta.className = 'person-meta';

      const confAge = document.createElement('span');
      confAge.innerHTML = `دقة <span class="mono">${pct}%</span> · ~<span class="mono">${Math.round(p.ageEma)}</span> سنة`;

      const rightMeta = document.createElement('span');
      if (state.mode === 'video' && state.videoLoaded) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'time-jump mono';
        jumpBtn.textContent =
          Math.floor(p.firstSeenSec) === Math.floor(p.lastSeenSec)
            ? formatTime(p.firstSeenSec)
            : `${formatTime(p.firstSeenSec)}–${formatTime(p.lastSeenSec)}`;
        jumpBtn.title = 'الانتقال إلى لحظة ظهور هذا الشخص في الفيديو';
        jumpBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          seekVideoTo(p.firstSeenSec);
        });
        rightMeta.appendChild(jumpBtn);
      } else {
        rightMeta.innerHTML = `رصد <span class="mono">×${p.sightings}</span>`;
      }

      meta.appendChild(confAge);
      meta.appendChild(rightMeta);

      info.appendChild(top);
      if (match) {
        const mRow = document.createElement('div');
        mRow.className = 'match-row';
        const mBtn = document.createElement('button');
        mBtn.type = 'button';
        mBtn.className = `match-badge ${match.status}`;
        if (match.status === 'match' && match.person) {
          mBtn.textContent = `تطابق محتمل · ${match.similarity}%`;
          mBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            window.RasdRecUI.openProfileModal(match.person, match);
          });
        } else if (match.status === 'needs_verification' && match.person) {
          mBtn.textContent = `Needs Verification · ${match.person.fullName} (${match.similarity}%)`;
          mBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            window.RasdRecUI.openProfileModal(match.person, match);
          });
        } else {
          mBtn.textContent = 'Unknown Person';
        }
        mRow.appendChild(mBtn);
        info.appendChild(mRow);
      }
      info.appendChild(barTrack);
      info.appendChild(meta);

      if (match && match.person) {
        card.addEventListener('click', () => window.RasdRecUI.openProfileModal(match.person, match));
      }

      card.appendChild(thumb);
      card.appendChild(info);
      frag.appendChild(card);
    }

    el.peopleList.innerHTML = '';
    el.peopleList.appendChild(frag);
  }

  function cyclePersonGender(person) {
    const order = ['male', 'female', 'uncertain', null];
    const currentIdx = order.indexOf(person.manualOverride);
    const next = order[(currentIdx + 1) % order.length];
    person.manualOverride = next;
    refreshInspectorUI(true);
    redrawCurrentOverlay();
    if (next) {
      showToast(`تم تعديل تصنيف شخص #${person.id} إلى «${LABELS_AR[next]}»`);
    } else {
      showToast(`تمت إعادة تصنيف شخص #${person.id} إلى التلقائي`);
    }
  }

  function clearSessionLog() {
    state.persons = [];
    state.nextPersonId = 1;
    state.currentDetections = [];
    state.timeline = [];
    state.activePersonIdsInFrame.clear();
    if (window.RasdRecUI) window.RasdRecUI.clearLogThrottle();
    clearOverlay();
    drawTimelineChart();
    refreshInspectorUI(true);
    el.hudFrameCount.textContent = '0';
    el.hudFrameMale.textContent = '0';
    el.hudFrameFemale.textContent = '0';
  }

  // Camera Mode
  async function startCamera() {
    const ok = await ensureDetectorLoaded(state.detector);
    if (!ok) return;

    stopCamera();

    if (!window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      showToast('المتصفح يمنع الكاميرا على رابط غير آمن. افتحها عبر localhost أو HTTPS.', 'error');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('الكاميرا غير متاحة داخل نافذة المعاينة الحالية. شغّل المنصة محلياً على جهازك أو استخدم فحص الفيديو/الصور.', 'error');
      return;
    }

    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: state.facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (constraintErr) {
        if (constraintErr && (constraintErr.name === 'OverconstrainedError' || constraintErr.name === 'ConstraintNotSatisfiedError' || constraintErr.name === 'TypeError')) {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw constraintErr;
        }
      }

      state.cameraStream = stream;
      el.video.removeAttribute('src');
      el.video.srcObject = stream;
      el.video.classList.toggle('mirrored', state.mirrorCamera);
      await el.video.play();

      state.cameraActive = true;
      updateStageVisibility();
      el.btnToggleCameraText.textContent = 'إيقاف الكاميرا';
      el.btnToggleCamera.classList.remove('btn-primary');
      el.btnToggleCamera.classList.add('btn-danger');
      el.btnFlipCamera.disabled = false;
      el.btnSaveSnapshot.disabled = false;
      el.hudLiveBadge.classList.remove('hidden');
      el.hudLiveText.textContent = 'مباشر';
      const dot = el.hudLiveBadge.querySelector('.dot-live');
      if (dot) dot.classList.remove('static');

      showToast('تم تشغيل الكاميرا — جاري الرصد التلقائي', 'success');
      startLiveLoop();
    } catch (err) {
      console.error('Camera error:', err);
      const name = err && err.name;
      let msg = 'تعذر تشغيل الكاميرا. جرّب فتح المنصة خارج نافذة المعاينة أو استخدم فحص الفيديو/الصور.';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        msg = 'تم رفض إذن الكاميرا (أو أن نافذة المعاينة تحجبه). اسمح بالكاميرا من إعدادات المتصفح.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        msg = 'لم يتم العثور على كاميرا متصلة بهذا الجهاز.';
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        msg = 'الكاميرا مشغولة حالياً بواسطة تطبيق آخر. أغلقه ثم أعد المحاولة.';
      }
      showToast(msg, 'error');
    }
  }

  function stopCamera() {
    stopLoop();
    if (state.cameraStream) {
      for (const track of state.cameraStream.getTracks()) {
        track.stop();
      }
      state.cameraStream = null;
    }
    if (el.video.srcObject) {
      el.video.srcObject = null;
    }
    state.cameraActive = false;
    el.btnToggleCameraText.textContent = 'تشغيل الكاميرا';
    el.btnToggleCamera.classList.add('btn-primary');
    el.btnToggleCamera.classList.remove('btn-danger');
    el.btnFlipCamera.disabled = true;
    if (state.mode === 'camera') {
      el.btnSaveSnapshot.disabled = true;
      state.currentDetections = [];
      clearOverlay();
      updateStageVisibility();
    }
  }

  function startLiveLoop() {
    stopLoop();
    state.lastFrameTime = performance.now();

    const tick = async (now) => {
      const activeCam = state.mode === 'camera' && state.cameraActive;
      const activeVid = state.mode === 'video' && state.videoLoaded && !el.video.paused && !el.video.ended && !state.isScanningVideo;

      if (!activeCam && !activeVid) {
        state.loopId = null;
        return;
      }

      if (!state.isDetecting && el.video.readyState >= 2) {
        state.isDetecting = true;
        const dt = now - state.lastFrameTime;
        if (dt > 0) {
          const instantFps = 1000 / dt;
          state.fpsSmooth = state.fpsSmooth ? state.fpsSmooth * 0.8 + instantFps * 0.2 : instantFps;
          el.hudFps.textContent = String(Math.round(state.fpsSmooth));
        }
        state.lastFrameTime = now;

        try {
          const timeSec = activeVid ? el.video.currentTime : null;
          const useReId = state.enableReId && state.modelsLoaded.recognition;
          await runDetectionOnSource(el.video, { timeSec, useReId });
        } catch (err) {
          console.error('Detection frame error:', err);
        } finally {
          state.isDetecting = false;
        }
      }

      state.loopId = requestAnimationFrame(tick);
    };

    state.loopId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (state.loopId !== null) {
      cancelAnimationFrame(state.loopId);
      state.loopId = null;
    }
  }

  // Video Mode
  function loadVideoFile(file) {
    if (!file || !file.type.startsWith('video/')) {
      showToast('يرجى اختيار ملف فيديو صالح (MP4 / WebM / MOV)', 'error');
      return;
    }

    stopCamera();
    if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = URL.createObjectURL(file);

    el.video.classList.remove('mirrored');
    el.video.src = state.videoUrl;
    el.video.load();
    clearSessionLog();

    el.video.onloadedmetadata = async () => {
      state.videoLoaded = true;
      state.videoDuration = el.video.duration || 0;
      el.videoScrubber.max = String(Math.max(state.videoDuration, 0.1));
      el.videoScrubber.value = '0';
      el.videoTimeReadout.textContent = `00:00 / ${formatTime(state.videoDuration)}`;

      el.btnPlayVideo.disabled = false;
      el.btnFullScan.disabled = false;
      el.btnSaveSnapshot.disabled = false;
      el.timelinePanel.classList.remove('hidden');
      el.hudLiveBadge.classList.remove('hidden');
      el.hudLiveText.textContent = 'فيديو';

      updateStageVisibility();
      drawTimelineChart();

      // Preview-scan first frame right away
      await waitSeek(el.video, Math.min(0.1, state.videoDuration));
      await runDetectionOnSource(el.video, { timeSec: el.video.currentTime, useReId: false });
      refreshInspectorUI(true);
      showToast(`تم تحميل الفيديو (${formatTime(state.videoDuration)}) — اضغط «مسح الفيديو بالكامل»`, 'success');
    };

    el.video.onerror = () => {
      showToast('تعذر تشغيل هذا الفيديو في المتصفح', 'error');
    };
  }

  function waitSeek(videoEl, timeSec) {
    return new Promise((resolve) => {
      const target = clamp(timeSec, 0, Math.max(0, (videoEl.duration || 0) - 0.02));
      if (Math.abs(videoEl.currentTime - target) < 0.01 && videoEl.readyState >= 2) {
        resolve();
        return;
      }
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          videoEl.removeEventListener('seeked', onSeeked);
          resolve();
        }
      }, 2500);
      const onSeeked = () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve();
        }
      };
      videoEl.addEventListener('seeked', onSeeked, { once: true });
      videoEl.currentTime = target;
    });
  }

  async function seekVideoTo(sec) {
    if (!state.videoLoaded || state.isScanningVideo) return;
    const target = clamp(sec, 0, state.videoDuration);
    await waitSeek(el.video, target);
    el.videoScrubber.value = String(target);
    el.videoTimeReadout.textContent = `${formatTime(target)} / ${formatTime(state.videoDuration)}`;
    await runDetectionOnSource(el.video, {
      timeSec: target,
      useReId: state.enableReId && state.modelsLoaded.recognition,
    });
    drawTimelineChart();
    refreshInspectorUI(true);
  }

  async function runFullVideoScan() {
    if (!state.videoLoaded || state.isScanningVideo) return;

    const ok = await ensureDetectorLoaded(state.detector);
    if (!ok) return;
    if (state.enableReId) {
      await ensureReIdLoaded();
    }

    el.video.pause();
    stopLoop();
    clearSessionLog();

    state.isScanningVideo = true;
    state.cancelScanRequested = false;
    el.scanBanner.classList.remove('hidden');
    el.btnFullScan.disabled = true;
    el.btnPlayVideo.disabled = true;
    el.hudLiveText.textContent = 'جاري المسح';

    const sampleFps = Number(el.selectSampleFps.value) || 1;
    const step = 1 / sampleFps;
    const duration = state.videoDuration || el.video.duration || 0;
    const totalSteps = Math.max(1, Math.floor(duration / step) + 1);

    let stepIdx = 0;
    for (let t = 0; t <= duration && !state.cancelScanRequested; t += step) {
      await waitSeek(el.video, t);
      const dets = await runDetectionOnSource(el.video, {
        timeSec: t,
        useReId: state.enableReId,
      });

      let m = 0;
      let f = 0;
      let u = 0;
      for (const d of dets) {
        const lbl = getEffectiveClass(d.person).label;
        if (lbl === 'male') m++;
        else if (lbl === 'female') f++;
        else u++;
      }
      state.timeline.push({ t, male: m, female: f, uncertain: u });

      stepIdx++;
      const pct = Math.min(100, Math.round((stepIdx / totalSteps) * 100));
      el.scanFill.style.width = `${pct}%`;
      el.scanPct.textContent = `${pct}%`;
      el.scanLabel.textContent = `جاري المسح عند ${formatTime(t)} / ${formatTime(duration)}`;
      el.videoScrubber.value = String(t);
      el.videoTimeReadout.textContent = `${formatTime(t)} / ${formatTime(duration)}`;

      drawTimelineChart();
      // Yield to browser UI thread
      await new Promise((r) => setTimeout(r, 0));
    }

    state.isScanningVideo = false;
    el.scanBanner.classList.add('hidden');
    el.btnFullScan.disabled = false;
    el.btnPlayVideo.disabled = false;
    el.hudLiveText.textContent = 'مكتمل';

    refreshInspectorUI(true);
    drawTimelineChart();

    const { total, male, female } = getSummaryCounts();
    if (state.cancelScanRequested) {
      showToast(`تم إيقاف المسح — تم رصد ${total} أشخاص حتى الآن`);
    } else {
      showToast(`اكتمل المسح: ${total} أشخاص (${male} ذكور، ${female} إناث)`, 'success');
    }
  }

  function drawTimelineChart() {
    const canvas = el.timelineCanvas;
    const rect = el.timelineWrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const tCtx = canvas.getContext('2d');
    tCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    tCtx.clearRect(0, 0, w, h);

    if (!state.timeline.length || !state.videoDuration) {
      tCtx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim() || '#6e788a';
      tCtx.font = '12px "IBM Plex Sans Arabic", system-ui, sans-serif';
      tCtx.textAlign = 'center';
      tCtx.textBaseline = 'middle';
      tCtx.fillText('اضغط «مسح الفيديو بالكامل» لرسم الخط الزمني لتوزيع الذكور والإناث', w / 2, h / 2);
      return;
    }

    const maxTotal = Math.max(1, ...state.timeline.map((s) => s.male + s.female + s.uncertain));
    const barW = Math.max(3, (w / state.timeline.length) - 1);
    const padY = 8;
    const usableH = h - padY * 2;

    for (const s of state.timeline) {
      const x = (s.t / Math.max(state.videoDuration, 0.01)) * w;
      let cursorY = h - padY;

      const drawSeg = (count, color) => {
        if (!count) return;
        const segH = Math.max(3, (count / maxTotal) * usableH);
        tCtx.fillStyle = color;
        tCtx.fillRect(x, cursorY - segH, barW, segH);
        cursorY -= segH;
      };

      drawSeg(s.male, '#3b82f6');
      drawSeg(s.female, '#ec4899');
      drawSeg(s.uncertain, '#f59e0b');
    }

    // Playhead
    const playX = (el.video.currentTime / Math.max(state.videoDuration, 0.01)) * w;
    tCtx.strokeStyle = '#ffffff';
    tCtx.lineWidth = 2;
    tCtx.beginPath();
    tCtx.moveTo(playX, 0);
    tCtx.lineTo(playX, h);
    tCtx.stroke();
  }

    // Image Mode
  async function loadAndScanImage(src, labelText = 'الصورة') {
    stopCamera();
    el.video.pause();
    stopLoop();

    if (state.mode !== 'image') {
      switchMode('image');
    }

    clearSessionLog();
    el.hudLiveBadge.classList.remove('hidden');
    el.hudLiveText.textContent = 'تحليل صورة';
    const dot = el.hudLiveBadge.querySelector('.dot-live');
    if (dot) dot.classList.add('static');

    await new Promise((resolve) => {
      el.image.onload = resolve;
      el.image.onerror = () => {
        showToast('تعذر تحميل الصورة', 'error');
        resolve();
      };
      el.image.src = src;
    });

    if (!el.image.naturalWidth) return;

    state.imageUrl = src;
    state.imageLoaded = true;
    el.btnRescanImage.disabled = false;
    el.btnSaveSnapshot.disabled = false;
    updateStageVisibility();

    // Try SSD for higher group accuracy if not previously blocked; otherwise seamlessly use TinyFaceDetector
    const preferredDetector = state.detector === 'ssd' ? 'ssd' : (state.modelsLoaded.ssd ? 'ssd' : 'tiny');
    const usedDetector = await ensureDetectorLoaded(preferredDetector);
    await runDetectionOnSource(el.image, {
      timeSec: 0,
      useReId: false,
      detectorOverride: usedDetector || 'tiny',
    });
    refreshInspectorUI(true);

    const { total, male, female } = getSummaryCounts();
    if (total > 0) {
      showToast(`تم فحص ${labelText}: ${formatSummaryAr(total, male, female)}`, 'success');
    } else {
      showToast('لم يتم رصد وجوه واضحة — جرّب خفض حساسية كشف الوجه من الإعدادات');
    }
  }

  // Snapshot Export (burns annotations + Arabic pills cleanly at full resolution!)
  function saveAnnotatedSnapshot() {
    const sourceEl = getActiveSourceElement();
    if (!sourceEl) return;

    const srcW = sourceEl.videoWidth || sourceEl.naturalWidth;
    const srcH = sourceEl.videoHeight || sourceEl.naturalHeight;
    if (!srcW || !srcH) return;

    const out = document.createElement('canvas');
    out.width = srcW;
    out.height = srcH;
    const oCtx = out.getContext('2d');

    const isMirrored = state.mode === 'camera' && state.mirrorCamera;
    oCtx.save();
    if (isMirrored) {
      oCtx.translate(srcW, 0);
      oCtx.scale(-1, 1);
    }
    oCtx.drawImage(sourceEl, 0, 0, srcW, srcH);
    oCtx.restore();

    const fontScale = Math.max(1, srcW / 720);
    renderDetectionsOnCanvas(
      oCtx,
      sourceEl,
      state.currentDetections,
      { offsetX: 0, offsetY: 0, drawW: srcW, drawH: srcH, scale: 1 },
      isMirrored,
      fontScale
    );

    const link = document.createElement('a');
    link.download = `rasd-snapshot-${Date.now()}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
    showToast('تم حفظ اللقطة المصورة بالإطارات والتصنيفات', 'success');
  }

  // Report Exports
  function exportCSV() {
    if (!state.persons.length) return;
    const headers = ['الرقم التعريفي', 'التصنيف', 'نسبة الثقة (%)', 'العمر التقديري', 'أول ظهور', 'آخر ظهور', 'عدد الرصدات', 'تعديل يدوي'];
    const rows = state.persons.map((p) => {
      const eff = getEffectiveClass(p);
      return [
        p.id,
        LABELS_AR[eff.label],
        Math.round(eff.confidence * 100),
        Math.round(p.ageEma),
        formatTime(p.firstSeenSec),
        formatTime(p.lastSeenSec),
        p.sightings,
        p.manualOverride ? 'نعم' : 'لا',
      ].join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rasd-report-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('تم تصدير التقرير بصيغة CSV (متوافق مع Excel)', 'success');
  }

  function exportJSON() {
    if (!state.persons.length) return;
    const payload = {
      platform: 'Rasd Vision Platform',
      exportedAt: new Date().toISOString(),
      mode: state.mode,
      summary: getSummaryCounts(),
      settings: {
        detector: state.detector,
        confidenceThreshold: state.confThreshold,
        scoreThreshold: state.scoreThreshold,
        faceReId: state.enableReId,
      },
      persons: state.persons.map((p) => {
        const eff = getEffectiveClass(p);
        return {
          id: p.id,
          gender: eff.label,
          genderAr: LABELS_AR[eff.label],
          confidencePercent: Math.round(eff.confidence * 100),
          estimatedAge: Math.round(p.ageEma),
          firstSeenSec: Number(p.firstSeenSec.toFixed(2)),
          lastSeenSec: Number(p.lastSeenSec.toFixed(2)),
          sightings: p.sightings,
          manualOverride: Boolean(p.manualOverride),
        };
      }),
      timeline: state.timeline,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rasd-report-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('تم تصدير التقرير بصيغة JSON', 'success');
  }

  // Mode Switching & Visibility
  function updateStageVisibility() {
    el.emptyCamera.classList.add('hidden');
    el.emptyVideo.classList.add('hidden');
    el.emptyImage.classList.add('hidden');
    el.video.classList.add('hidden');
    el.image.classList.add('hidden');
    el.stageHud.classList.add('hidden');

    if (state.mode === 'camera') {
      if (state.cameraActive) {
        el.video.classList.remove('hidden');
        el.stageHud.classList.remove('hidden');
      } else {
        el.emptyCamera.classList.remove('hidden');
      }
    } else if (state.mode === 'video') {
      if (state.videoLoaded) {
        el.video.classList.remove('hidden');
        el.stageHud.classList.remove('hidden');
      } else {
        el.emptyVideo.classList.remove('hidden');
      }
    } else if (state.mode === 'image') {
      if (state.imageLoaded) {
        el.image.classList.remove('hidden');
        el.stageHud.classList.remove('hidden');
      } else {
        el.emptyImage.classList.remove('hidden');
      }
    }
  }

  function switchMode(newMode) {
    if (state.mode === newMode) return;
    if (state.isScanningVideo) {
      state.cancelScanRequested = true;
    }

    if (state.mode === 'camera' && state.cameraActive) {
      stopCamera();
    } else if (state.mode === 'video') {
      el.video.pause();
      stopLoop();
    }

    state.mode = newMode;
    el.modeTabs.forEach((tab) => {
      const active = tab.dataset.mode === newMode;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });

    const isScanner = newMode === 'camera' || newMode === 'video' || newMode === 'image';
    document.getElementById('view-scanner').classList.toggle('hidden', !isScanner);
    document.getElementById('view-people').classList.toggle('hidden', newMode !== 'people');
    document.getElementById('view-dashboard').classList.toggle('hidden', newMode !== 'dashboard');

    if (newMode === 'people' || newMode === 'dashboard') {
      if (window.RasdRecUI) window.RasdRecUI.syncVaultUI();
      return;
    }

    el.controlsCamera.classList.toggle('hidden', newMode !== 'camera');
    el.controlsVideo.classList.toggle('hidden', newMode !== 'video');
    el.controlsImage.classList.toggle('hidden', newMode !== 'image');
    el.timelinePanel.classList.toggle('hidden', !(newMode === 'video' && state.videoLoaded));

    if (newMode === 'video' && state.videoUrl) {
      el.video.srcObject = null;
      el.video.src = state.videoUrl;
      el.video.classList.remove('mirrored');
    }

    el.btnSaveSnapshot.disabled = !getActiveSourceElement();
    clearOverlay();
    updateHudModelPill();
    updateStageVisibility();
    refreshInspectorUI(true);
  }

  // Settings Drawer
  function toggleDrawer(open) {
    el.settingsDrawer.classList.toggle('open', open);
    el.drawerBackdrop.classList.toggle('open', open);
    el.settingsDrawer.setAttribute('aria-hidden', String(!open));
  }

  // Event Binding
  function bindEvents() {
    el.modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => switchMode(tab.dataset.mode));
    });

    // Camera
    el.btnToggleCamera.addEventListener('click', () => {
      if (state.cameraActive) stopCamera();
      else startCamera();
    });
    el.btnEmptyStartCamera.addEventListener('click', startCamera);
    el.btnEmptySwitchVideo.addEventListener('click', () => {
      switchMode('video');
      el.videoInput.click();
    });
    el.btnFlipCamera.addEventListener('click', async () => {
      state.facingMode = state.facingMode === 'user' ? 'environment' : 'user';
      if (state.cameraActive) await startCamera();
    });
    el.btnMirrorCamera.addEventListener('click', () => {
      state.mirrorCamera = !state.mirrorCamera;
      el.btnMirrorCamera.classList.toggle('toggle-on', state.mirrorCamera);
      el.video.classList.toggle('mirrored', state.mode === 'camera' && state.mirrorCamera);
      redrawCurrentOverlay();
    });

    // Video
    el.btnUploadVideo.addEventListener('click', () => el.videoInput.click());
    el.btnEmptyUploadVideo.addEventListener('click', () => el.videoInput.click());
    el.videoInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) {
        switchMode('video');
        loadVideoFile(file);
      }
      e.target.value = '';
    });

    el.btnPlayVideo.addEventListener('click', async () => {
      if (!state.videoLoaded || state.isScanningVideo) return;
      if (el.video.paused || el.video.ended) {
        if (el.video.ended) el.video.currentTime = 0;
        await el.video.play();
        startLiveLoop();
      } else {
        el.video.pause();
        stopLoop();
      }
    });

    el.video.addEventListener('play', () => {
      if (state.mode === 'video') {
        el.iconPlay.classList.add('hidden');
        el.iconPause.classList.remove('hidden');
        el.btnPlayText.textContent = 'إيقاف مؤقت';
      }
    });
    el.video.addEventListener('pause', () => {
      if (state.mode === 'video') {
        el.iconPlay.classList.remove('hidden');
        el.iconPause.classList.add('hidden');
        el.btnPlayText.textContent = 'تشغيل';
      }
    });
    el.video.addEventListener('timeupdate', () => {
      if (state.mode === 'video' && !state.isScanningVideo) {
        el.videoScrubber.value = String(el.video.currentTime);
        el.videoTimeReadout.textContent = `${formatTime(el.video.currentTime)} / ${formatTime(state.videoDuration)}`;
        drawTimelineChart();
      }
    });

    el.videoScrubber.addEventListener('input', () => {
      const val = Number(el.videoScrubber.value);
      el.videoTimeReadout.textContent = `${formatTime(val)} / ${formatTime(state.videoDuration)}`;
    });
    el.videoScrubber.addEventListener('change', () => {
      seekVideoTo(Number(el.videoScrubber.value));
    });

    el.timelineWrap.addEventListener('click', (e) => {
      if (!state.videoLoaded || !state.videoDuration || state.isScanningVideo) return;
      const rect = el.timelineWrap.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      seekVideoTo(ratio * state.videoDuration);
    });

    el.btnFullScan.addEventListener('click', runFullVideoScan);
    el.btnCancelScan.addEventListener('click', () => {
      state.cancelScanRequested = true;
    });

    // Image
    el.btnUploadImage.addEventListener('click', () => el.imageInput.click());
    el.btnEmptyUploadImage.addEventListener('click', () => el.imageInput.click());
    el.imageInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => loadAndScanImage(String(reader.result), file.name);
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    el.btnRescanImage.addEventListener('click', () => {
      if (state.imageUrl) loadAndScanImage(state.imageUrl, 'الصورة');
    });

    document.querySelectorAll('[data-sample]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.getAttribute('data-sample');
        const label = btn.textContent.trim();
        loadAndScanImage(src, label);
      });
    });

    // Shared Controls
    el.btnPrivacyBlur.addEventListener('click', () => {
      state.privacyBlur = !state.privacyBlur;
      el.btnPrivacyBlur.classList.toggle('toggle-on', state.privacyBlur);
      redrawCurrentOverlay();
      showToast(state.privacyBlur ? 'تم تفعيل تمويه الوجوه' : 'تم إلغاء تمويه الوجوه');
    });

    el.btnSaveSnapshot.addEventListener('click', saveAnnotatedSnapshot);

    // Drag and Drop on Stage
    ['dragenter', 'dragover'].forEach((evtName) => {
      el.mediaStage.addEventListener(evtName, (e) => {
        e.preventDefault();
        el.mediaStage.classList.add('drag-over');
        el.dropOverlay.classList.remove('hidden');
      });
    });
    ['dragleave', 'drop'].forEach((evtName) => {
      el.mediaStage.addEventListener(evtName, (e) => {
        e.preventDefault();
        if (evtName === 'drop' || !el.mediaStage.contains(e.relatedTarget)) {
          el.mediaStage.classList.remove('drag-over');
          el.dropOverlay.classList.add('hidden');
        }
      });
    });
    el.mediaStage.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (file.type.startsWith('video/')) {
        switchMode('video');
        loadVideoFile(file);
      } else if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = () => loadAndScanImage(String(reader.result), file.name);
        reader.readAsDataURL(file);
      } else {
        showToast('يدعم المنصة ملفات الفيديو أو الصور فقط', 'error');
      }
    });

    // Filters & Export
    el.filterChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        state.filter = chip.dataset.filter;
        el.filterChips.forEach((c) => c.classList.toggle('active', c === chip));
        refreshInspectorUI(true);
      });
    });

    el.btnExportCsv.addEventListener('click', exportCSV);
    el.btnExportJson.addEventListener('click', exportJSON);
    el.btnClearLog.addEventListener('click', () => {
      clearSessionLog();
      showToast('تم مسح السجل');
    });

    // Settings Drawer
    el.btnSettings.addEventListener('click', () => toggleDrawer(true));
    el.btnCloseSettings.addEventListener('click', () => toggleDrawer(false));
    el.drawerBackdrop.addEventListener('click', () => toggleDrawer(false));

    el.settingDetector.addEventListener('change', async () => {
      state.detector = el.settingDetector.value;
      updateHudModelPill();
      await ensureDetectorLoaded(state.detector);
      showToast(`تم اختيار نموذج ${state.detector === 'ssd' ? 'SSD الدقيق' : 'Tiny السريع'}`);
    });

    el.settingConfThreshold.addEventListener('input', () => {
      const pct = Number(el.settingConfThreshold.value);
      state.confThreshold = pct / 100;
      el.valConfThreshold.textContent = `${pct}%`;
      redrawCurrentOverlay();
      refreshInspectorUI(true);
    });

    el.settingScoreThreshold.addEventListener('input', () => {
      const val = Number(el.settingScoreThreshold.value);
      state.scoreThreshold = val;
      el.valScoreThreshold.textContent = val.toFixed(2);
    });

    el.settingReId.addEventListener('change', () => {
      state.enableReId = el.settingReId.checked;
      if (state.enableReId) ensureReIdLoaded();
    });

    el.settingShowId.addEventListener('change', () => {
      state.showId = el.settingShowId.checked;
      redrawCurrentOverlay();
    });
    el.settingShowConf.addEventListener('change', () => {
      state.showConf = el.settingShowConf.checked;
      redrawCurrentOverlay();
    });
    el.settingShowAge.addEventListener('change', () => {
      state.showAge = el.settingShowAge.checked;
      redrawCurrentOverlay();
    });
    el.settingShowFps.addEventListener('change', () => {
      state.showFps = el.settingShowFps.checked;
      el.hudFpsPill.classList.toggle('hidden', !state.showFps);
    });

    // Theme toggle
    el.btnTheme.addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', state.theme);
      el.iconSun.classList.toggle('hidden', state.theme === 'light');
      el.iconMoon.classList.toggle('hidden', state.theme === 'dark');
      drawTimelineChart();
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        toggleDrawer(false);
      } else if (e.code === 'Space' && state.mode === 'video' && state.videoLoaded && !state.isScanningVideo) {
        const tag = document.activeElement?.tagName;
        if (tag !== 'BUTTON' && tag !== 'INPUT' && tag !== 'SELECT') {
          e.preventDefault();
          el.btnPlayVideo.click();
        }
      }
    });

    // Responsive ResizeObserver
    const ro = new ResizeObserver(() => {
      redrawCurrentOverlay();
      drawTimelineChart();
    });
    ro.observe(el.mediaStage);
    ro.observe(el.timelineWrap);
  }

  // Initialize
  function init() {
    bindEvents();
    if (window.RasdRecUI) {
      window.RasdRecUI.init({
        ensureModelsForRec: ensureReIdLoaded,
        showToast,
        onRecognitionChanged: async () => {
          state.renderedListHash = '';
          const src = getActiveSourceElement();
          if (src && (state.mode === 'image' || (state.mode === 'video' && el.video.paused))) {
            await runDetectionOnSource(src, { timeSec: state.mode === 'video' ? el.video.currentTime : 0 });
          } else {
            redrawCurrentOverlay();
          }
          refreshInspectorUI(true);
        },
      });
    }
    updateStageVisibility();
    loadBaseModels();
  }

  init();
})();
