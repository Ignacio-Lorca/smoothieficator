// Teleprompter functionality
document.addEventListener("DOMContentLoaded", () => {
  const teleprompter = document.getElementById("teleprompter");
  const songContent = document.getElementById("song-content");
  const scrollSpeedInput = document.getElementById("scroll-speed");
  const zoomLevelInput = document.getElementById("zoom-level");
  const startScrollBtn = document.getElementById("start-scroll");
  const stopScrollBtn = document.getElementById("stop-scroll");
  const resetScrollBtn = document.getElementById("reset-scroll");
  const toggleFullscreenBtn = document.getElementById("toggle-fullscreen");
  const appContainer = document.getElementById("app-container");
  const speedValueDisplay = document.querySelector(".speed-value");
  const zoomValueDisplay = document.querySelector(".zoom-value");
  const topBar = document.getElementById("top-bar");

  // Scroll state
  let isScrolling = false;
  let timelinePositionPx = 0;

  // Song navigation state
  let savedSongs = [];
  let currentSongIndex = -1;

  // Edit mode state
  let isEditMode = false;
  let editBody = null;
  let editPasteHandler = null;
  let editKeydownHandler = null;
  let editContextMenuHandler = null;
  let editContextDismissHandler = null;
  let editContextScrollHandler = null;
  let editContextMenuEl = null;
  let editSavedRange = null;

  // Flag to indicate navigation in progress (to prevent duplicate saves)
  window.navigationInProgress = false;

  // Zoom state
  let currentZoomLevel = 100; // Default zoom level in percentage
  let visualRafId = null;

  function getScrollPlane() {
    return (
      songContent?.querySelector(".song-scroll-plane") ||
      songContent?.querySelector(".song-body") ||
      songContent
    );
  }

  function maxTimelinePosition() {
    const plane = getScrollPlane();
    const viewport =
      songContent?.querySelector(".song-scroll-viewport") || teleprompter;
    const endMarker = plane?.querySelector(".song-end-marker");
    const available = viewport?.clientHeight || teleprompter.clientHeight;

    // Cap scroll so SONG END stays fully visible at the bottom of the viewport
    // (cannot be translated up and off-screen).
    if (plane && endMarker && available > 0) {
      const markerBottomInPlane =
        endMarker.offsetTop + endMarker.offsetHeight;
      return Math.max(0, markerBottomInPlane - available);
    }

    const contentHeight =
      plane?.scrollHeight || songContent?.scrollHeight || teleprompter.scrollHeight;
    return Math.max(0, contentHeight - available);
  }

  function clampTimelinePosition(positionPx) {
    return Math.max(0, Math.min(maxTimelinePosition(), positionPx));
  }

  // Local scroll speed: px/ms = speed/250 → seconds = 0.25 * maxPx / speed
  function formatDurationEstimate(totalSeconds) {
    const secs = Math.max(0, Math.floor(totalSeconds));
    const minutes = Math.floor(secs / 60);
    const rem = secs % 60;
    return `~${minutes}:${String(rem).padStart(2, "0")}`;
  }

  function updateScrollDurationEstimate() {
    const desktopEstimate = document.getElementById("scroll-duration-estimate");
    const mobileEstimate = document.getElementById(
      "mobile-scroll-duration-estimate"
    );
    const targets = [desktopEstimate, mobileEstimate].filter(Boolean);

    const speed = parseInt(scrollSpeedInput?.value, 10) || 8;
    const maxPx = maxTimelinePosition();
    const hasSong = !!document.querySelector("#song-content .song-header");

    let text = "—";
    if (hasSong && maxPx > 0 && speed > 0) {
      text = formatDurationEstimate((0.25 * maxPx) / speed);
    }

    targets.forEach((el) => {
      el.textContent = text;
    });
  }

  window.updateScrollDurationEstimate = updateScrollDurationEstimate;

  let lastPlayProgressRatio = 0;

  function setTimelinePosition(positionPx) {
    timelinePositionPx = clampTimelinePosition(positionPx);
    const plane = getScrollPlane();
    if (plane) {
      plane.style.transform = `translateY(${-timelinePositionPx}px)`;
    }
    // Keep native scroll neutral so transform is the single render path.
    if (teleprompter.scrollTop !== 0) {
      teleprompter.scrollTop = 0;
    }

    if (window.songPlayCount && !isEditMode) {
      const maxPos = maxTimelinePosition();
      const ratio = maxPos > 0 ? timelinePositionPx / maxPos : 0;
      // Seeking back near top after progress → new pass can count again
      if (lastPlayProgressRatio > 0.05 && ratio <= 0.01) {
        window.songPlayCount.onTimelineReset();
      } else if (
        typeof window.songPlayCount.noteTimelineProgress === "function" &&
        ratio > 0.01
      ) {
        window.songPlayCount.noteTimelineProgress(ratio);
      }
      lastPlayProgressRatio = ratio;
    }
  }

  function getStoredSongs() {
    if (window.songStorage && typeof window.songStorage.readLocalCache === "function") {
      return window.songStorage.readLocalCache();
    }
    return {};
  }

  function findStoredSongByDisplay(savedSongs) {
    const entries = Object.entries(savedSongs || {});
    const syncId =
      window.currentDisplayedSongId ||
      window.currentDisplayedSong?.syncId ||
      null;
    const storageId = window.currentDisplayedSong?.__songId || null;

    if (syncId) {
      const bySync = entries.find(
        ([id, song]) => song.syncId === syncId || id === syncId
      );
      if (bySync) return bySync;
    }
    if (storageId && savedSongs[storageId]) {
      return [storageId, savedSongs[storageId]];
    }

    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();
    if (currentTitle && currentArtist) {
      return (
        entries.find(
          ([, song]) =>
            song.title === currentTitle && song.artist === currentArtist
        ) || null
      );
    }
    return null;
  }

  async function saveSongRecord(id, song) {
    if (window.songStorage && typeof window.songStorage.saveSong === "function") {
      return window.songStorage.saveSong(id, song);
    }
    if (window.songStorage && typeof window.songStorage.saveSongs === "function") {
      const songs = getStoredSongs();
      songs[id] = song;
      return window.songStorage.saveSongs(songs);
    }
    return false;
  }

  function getCurrentSongKey() {
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();
    if (!currentTitle || !currentArtist) return "";
    return `${currentTitle}::${currentArtist}`;
  }

  let lastScrollTickMs = 0;

  function speedPxPerMs(speedValue) {
    return (parseInt(speedValue, 10) || 8) / 250;
  }

  function renderLocalScroll(nowMs) {
    if (isScrolling && !isEditMode) {
      const elapsed = lastScrollTickMs ? Math.max(0, nowMs - lastScrollTickMs) : 0;
      const next =
        timelinePositionPx + elapsed * speedPxPerMs(scrollSpeedInput?.value);
      const maxPos = maxTimelinePosition();
      if (next >= maxPos) {
        setTimelinePosition(maxPos);
        handleReachedEnd();
      } else {
        setTimelinePosition(next);
      }
    }
    lastScrollTickMs = nowMs;
    visualRafId = requestAnimationFrame(renderLocalScroll);
  }

  function startVisualLoop() {
    if (visualRafId) cancelAnimationFrame(visualRafId);
    lastScrollTickMs = 0;
    visualRafId = requestAnimationFrame(renderLocalScroll);
  }

  // Initialize scroll controls
  startScrollBtn.addEventListener("click", startScrolling);
  stopScrollBtn.addEventListener("click", stopScrolling);
  resetScrollBtn.addEventListener("click", resetScroll);
  toggleFullscreenBtn.addEventListener("click", toggleFullscreen);

  // Initialize zoom controls
  if (zoomLevelInput && zoomValueDisplay) {
    zoomLevelInput.addEventListener("input", () => {
      currentZoomLevel = parseInt(zoomLevelInput.value);
      updateZoom();
      scheduleZoomSave();
    });

    // Initialize zoom display
    updateZoom();
  }

  // Update speed display when slider changes
  scrollSpeedInput.addEventListener("input", () => {
    if (speedValueDisplay) {
      speedValueDisplay.textContent = scrollSpeedInput.value;
    }

    // Save scroll speed for current song
    scheduleSpeedSave();
    updateScrollDurationEstimate();
  });

  // Keyboard controls
  document.addEventListener("keydown", handleKeyDown);

  // Handle song loaded event
  window.addEventListener("songLoaded", function () {
    resetScroll();
    loadSavedSongs(); // Update the saved songs array and current index
    loadZoomLevelForCurrentSong(); // Load the zoom level for the song
    // Layout may settle after fonts/zoom; refresh estimate next frame
    requestAnimationFrame(() => {
      updateScrollDurationEstimate();
    });
  });

  document.addEventListener("welcomeShown", () => {
    updateScrollDurationEstimate();
  });

  window.addEventListener("resize", () => {
    updateScrollDurationEstimate();
  });

  function startScrolling() {
    // Don't allow scrolling in edit mode
    if (isEditMode || isScrolling) return;

    isScrolling = true;

    // Show stop button, hide start button
    startScrollBtn.classList.add("hidden");
    stopScrollBtn.classList.remove("hidden");

    if (
      window.songPlayCount &&
      typeof window.songPlayCount.armPlayPass === "function"
    ) {
      window.songPlayCount.armPlayPass();
    }
  }

  function stopScrolling() {
    if (!isScrolling) return;

    isScrolling = false;

    // Show start button, hide stop button
    startScrollBtn.classList.remove("hidden");
    stopScrollBtn.classList.add("hidden");
  }

  function resetScroll() {
    // Stop scrolling if active
    stopScrolling();

    // Scroll to top
    setTimelinePosition(0);
    if (
      window.songPlayCount &&
      typeof window.songPlayCount.onTimelineReset === "function"
    ) {
      window.songPlayCount.onTimelineReset();
    }
    lastPlayProgressRatio = 0;
  }

  function handleReachedEnd() {
    if (
      !isEditMode &&
      window.songPlayCount &&
      typeof window.songPlayCount.noteReachedEnd === "function"
    ) {
      window.songPlayCount.noteReachedEnd();
    }
    stopScrolling();
  }

  startVisualLoop();

  function shouldHandleManualSeekInput() {
    if (isEditMode) return false;
    if (document.querySelector(".fullscreen-songs-view")) return false;
    return true;
  }

  let lastTouchY = null;
  let touchGestureActive = false;

  teleprompter.addEventListener(
    "wheel",
    (event) => {
      if (!shouldHandleManualSeekInput()) return;
      event.preventDefault();
      const delta = event.deltaY;
      if (!Number.isFinite(delta) || delta === 0) return;
      setTimelinePosition(timelinePositionPx + delta);
    },
    { passive: false }
  );
  teleprompter.addEventListener(
    "touchstart",
    (event) => {
      if (!shouldHandleManualSeekInput()) return;
      if (!event.touches || event.touches.length === 0) return;
      touchGestureActive = true;
      lastTouchY = event.touches[0].clientY;
    },
    { passive: true }
  );
  teleprompter.addEventListener(
    "touchmove",
    (event) => {
      if (!touchGestureActive || !shouldHandleManualSeekInput()) return;
      if (!event.touches || event.touches.length === 0) return;
      const touchY = event.touches[0].clientY;
      if (!Number.isFinite(lastTouchY)) {
        lastTouchY = touchY;
        return;
      }
      const delta = (lastTouchY - touchY) * 1.1;
      lastTouchY = touchY;
      if (!Number.isFinite(delta) || delta === 0) return;
      event.preventDefault();
      setTimelinePosition(timelinePositionPx + delta);
    },
    { passive: false }
  );
  const endTouchSeek = () => {
    touchGestureActive = false;
    lastTouchY = null;
  };
  teleprompter.addEventListener("touchend", endTouchSeek, { passive: true });
  teleprompter.addEventListener("touchcancel", endTouchSeek, { passive: true });

  // Update zoom level and apply to song content
  function updateZoom() {
    if (zoomValueDisplay) {
      zoomValueDisplay.textContent = currentZoomLevel + "%";
    }

    // Apply zoom to the song content
    const songContentElement = document.getElementById("song-content");
    if (songContentElement) {
      // Calculate the font size based on zoom level
      // Base font size is 1.8rem, scale it based on zoom percentage
      const baseFontSize = 1.8;
      const scaledFontSize = (baseFontSize * currentZoomLevel) / 100;
      songContentElement.style.fontSize = scaledFontSize + "rem";

      // Also scale chord font size proportionally
      const chords = songContentElement.querySelectorAll(".chord");
      const baseChordSize = 1.9; // Base chord size is 1.9rem
      const scaledChordSize = (baseChordSize * currentZoomLevel) / 100;
      chords.forEach((chord) => {
        chord.style.fontSize = scaledChordSize + "rem";
      });
    }

    updateScrollDurationEstimate();
  }

  window.applyTeleprompterZoom = updateZoom;
  window.reapplyTimelinePosition = function () {
    setTimelinePosition(timelinePositionPx);
  };

  // Save current zoom level for the displayed song
  let zoomSaveTimer = null;
  let speedSaveTimer = null;

  function scheduleZoomSave() {
    clearTimeout(zoomSaveTimer);
    zoomSaveTimer = setTimeout(() => {
      saveZoomLevelForCurrentSong();
    }, 400);
  }

  function scheduleSpeedSave() {
    clearTimeout(speedSaveTimer);
    speedSaveTimer = setTimeout(() => {
      saveScrollSpeedForCurrentSong();
    }, 400);
  }

  function saveZoomLevelForCurrentSong() {
    if (window.navigationInProgress) return;
    const savedSongs = getStoredSongs();
    const match = findStoredSongByDisplay(savedSongs);
    if (!match) return;
    const [id, song] = match;
    song.zoomLevel = currentZoomLevel;
    savedSongs[id] = song;
    saveSongRecord(id, song);
  }

  // Load zoom level for the current song
  function loadZoomLevelForCurrentSong() {
    const savedSongs = getStoredSongs();
    const match = findStoredSongByDisplay(savedSongs);
    if (match) {
      const song = match[1];
            if (song.zoomLevel) {
              currentZoomLevel = song.zoomLevel;
              if (zoomLevelInput) {
                zoomLevelInput.value = currentZoomLevel;
              }
              updateZoom();
              return;
      }
    }

    // If no saved zoom level found, use default
    currentZoomLevel = 100;
    if (zoomLevelInput) {
      zoomLevelInput.value = currentZoomLevel;
    }
    updateZoom();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      // Exit fullscreen
      document
        .exitFullscreen()
        .then(() => {
          appContainer.classList.remove("fullscreen");
        })
        .catch((err) => {
          console.error(`Error exiting fullscreen: ${err.message}`);
        });
    } else {
      // Enter fullscreen
      appContainer
        .requestFullscreen()
        .then(() => {
          appContainer.classList.add("fullscreen");
        })
        .catch((err) => {
          console.error(
            `Error attempting to enable fullscreen: ${err.message}`
          );
        });
    }
  }

  function promoteBrowserEditNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    if (
      node.classList.contains("lyric-line") ||
      node.classList.contains("chord-line") ||
      node.classList.contains("section-title") ||
      node.classList.contains("spacer")
    ) {
      return;
    }
    if (node.tagName === "DIV" || node.tagName === "P") {
      if (node.querySelector(".chord")) {
        node.className = "chord-line";
      } else {
        node.className = "lyric-line";
        if (!(node.textContent || "").trim() && !node.querySelector("br")) {
          node.innerHTML = "<br>";
        }
      }
    }
  }

  // contentEditable often inserts bare text nodes / unclassed <div>s; extract only
  // reads element children, so wrap orphans before any raw read or Enter/paste.
  function normalizeEditDomStructure() {
    if (!editBody) return;

    const snapshot = Array.from(editBody.childNodes);
    let pending = [];

    const flushPending = (beforeNode) => {
      if (pending.length === 0) return;
      const lyric = document.createElement("div");
      lyric.className = "lyric-line";
      pending.forEach((n) => lyric.appendChild(n));
      const text = (lyric.textContent || "").replace(/\u00a0/g, " ");
      if (!text.trim() && !lyric.querySelector("br")) {
        lyric.innerHTML = "<br>";
      }
      if (beforeNode) {
        editBody.insertBefore(lyric, beforeNode);
      } else {
        editBody.appendChild(lyric);
      }
      pending = [];
    };

    snapshot.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.textContent === "") {
          node.remove();
          return;
        }
        pending.push(node);
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === "BR") {
        pending.push(node);
        return;
      }
      flushPending(node);
      if (node.nodeType === Node.ELEMENT_NODE) {
        promoteBrowserEditNode(node);
      }
    });
    flushPending(null);
  }

  function getEditRawContent() {
    if (editBody) {
      normalizeEditDomStructure();
    }
    if (
      editBody &&
      window.songRender &&
      typeof window.songRender.extractRawContentFromDom === "function"
    ) {
      return window.songRender.extractRawContentFromDom(editBody);
    }
    if (window.currentDisplayedSong && window.currentDisplayedSong.content) {
      return window.currentDisplayedSong.content;
    }
    return "";
  }

  function rebuildEditableBody(taggedContent) {
    if (
      !editBody ||
      !window.songRender ||
      typeof window.songRender.renderSongBodyOnly !== "function"
    ) {
      return;
    }
    window.songRender.renderSongBodyOnly(taggedContent, editBody, {
      forceNameOnly: true,
      editableSpacers: true,
    });
  }

  function rawFromLineEl(lineEl) {
    if (
      window.songRender &&
      typeof window.songRender.lineElToRaw === "function"
    ) {
      return window.songRender.lineElToRaw(lineEl);
    }
    return (lineEl?.textContent || "").replace(/\u00a0/g, " ");
  }

  function getTopLevelEditLine(node) {
    if (!editBody || !node) return null;
    if (node === editBody) return null;
    let current = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (current && current !== editBody && current.parentElement !== editBody) {
      current = current.parentElement;
    }
    if (current && current.parentElement === editBody) return current;
    return null;
  }

  function measureOffsetInLine(lineEl, focusNode, focusOffset) {
    if (!lineEl) return 0;

    // Section raw is [Label] while the DOM shows Label only
    if (lineEl.classList.contains("section-title")) {
      const label = (lineEl.textContent || "").replace(/\u00a0/g, " ").trim();
      const taggedLen = `[${label}]`.length;
      if (focusNode === lineEl) {
        return focusOffset <= 0 ? 0 : taggedLen;
      }
      try {
        const range = document.createRange();
        range.selectNodeContents(lineEl);
        range.setEnd(focusNode, focusOffset);
        const visible = range.toString().replace(/\u00a0/g, " ").length;
        return Math.min(1 + visible, taggedLen);
      } catch {
        return taggedLen;
      }
    }

    const isChordish =
      lineEl.classList.contains("chord-line") || !!lineEl.querySelector(".chord");

    if (!isChordish) {
      try {
        const range = document.createRange();
        range.selectNodeContents(lineEl);
        range.setEnd(focusNode, focusOffset);
        return range.toString().replace(/\u00a0/g, " ").length;
      } catch {
        return rawFromLineEl(lineEl).length;
      }
    }

    let offset = 0;
    let stopped = false;

    const visit = (node) => {
      if (stopped) return;
      if (node === focusNode) {
        if (node.nodeType === Node.TEXT_NODE) {
          offset += Math.min(focusOffset, (node.textContent || "").length);
        } else if (node.classList?.contains("chord")) {
          const name = node.textContent || "";
          offset += focusOffset > 0 ? `[ch]${name}[/ch]`.length : 0;
        }
        stopped = true;
        return;
      }

      if (node.nodeType === Node.TEXT_NODE) {
        offset += (node.textContent || "").length;
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;

      if (node.classList.contains("chord-diagram")) return;

      if (node.classList.contains("chord")) {
        if (node.contains(focusNode)) {
          const name = node.textContent || "";
          offset += "[ch]".length;
          for (const child of node.childNodes) {
            visit(child);
            if (stopped) return;
          }
          if (!stopped) {
            offset += "[/ch]".length;
            stopped = true;
          }
          return;
        }
        offset += `[ch]${node.textContent || ""}[/ch]`.length;
        return;
      }

      if (node.classList.contains("chord-block")) {
        for (const child of node.childNodes) {
          visit(child);
          if (stopped) return;
        }
        return;
      }

      for (const child of node.childNodes) {
        visit(child);
        if (stopped) return;
      }
    };

    visit(lineEl);
    return offset;
  }

  function measurePointInRaw(focusNode, focusOffset) {
    if (!editBody || !focusNode) return 0;

    const children = Array.from(editBody.children);
    if (children.length === 0) return 0;

    // Selection directly on editBody: offset is a childNode index
    if (focusNode === editBody) {
      const childNodes = Array.from(editBody.childNodes);
      const stopAt = Math.min(focusOffset, childNodes.length);
      let charIndex = 0;
      for (let i = 0; i < stopAt; i++) {
        const n = childNodes[i];
        if (n.nodeType === Node.ELEMENT_NODE && n.parentElement === editBody) {
          charIndex += rawFromLineEl(n).length + 1;
        }
      }
      return charIndex;
    }

    const lineEl = getTopLevelEditLine(focusNode);
    if (!lineEl) {
      let charIndex = 0;
      for (let i = 0; i < children.length; i++) {
        charIndex += rawFromLineEl(children[i]).length;
        if (i < children.length - 1) charIndex += 1;
      }
      return charIndex;
    }

    const lineIndex = children.indexOf(lineEl);
    if (lineIndex < 0) return 0;

    let charIndex = 0;
    for (let i = 0; i < lineIndex; i++) {
      charIndex += rawFromLineEl(children[i]).length + 1;
    }

    let node = focusNode;
    let offset = focusOffset;
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName === "BR") {
      node = lineEl;
      offset = 0;
    }

    return charIndex + Math.max(0, measureOffsetInLine(lineEl, node, offset));
  }

  function getCaretCharIndexInRaw() {
    // Normalize first so orphan typed text becomes real line elements
    const raw = getEditRawContent();
    if (!editBody) return raw.length;

    const selection = window.getSelection();
    if (
      !selection ||
      selection.rangeCount === 0 ||
      !editBody.contains(selection.anchorNode)
    ) {
      return raw.length;
    }

    return Math.min(
      measurePointInRaw(selection.anchorNode, selection.anchorOffset),
      raw.length
    );
  }

  function getEditSelectionRawRange() {
    const range = getEditContextRange();
    if (!editBody) {
      return { start: 0, end: 0, raw: "", selected: "" };
    }

    let startNode = null;
    let startOffset = 0;
    let endNode = null;
    let endOffset = 0;
    let hadRange = false;

    if (range && editBody.contains(range.commonAncestorContainer)) {
      startNode = range.startContainer;
      startOffset = range.startOffset;
      endNode = range.endContainer;
      endOffset = range.endOffset;
      hadRange = true;
    }

    // Normalize + extract after capturing endpoints (nodes usually survive wrap)
    const raw = getEditRawContent();

    let start;
    let end;
    if (
      hadRange &&
      startNode &&
      endNode &&
      editBody.contains(startNode) &&
      editBody.contains(endNode)
    ) {
      start = measurePointInRaw(startNode, startOffset);
      end = measurePointInRaw(endNode, endOffset);
    } else {
      const caret = Math.min(
        measurePointInRaw(
          window.getSelection()?.anchorNode,
          window.getSelection()?.anchorOffset || 0
        ),
        raw.length
      );
      start = caret;
      end = caret;
    }

    if (start > end) {
      const tmp = start;
      start = end;
      end = tmp;
    }
    start = Math.max(0, Math.min(start, raw.length));
    end = Math.max(0, Math.min(end, raw.length));

    return {
      start,
      end,
      raw,
      selected: raw.slice(start, end),
    };
  }

  function spliceRawRange(raw, start, end, insertText) {
    const lo = Math.max(0, Math.min(start, end, raw.length));
    const hi = Math.max(0, Math.min(Math.max(start, end), raw.length));
    const insert = insertText || "";
    return {
      merged: raw.slice(0, lo) + insert + raw.slice(hi),
      caretAfter: lo + insert.length,
    };
  }

  function stripSectionLabelBrackets(label) {
    let text = (label || "").trim();
    while (text.startsWith("[") && text.endsWith("]") && text.length > 2) {
      text = text.slice(1, -1).trim();
    }
    return text;
  }

  function buildSectionInsert(raw, start, end, label) {
    const before = raw.slice(0, start);
    const after = raw.slice(end);
    const needsLead = before.length > 0 && !before.endsWith("\n");
    const needsTrail = after.length > 0 && !after.startsWith("\n");
    return `${needsLead ? "\n" : ""}[${label}]${needsTrail ? "\n" : ""}`;
  }

  function setCaretInLineEl(lineEl, offset) {
    if (!lineEl || !editBody) return;
    const selection = window.getSelection();
    let target = Math.max(0, offset);

    // Map tagged [Label] offset back to visible Label text
    if (lineEl.classList.contains("section-title")) {
      const label = (lineEl.textContent || "").replace(/\u00a0/g, " ").trim();
      if (target <= 0) target = 0;
      else if (target >= `[${label}]`.length) target = label.length;
      else target = Math.min(Math.max(0, target - 1), label.length);
    }

    const isChordish =
      lineEl.classList.contains("chord-line") || !!lineEl.querySelector(".chord");

    if (!isChordish) {
      const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
      let remaining = target;
      let node = walker.nextNode();
      let lastText = null;
      while (node) {
        lastText = node;
        const len = node.textContent.length;
        if (remaining <= len) {
          const range = document.createRange();
          range.setStart(node, remaining);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
        remaining -= len;
        node = walker.nextNode();
      }
      const range = document.createRange();
      if (lastText) {
        range.setStart(lastText, lastText.textContent.length);
      } else {
        range.selectNodeContents(lineEl);
        range.collapse(true);
      }
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }

    // Chord lines: place caret in text gaps; treat [ch]…[/ch] as atomic units
    let remaining = target;
    for (const child of lineEl.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const len = child.textContent.length;
        if (remaining <= len) {
          const range = document.createRange();
          range.setStart(child, remaining);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
          return;
        }
        remaining -= len;
        continue;
      }
      if (child.nodeType === Node.ELEMENT_NODE) {
        const chordEl = child.classList.contains("chord")
          ? child
          : child.querySelector?.(".chord");
        if (chordEl) {
          const tagLen = `[ch]${chordEl.textContent || ""}[/ch]`.length;
          if (remaining <= tagLen) {
            const range = document.createRange();
            range.setStartAfter(child.classList.contains("chord-block") ? child : chordEl);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
            return;
          }
          remaining -= tagLen;
        }
      }
    }

    const range = document.createRange();
    range.selectNodeContents(lineEl);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function setCaretByCharIndex(charIndex) {
    if (!editBody) return;
    editBody.focus();
    const children = Array.from(editBody.children);
    if (children.length === 0) return;

    let remaining = Math.max(0, charIndex);
    for (let i = 0; i < children.length; i++) {
      const lineRaw = rawFromLineEl(children[i]);
      const lineLen = lineRaw.length;
      const isLast = i === children.length - 1;
      if (remaining <= lineLen || isLast) {
        setCaretInLineEl(children[i], Math.min(remaining, lineLen));
        return;
      }
      remaining -= lineLen + 1;
    }
  }

  function spliceRawAtCaret(insertText, caretIndex) {
    const raw = getEditRawContent();
    return spliceRawRange(raw, caretIndex, caretIndex, insertText);
  }

  // Capture caret BEFORE any DOM wipe; never re-measure after selection is gone.
  function normalizeEditableBodyKeepingCaret(preferredCaretIndex) {
    const caret =
      typeof preferredCaretIndex === "number"
        ? preferredCaretIndex
        : getCaretCharIndexInRaw();
    const raw = getEditRawContent();
    rebuildEditableBody(raw);
    setCaretByCharIndex(caret);
  }

  function applyRawEdit(merged, caretAfter) {
    editSavedRange = null;
    rebuildEditableBody(merged);
    setCaretByCharIndex(caretAfter);
  }

  function insertChordAtSelection(prefilledName) {
    if (!editBody) return;
    let chordName =
      typeof prefilledName === "string" ? prefilledName.trim() : "";
    if (!chordName) {
      chordName = (prompt("Chord name (e.g. Am, F#m7):") || "").trim();
    }
    if (!chordName) return;
    const tag = `[ch]${chordName}[/ch]`;
    const { start, end, raw } = getEditSelectionRawRange();
    const { merged, caretAfter } = spliceRawRange(raw, start, end, tag);
    applyRawEdit(merged, caretAfter);
  }

  function insertSectionAtSelection(prefilledLabel) {
    if (!editBody) return;
    let label =
      typeof prefilledLabel === "string" ? prefilledLabel.trim() : "";
    if (!label) {
      label = (prompt("Section name (e.g. Verse 1, Chorus):", "Verse 1") || "").trim();
    }
    if (!label) return;
    label = stripSectionLabelBrackets(label);
    if (!label) return;
    const { start, end, raw } = getEditSelectionRawRange();
    const block = buildSectionInsert(raw, start, end, label);
    const { merged, caretAfter } = spliceRawRange(raw, start, end, block);
    applyRawEdit(merged, caretAfter);
  }

  function restoreEditSelection(range) {
    if (!range) return;
    const selection = window.getSelection();
    selection.removeAllRanges();
    try {
      selection.addRange(range);
    } catch {
      /* range may be stale */
    }
  }

  function hideEditContextMenu() {
    if (editContextMenuEl) {
      editContextMenuEl.remove();
      editContextMenuEl = null;
    }
    if (editContextDismissHandler) {
      document.removeEventListener("mousedown", editContextDismissHandler, true);
      editContextDismissHandler = null;
    }
    // Drop saved range on dismiss so toolbar Insert uses the live caret
    editSavedRange = null;
  }

  function getEditContextRange() {
    const selection = window.getSelection();
    // Prefer live selection (menu click restores before invoking actions)
    if (
      selection &&
      selection.rangeCount > 0 &&
      selection.anchorNode &&
      editBody &&
      editBody.contains(selection.anchorNode)
    ) {
      try {
        return selection.getRangeAt(0).cloneRange();
      } catch {
        /* fall through */
      }
    }
    if (editSavedRange) {
      restoreEditSelection(editSavedRange);
      try {
        return editSavedRange.cloneRange();
      } catch {
        return null;
      }
    }
    return null;
  }

  function makeChordFromSelection() {
    if (!editBody) return;

    const { start, end, raw, selected } = getEditSelectionRawRange();
    let name = selected.trim();
    if (!name) {
      name = (prompt("Chord name (e.g. Am, F#m7):") || "").trim();
    }
    if (!name) return;

    const tag = `[ch]${name}[/ch]`;
    const { merged, caretAfter } = spliceRawRange(raw, start, end, tag);
    applyRawEdit(merged, caretAfter);
  }

  function makeSectionFromSelection() {
    if (!editBody) return;

    const { start, end, raw, selected } = getEditSelectionRawRange();
    let label = stripSectionLabelBrackets(selected);
    if (!label) {
      const lineStart = raw.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const lineEndIdx = raw.indexOf("\n", end);
      const lineEnd = lineEndIdx === -1 ? raw.length : lineEndIdx;
      const lineText = stripSectionLabelBrackets(raw.slice(lineStart, lineEnd));
      label = (
        prompt("Section name (e.g. Verse 1, Chorus):", lineText || "Verse 1") ||
        ""
      ).trim();
      label = stripSectionLabelBrackets(label);
    }
    if (!label) return;

    const block = buildSectionInsert(raw, start, end, label);
    const { merged, caretAfter } = spliceRawRange(raw, start, end, block);
    applyRawEdit(merged, caretAfter);
  }

  function makePlainTextFromSelection() {
    if (!editBody) return;

    const { start, end, raw } = getEditSelectionRawRange();
    const caret = start;

    const chordRe = /\[ch\](.*?)\[\/ch\]/g;
    let match;
    while ((match = chordRe.exec(raw)) !== null) {
      const tagStart = match.index;
      const tagEnd = tagStart + match[0].length;
      const overlaps =
        (caret >= tagStart && caret <= tagEnd) ||
        (start < tagEnd && end > tagStart);
      if (overlaps) {
        const { merged, caretAfter } = spliceRawRange(
          raw,
          tagStart,
          tagEnd,
          match[1]
        );
        applyRawEdit(merged, caretAfter);
        return;
      }
    }

    const lineStart = raw.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
    const lineEndIdx = raw.indexOf("\n", caret);
    const lineEnd = lineEndIdx === -1 ? raw.length : lineEndIdx;
    const lineRaw = raw.slice(lineStart, lineEnd);
    const sectionMatch = lineRaw.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      const label = sectionMatch[1].trim();
      const { merged, caretAfter } = spliceRawRange(
        raw,
        lineStart,
        lineEnd,
        label
      );
      applyRawEdit(merged, caretAfter);
    }
  }

  function showEditContextMenu(clientX, clientY, hasSelection) {
    hideEditContextMenu();

    const menu = document.createElement("div");
    menu.className = "edit-context-menu";
    menu.setAttribute("role", "menu");

    const addItem = (label, onClick) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "edit-context-menu-item";
      button.textContent = label;
      button.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const saved = editSavedRange;
        hideEditContextMenu();
        restoreEditSelection(saved);
        onClick();
      });
      menu.appendChild(button);
    };

    if (hasSelection) {
      addItem("Make chord", makeChordFromSelection);
      addItem("Make section", makeSectionFromSelection);
      addItem("Plain text", makePlainTextFromSelection);
    } else {
      addItem("Insert chord", insertChordAtSelection);
      addItem("Insert section", insertSectionAtSelection);
    }

    document.body.appendChild(menu);
    editContextMenuEl = menu;

    const pad = 8;
    const rect = menu.getBoundingClientRect();
    let left = clientX;
    let top = clientY;
    if (left + rect.width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (top + rect.height > window.innerHeight - pad) {
      top = Math.max(pad, window.innerHeight - rect.height - pad);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    editContextDismissHandler = (e) => {
      if (editContextMenuEl && !editContextMenuEl.contains(e.target)) {
        hideEditContextMenu();
      }
    };
    setTimeout(() => {
      document.addEventListener("mousedown", editContextDismissHandler, true);
    }, 0);
  }

  function handleEditContextMenu(event) {
    if (!isEditMode || !editBody) return;
    if (!editBody.contains(event.target)) return;

    event.preventDefault();
    const selection = window.getSelection();
    const hasSelection =
      !!selection &&
      selection.rangeCount > 0 &&
      !selection.isCollapsed &&
      editBody.contains(selection.anchorNode);

    editSavedRange = null;
    if (hasSelection) {
      try {
        editSavedRange = selection.getRangeAt(0).cloneRange();
      } catch {
        editSavedRange = null;
      }
    }

    showEditContextMenu(event.clientX, event.clientY, hasSelection);
  }

  function handleEditPaste(event) {
    if (!isEditMode || !editBody) return;
    event.preventDefault();
    const plain =
      (event.clipboardData || window.clipboardData)?.getData("text/plain") || "";
    if (!plain) return;

    let tagged = plain.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (typeof window.processChords === "function") {
      tagged = window.processChords(tagged, true);
    }

    // Snapshot live DOM (including unsaved typing) then splice at caret
    normalizeEditDomStructure();
    const caret = getCaretCharIndexInRaw();
    const raw = getEditRawContent();
    const index = Math.max(0, Math.min(Number(caret) || 0, raw.length));
    const before = raw.slice(0, index);
    const after = raw.slice(index);

    let insert = tagged;
    if (insert.includes("\n")) {
      const lead = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
      const trail = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
      insert = `${lead}${insert.replace(/^\n+/, "").replace(/\n+$/, "")}${trail}`;
    }

    let merged = before + insert + after;
    merged = merged.replace(/\n+$/, "");
    const caretAfter = Math.min(before.length + insert.length, merged.length);
    rebuildEditableBody(merged);
    requestAnimationFrame(() => {
      setCaretByCharIndex(caretAfter);
    });
  }

  function ensureLineHasCaretTarget(lineEl) {
    if (!lineEl) return;
    const hasText = (lineEl.textContent || "").replace(/\u00a0/g, "").trim();
    const hasChord = !!lineEl.querySelector(".chord");
    if (!hasText && !hasChord && !lineEl.querySelector("br")) {
      lineEl.innerHTML = "<br>";
    }
  }

  function splitEditLineAtCaret() {
    if (!editBody) return;
    normalizeEditDomStructure();

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;

    let lineEl = getTopLevelEditLine(selection.anchorNode);
    if (!lineEl) {
      // Caret on body or orphan — put a lyric line at the end and use it
      lineEl = document.createElement("div");
      lineEl.className = "lyric-line";
      lineEl.innerHTML = "<br>";
      editBody.appendChild(lineEl);
      const r = document.createRange();
      r.selectNodeContents(lineEl);
      r.collapse(true);
      selection.removeAllRanges();
      selection.addRange(r);
    }

    // Collapse selection so we split at a single point
    if (!selection.isCollapsed) {
      selection.collapseToStart();
    }

    const anchor = selection.anchorNode;
    const anchorOffset = selection.anchorOffset;

    // Range from caret → end of this line; move that into a new line after
    const tailRange = document.createRange();
    try {
      if (anchor === lineEl) {
        // Offset counts child nodes of the line
        const children = Array.from(lineEl.childNodes);
        if (anchorOffset < children.length) {
          tailRange.setStart(lineEl, anchorOffset);
        } else {
          tailRange.setStart(lineEl, lineEl.childNodes.length);
        }
      } else if (lineEl.contains(anchor)) {
        tailRange.setStart(anchor, anchorOffset);
      } else {
        tailRange.selectNodeContents(lineEl);
        tailRange.collapse(false);
      }
      tailRange.setEnd(lineEl, lineEl.childNodes.length);
    } catch {
      tailRange.selectNodeContents(lineEl);
      tailRange.collapse(false);
    }

    const fragment = tailRange.extractContents();
    const newLine = document.createElement("div");

    const tailHasChord =
      !!fragment.querySelector?.(".chord") ||
      /\[ch\]/.test(fragment.textContent || "");
    if (lineEl.classList.contains("chord-line") && tailHasChord) {
      newLine.className = "chord-line";
    } else if (lineEl.classList.contains("section-title")) {
      // Keep section on the first line; remainder becomes lyrics
      newLine.className = "lyric-line";
    } else {
      newLine.className = lineEl.classList.contains("spacer")
        ? "lyric-line"
        : lineEl.className || "lyric-line";
    }

    newLine.appendChild(fragment);
    ensureLineHasCaretTarget(lineEl);
    ensureLineHasCaretTarget(newLine);

    // If the first line was a spacer/empty chord shell, make it a lyric line
    if (
      lineEl.classList.contains("chord-line") &&
      !lineEl.querySelector(".chord") &&
      !(lineEl.textContent || "").trim()
    ) {
      lineEl.className = "lyric-line";
      ensureLineHasCaretTarget(lineEl);
    }

    lineEl.after(newLine);

    const caretRange = document.createRange();
    caretRange.selectNodeContents(newLine);
    caretRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(caretRange);
    newLine.scrollIntoView({ block: "nearest" });
  }

  function handleEditBodyKeydown(event) {
    if (!isEditMode || !editBody) return;

    if (event.key === "Escape") {
      if (editContextMenuEl) {
        event.preventDefault();
        event.stopPropagation();
        hideEditContextMenu();
        return;
      }
    }

    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      hideEditContextMenu();
      saveEditedSong();
      return;
    }

    if (event.key === "Enter") {
      hideEditContextMenu();
      event.preventDefault();
      event.stopPropagation();
      // Split the DOM line in place — do NOT extract/rebuild (that drops live typing)
      splitEditLineAtCaret();
    }
  }

  function cancelEditAndRedisplay() {
    exitEditMode();
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();
    if (window.currentDisplayedSong) {
      displaySavedSong(window.currentDisplayedSong);
      return;
    }
    const songs = loadSavedSongs();
    const match = findStoredSongByDisplay(getStoredSongs());
    if (match) {
      displaySavedSong({ ...match[1], __songId: match[0] });
    } else if (currentTitle && currentArtist) {
      const currentSong = songs.find(
        (song) => song.title === currentTitle && song.artist === currentArtist
      );
      if (currentSong) {
        displaySavedSong(currentSong);
      }
    }
  }

  // Enable WYSIWYG edit mode for the song content
  function enableEditMode() {
    const songHeader = document.querySelector(".song-header");
    if (!songHeader || isEditMode) return;

    const songBody = document.querySelector(".song-body");
    if (!songBody) return;

    isEditMode = true;
    stopScrolling();
    setTimelinePosition(0);
    if (songContent) {
      songContent.classList.add("is-editing");
    }

    document
      .querySelectorAll(".song-end-lead-in, .song-end-marker")
      .forEach((el) => {
        el.style.display = "none";
      });

    const editNotice = document.createElement("div");
    editNotice.classList.add("edit-mode-notice");

    const editModeTextContainer = document.createElement("div");
    editModeTextContainer.classList.add("edit-mode-text-container");

    const editModeText = document.createElement("span");
    editModeText.textContent = "Edit Mode";
    const shortcutInfo = document.createElement("small");
    shortcutInfo.textContent = "(Ctrl+Enter to save)";
    editModeText.appendChild(shortcutInfo);
    editModeTextContainer.appendChild(editModeText);

    const buttonsContainer = document.createElement("div");
    buttonsContainer.classList.add("buttons-container");

    const chordButton = document.createElement("button");
    chordButton.type = "button";
    chordButton.textContent = "Chord";
    chordButton.classList.add("edit-toolbar-button");
    chordButton.onclick = (e) => {
      e.preventDefault();
      insertChordAtSelection();
    };

    const sectionButton = document.createElement("button");
    sectionButton.type = "button";
    sectionButton.textContent = "Section";
    sectionButton.classList.add("edit-toolbar-button");
    sectionButton.onclick = (e) => {
      e.preventDefault();
      insertSectionAtSelection();
    };

    const acceptButton = document.createElement("button");
    acceptButton.type = "button";
    acceptButton.textContent = "Accept Changes";
    acceptButton.classList.add("accept-button");
    acceptButton.onclick = saveEditedSong;

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";
    cancelButton.classList.add("cancel-button");
    cancelButton.onclick = () => {
      if (confirm("Exit edit mode? Any unsaved changes will be lost.")) {
        cancelEditAndRedisplay();
      }
    };

    buttonsContainer.appendChild(chordButton);
    buttonsContainer.appendChild(sectionButton);
    buttonsContainer.appendChild(acceptButton);
    buttonsContainer.appendChild(cancelButton);

    editNotice.appendChild(editModeTextContainer);
    editNotice.appendChild(buttonsContainer);
    songContent.insertBefore(editNotice, songHeader.nextSibling);

    let rawContent = "";
    if (window.currentDisplayedSong && window.currentDisplayedSong.content != null) {
      rawContent = String(window.currentDisplayedSong.content);
    } else if (
      window.songRender &&
      typeof window.songRender.extractRawContentFromDom === "function"
    ) {
      rawContent = window.songRender.extractRawContentFromDom(songBody);
    }
    rawContent = rawContent.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    editBody = songBody;
    rebuildEditableBody(rawContent);
    editBody.contentEditable = "true";
    editBody.classList.add("song-body-editing");
    editBody.setAttribute("spellcheck", "false");

    editPasteHandler = handleEditPaste;
    editKeydownHandler = handleEditBodyKeydown;
    editContextMenuHandler = handleEditContextMenu;
    editContextScrollHandler = () => hideEditContextMenu();
    editBody.addEventListener("paste", editPasteHandler);
    // Capture so Enter is handled before browser inserts a rogue <div>
    editBody.addEventListener("keydown", editKeydownHandler, true);
    editBody.addEventListener("contextmenu", editContextMenuHandler);
    const editViewport = songContent?.querySelector(".song-scroll-viewport");
    if (editViewport) {
      editViewport.addEventListener("scroll", editContextScrollHandler, {
        passive: true,
      });
    }
    teleprompter.addEventListener("scroll", editContextScrollHandler, {
      passive: true,
    });
    window.addEventListener("scroll", editContextScrollHandler, true);

    if (editViewport) {
      editViewport.scrollTop = 0;
    }
    editBody.focus();
  }

  function findStoredSongEntry(savedSongs) {
    const entries = Object.entries(savedSongs || {});
    const syncId =
      window.currentDisplayedSongId ||
      window.currentDisplayedSong?.syncId ||
      null;
    const storageId = window.currentDisplayedSong?.__songId || null;

    if (syncId) {
      const bySync = entries.find(
        ([id, song]) => song.syncId === syncId || id === syncId
      );
      if (bySync) return bySync;
    }
    if (storageId && savedSongs[storageId]) {
      return [storageId, savedSongs[storageId]];
    }

      const songTitle = document.querySelector(".song-header h2")?.textContent;
      const songArtist = document
        .querySelector(".song-header h3")
        ?.textContent?.replace(/by\s+/i, "")
        .trim();
    if (songTitle && songArtist) {
      return (
        entries.find(
          ([, song]) => song.title === songTitle && song.artist === songArtist
        ) || null
      );
    }
    return null;
  }

  function refreshSongBodyAfterEdit(content) {
    const body = document.querySelector("#song-content .song-body");
    if (
      body &&
      window.songRender &&
      typeof window.songRender.renderSongBodyOnly === "function"
    ) {
      window.songRender.renderSongBodyOnly(content, body, {
        forceNameOnly: false,
        editableSpacers: false,
      });
    }

    document
      .querySelectorAll(".song-end-lead-in, .song-end-marker")
      .forEach((el) => {
        el.style.display = "";
      });

    if (typeof window.applyTeleprompterZoom === "function") {
      window.applyTeleprompterZoom();
    }
    if (typeof window.updateScrollDurationEstimate === "function") {
      window.updateScrollDurationEstimate();
    }
  }

  async function saveEditedSong() {
    if (!isEditMode || !editBody) return;

    const editedContent = getEditRawContent();
    const savedSongs = getStoredSongs();
    const match = findStoredSongEntry(savedSongs);

    if (!match) {
      alert("Could not find this song in the library. Changes were not saved.");
      return;
    }

    try {
        const [id, song] = match;
        song.content = editedContent;
        savedSongs[id] = song;

      const ok = await saveSongRecord(id, song);
      if (!ok) {
        alert("Save failed. Stay in edit mode and try again.");
        return;
      }

      savedSongs[id] = song;
        if (typeof window.updateLocalSongsCache === "function") {
          window.updateLocalSongsCache(savedSongs);
        }
        if (window.currentDisplayedSong) {
          window.currentDisplayedSong.content = editedContent;
        if (!window.currentDisplayedSong.__songId) {
          window.currentDisplayedSong.__songId = id;
        }
        if (song.syncId) {
          window.currentDisplayedSong.syncId = song.syncId;
          window.currentDisplayedSongId = song.syncId;
        }
      }

      exitEditMode();
      refreshSongBodyAfterEdit(editedContent);
    } catch (error) {
      console.error("Error saving edited song:", error);
      alert("Save failed. Stay in edit mode and try again.");
    }
  }

  function exitEditMode() {
    if (!isEditMode) return;
    isEditMode = false;

    hideEditContextMenu();
    editSavedRange = null;
    if (typeof window.updateMenuSongActions === "function") {
      window.updateMenuSongActions();
    }

    const editNotice = document.querySelector(".edit-mode-notice");
    if (editNotice) {
      editNotice.remove();
    }

    const editViewport = songContent?.querySelector(".song-scroll-viewport");
    if (editBody) {
      if (editPasteHandler) {
        editBody.removeEventListener("paste", editPasteHandler);
      }
      if (editKeydownHandler) {
        editBody.removeEventListener("keydown", editKeydownHandler, true);
      }
      if (editContextMenuHandler) {
        editBody.removeEventListener("contextmenu", editContextMenuHandler);
      }
      editBody.contentEditable = "false";
      editBody.classList.remove("song-body-editing");
      editBody = null;
    }
    if (editContextScrollHandler) {
      if (editViewport) {
        editViewport.removeEventListener("scroll", editContextScrollHandler);
      }
      teleprompter.removeEventListener("scroll", editContextScrollHandler);
      window.removeEventListener("scroll", editContextScrollHandler, true);
    }
    if (songContent) {
      songContent.classList.remove("is-editing");
    }
    editPasteHandler = null;
    editKeydownHandler = null;
    editContextMenuHandler = null;
    editContextScrollHandler = null;
  }

  window.enableEditMode = enableEditMode;
  window.startWysiwygEdit = enableEditMode;

  // Load saved songs
  function loadSavedSongs() {
    const localSongs = getStoredSongs();
    if (!localSongs || Object.keys(localSongs).length === 0) return [];
    // Convert from object to array with timestamps as keys
    savedSongs = Object.entries(localSongs).map(([timestamp, song]) => ({
      ...song,
      timestamp,
    }));

    // Sort by timestamp (newest first)
    savedSongs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    // If a song is currently displayed, find its index
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();

    const syncId =
      window.currentDisplayedSongId || window.currentDisplayedSong?.syncId;
    if (syncId) {
      currentSongIndex = savedSongs.findIndex(
        (song) => song.syncId === syncId || song.timestamp === syncId
      );
    } else if (currentTitle && currentArtist) {
      currentSongIndex = savedSongs.findIndex(
        (song) => song.title === currentTitle && song.artist === currentArtist
      );
    }

    return savedSongs;
  }

  function getNavigationSongList() {
    if (typeof window.getSongsInSortOrder === "function") {
      const sorted = window.getSongsInSortOrder();
      if (Array.isArray(sorted) && sorted.length > 0) {
        return sorted;
      }
    }
    return getUniqueSongs(loadSavedSongs());
  }

  function findNavigationIndex(uniqueSongs) {
    const syncId =
      window.currentDisplayedSongId || window.currentDisplayedSong?.syncId;
    const storageId = window.currentDisplayedSong?.__songId;
    if (syncId) {
      const bySync = uniqueSongs.findIndex(
        (song) => song.syncId === syncId || song.__songId === syncId
      );
      if (bySync >= 0) return bySync;
    }
    if (storageId) {
      const byId = uniqueSongs.findIndex(
        (song) => song.__songId === storageId || song.timestamp === storageId
      );
      if (byId >= 0) return byId;
    }
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();
    return uniqueSongs.findIndex(
      (song) => song.title === currentTitle && song.artist === currentArtist
    );
  }

  // Navigate to previous song
  function goToPreviousSong() {
    // Don't allow navigation in edit mode
    if (isEditMode) return;

    const uniqueSongs = getNavigationSongList();
    if (uniqueSongs.length === 0) return;

    let uniqueIndex = findNavigationIndex(uniqueSongs);

    if (uniqueIndex <= 0) {
      uniqueIndex = uniqueSongs.length - 1; // Wrap around to the last song
    } else {
      uniqueIndex--;
    }

    const prevSong = uniqueSongs[uniqueIndex];

    // Set navigation flag to prevent duplicate saves
    window.navigationInProgress = true;
    displaySavedSong(prevSong);
    setTimeout(() => {
      window.navigationInProgress = false;
    }, 500); // Increased timeout
  }

  // Make goToPreviousSong available globally for the navigation buttons
  window.goToPreviousSong = goToPreviousSong;

  // Navigate to next song
  function goToNextSong() {
    // Don't allow navigation in edit mode
    if (isEditMode) return;

    const uniqueSongs = getNavigationSongList();
    if (uniqueSongs.length === 0) return;

    let uniqueIndex = findNavigationIndex(uniqueSongs);

    if (uniqueIndex >= uniqueSongs.length - 1 || uniqueIndex === -1) {
      uniqueIndex = 0; // Wrap around to the first song
    } else {
      uniqueIndex++;
    }

    // Set navigation flag to prevent duplicate saves
    window.navigationInProgress = true;
    displaySavedSong(uniqueSongs[uniqueIndex]);
    setTimeout(() => {
      window.navigationInProgress = false;
    }, 100);
  }

  // Make goToNextSong available globally for the navigation buttons
  window.goToNextSong = goToNextSong;

  function goToInitialScreen() {
    if (isEditMode) {
      exitEditMode();
    }
    stopScrolling();

    if (typeof window.closeFullscreenSavedSongs === "function") {
      window.closeFullscreenSavedSongs();
    }

    document
      .querySelectorAll(".dropdown-content:not(.hidden)")
      .forEach((dropdown) => dropdown.classList.add("hidden"));

    const shortcutsPopup = document.getElementById("shortcuts-popup");
    if (shortcutsPopup) {
      shortcutsPopup.classList.add("hidden");
    }

    const mobileMenu = document.getElementById("mobile-menu");
    if (mobileMenu) {
      mobileMenu.classList.remove("active");
    }

    songContent.innerHTML = `
          <div class="welcome-message">
            <h2>Welcome to Smoothieficator</h2>
            <p>To get started, click "Add Song" and either:</p>
            <ul>
              <li>
                Copy-paste content from any chord/lyric site or document
                (print-friendly view recommended)
              </li>
              <li>Manually enter song title, artist, and lyrics with chords</li>
            </ul>
            <p>
              Use the menu (☰) for all main actions, or keyboard shortcuts
              (<kbd>K</kbd>)
            </p>
            <div class="welcome-stats" id="welcome-stats" hidden>
              <dl class="welcome-stats-list"></dl>
            </div>
            <div class="welcome-updates">
              <p class="welcome-updates-date">2026/12/30</p>
              <ul>
                <li>
                  Home shows library stats instead of Most/Least played lists,
                  and those stats stay after returning Home.
                </li>
                <li>
                  The song library is a list with sortable Name, Artist, Added,
                  Last played, and Plays columns. Dates use yyyy/mm/dd. Meat
                  Smoothie is a header checkbox.
                </li>
                <li>Rename uses one dialog for title and artist.</li>
                <li>
                  Click the selected library row again, or press Enter, to load
                  it. Rename, hide, and delete are in the row menu. Hidden songs
                  stay out of the list and previous/next unless Show hidden is
                  on.
                </li>
                <li>
                  Multi-device scroll/control is gone. The public overlay still
                  shows the current song.
                </li>
              </ul>
            </div>
          </div>`;

    window.currentDisplayedSong = null;
    window.currentDisplayedSongId = null;
    currentSongIndex = -1;
    if (
      window.songStorage &&
      typeof window.songStorage.publishNowPlaying === "function"
    ) {
      window.songStorage.publishNowPlaying("").catch(() => {});
    }

    const miniControls = document.getElementById("mini-controls");
    if (miniControls) {
      miniControls.classList.remove("visible");
    }

    const mobileTeleprompterControls = document.getElementById(
      "mobile-teleprompter-controls"
    );
    if (mobileTeleprompterControls) {
      mobileTeleprompterControls.classList.add("hidden");
    }

    setTimelinePosition(0);
    updateZoom();
    document.dispatchEvent(new CustomEvent("welcomeShown", { bubbles: true }));
    if (typeof window.renderWelcomeStats === "function") {
      window.renderWelcomeStats();
    }
  }

  window.goToInitialScreen = goToInitialScreen;

  function bindLogoHomeButtons() {
    ["logo-home-button", "mobile-logo-home"].forEach((id) => {
      const button = document.getElementById(id);
      if (!button) return;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        goToInitialScreen();
      });
    });
  }

  bindLogoHomeButtons();

  // Helper function to get unique songs by title and artist
  function getUniqueSongs(songs) {
    const uniqueSongs = [];
    const seen = new Set();

    for (const song of songs) {
      const key = song.syncId || song.__songId || song.timestamp || `${song.title}-${song.artist}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueSongs.push(song);
      }
    }

    return uniqueSongs;
  }

  // Display saved song (separate from the scraper.js function to avoid circular dependencies)
  function displaySavedSong(songData) {
    // Exit edit mode if active
    if (isEditMode) {
      exitEditMode();
    }

    // Create a clean copy without the timestamp property
    const song = { ...songData };
    delete song.timestamp;

    // Display the song using the existing function
    if (typeof window.processSongFromBookmarklet === "function") {
      window.processSongFromBookmarklet(song);
      // Load zoom level for this song after a short delay to ensure DOM is updated
      setTimeout(() => {
        loadZoomLevelForCurrentSong();
      }, 100);
    }
  }

  // Function to save current scroll speed for the displayed song
  function saveScrollSpeedForCurrentSong() {
    const currentSpeed = parseInt(scrollSpeedInput.value, 10);
    const savedSongs = getStoredSongs();
    const match = findStoredSongByDisplay(savedSongs);
    if (!match) return;
          const [id, song] = match;
          song.scrollSpeed = currentSpeed;
          savedSongs[id] = song;
    saveSongRecord(id, song);
          if (window.currentDisplayedSong) {
            window.currentDisplayedSong.scrollSpeed = currentSpeed;
    }
  }

  // Handle keyboard controls
  function handleKeyDown(e) {
    // Don't capture key events when typing in input fields
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") {
      return;
    }

    // WYSIWYG body handles its own keys (Enter = new line, Ctrl+Enter = save)
    if (isEditMode && editBody && (e.target === editBody || editBody.contains(e.target))) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (editContextMenuEl) {
          hideEditContextMenu();
          return;
        }
        if (confirm("Exit edit mode? Any unsaved changes will be lost.")) {
          cancelEditAndRedisplay();
        }
      }
      return;
    }

    // Don't handle keyboard events if fullscreen saved songs view is open
    if (document.querySelector(".fullscreen-songs-view")) {
      return;
    }

    switch (e.key) {
      case " ": // Spacebar
      case "Space":
        e.preventDefault();
        isScrolling ? stopScrolling() : startScrolling();
        break;

      case "ArrowUp":
        e.preventDefault();
        // Scroll up manually
        setTimelinePosition(timelinePositionPx - 40);
        break;

      case "ArrowDown":
        e.preventDefault();
        // Scroll down manually
        setTimelinePosition(timelinePositionPx + 40);
        break;

      case "Home":
        e.preventDefault();
        resetScroll();
        break;

      case "F":
      case "f":
        e.preventDefault();
        toggleFullscreen();
        break;

      case "E":
      case "e":
        e.preventDefault();
        if (isEditMode) {
          if (confirm("Exit edit mode? Any unsaved changes will be lost.")) {
            cancelEditAndRedisplay();
          }
        } else {
          enableEditMode();
        }
        break;

      case "Enter":
        if (isEditMode && e.ctrlKey) {
          e.preventDefault();
          saveEditedSong();
        }
        break;

      case "Escape":
        // Check if fullscreen saved songs view is open and close it
        const fullscreenView = document.querySelector(".fullscreen-songs-view");
        if (fullscreenView) {
          e.preventDefault();
          if (typeof window.closeFullscreenSavedSongs === "function") {
            window.closeFullscreenSavedSongs();
          } else {
            fullscreenView.remove();
          }
          return;
        }

        if (isEditMode) {
          // Exit edit mode
          e.preventDefault();
          if (confirm("Exit edit mode? Any unsaved changes will be lost.")) {
            exitEditMode();
            // Redisplay current song
            const currentTitle =
              document.querySelector(".song-header h2")?.textContent;
            const currentArtist = document
              .querySelector(".song-header h3")
              ?.textContent?.replace(/by\s+/i, "")
              .trim();
            if (window.currentDisplayedSong) {
              displaySavedSong(window.currentDisplayedSong);
            } else if (currentTitle && currentArtist) {
              const songs = loadSavedSongs();
              const currentSong = songs.find(
                (song) =>
                  song.title === currentTitle && song.artist === currentArtist
              );
              if (currentSong) {
                displaySavedSong(currentSong);
              }
            }
          }
        } else if (document.fullscreenElement) {
          document.exitFullscreen().then(() => {
            appContainer.classList.remove("fullscreen");
          });
        } else {
          // Close any open dropdowns
          const dropdowns = document.querySelectorAll(
            ".dropdown-content:not(.hidden)"
          );
          if (dropdowns.length > 0) {
            dropdowns.forEach((dropdown) => dropdown.classList.add("hidden"));
          }

          // Close shortcuts popup if open
          const shortcutsPopup = document.getElementById("shortcuts-popup");
          if (shortcutsPopup && !shortcutsPopup.classList.contains("hidden")) {
            shortcutsPopup.classList.add("hidden");
          }
        }
        break;

      // Plus and minus keys for speed control (but not when Ctrl is pressed for browser zoom)
      case "+":
      case "=": // Plus key (= key without shift)
        // Allow browser zoom if Ctrl is pressed
        if (e.ctrlKey || e.metaKey) {
          return; // Let browser handle Ctrl+Plus for zoom
        }
        e.preventDefault();
        const currentSpeedUp = parseInt(scrollSpeedInput.value);
        const newSpeedUp = Math.min(currentSpeedUp + 1, 25); // Max speed is 25
        scrollSpeedInput.value = newSpeedUp;

        // Update display
        if (speedValueDisplay) {
          speedValueDisplay.textContent = newSpeedUp;
        }

        // Update scrolling if active
        if (isScrolling) {
          stopScrolling();
          startScrolling();
        }

        // Save the scroll speed for current song
        scheduleSpeedSave();
        break;

      case "-":
      case "_": // Minus key (- key with shift, though unlikely to be used)
        // Allow browser zoom if Ctrl is pressed
        if (e.ctrlKey || e.metaKey) {
          return; // Let browser handle Ctrl+Minus for zoom
        }
        e.preventDefault();
        const currentSpeedDown = parseInt(scrollSpeedInput.value);
        const newSpeedDown = Math.max(currentSpeedDown - 1, 1); // Min speed is 1
        scrollSpeedInput.value = newSpeedDown;

        // Update display
        if (speedValueDisplay) {
          speedValueDisplay.textContent = newSpeedDown;
        }

        // Update scrolling if active
        if (isScrolling) {
          stopScrolling();
          startScrolling();
        }

        // Save the scroll speed for current song
        scheduleSpeedSave();
        break;

      case "Q":
      case "q":
        // Decrease zoom
        e.preventDefault();
        const currentZoomDown = parseInt(zoomLevelInput.value);
        const newZoomDown = Math.max(currentZoomDown - 10, 50); // Min zoom is 50%
        zoomLevelInput.value = newZoomDown;
        currentZoomLevel = newZoomDown;
        updateZoom();
        scheduleZoomSave();
        break;

      case "W":
      case "w":
        // Increase zoom
        e.preventDefault();
        const currentZoomUp = parseInt(zoomLevelInput.value);
        const newZoomUp = Math.min(currentZoomUp + 10, 200); // Max zoom is 200%
        zoomLevelInput.value = newZoomUp;
        currentZoomLevel = newZoomUp;
        updateZoom();
        scheduleZoomSave();
        break;

      case "ArrowLeft":
        // Check if we're in the song view and not on the saved songs list
        e.preventDefault();
        goToPreviousSong();
        break;

      case "ArrowRight":
        // Check if we're in the song view and not on the saved songs list
        e.preventDefault();
        goToNextSong();
        break;

      case "A":
      case "a":
        e.preventDefault();
        if (typeof window.openToolsMenu === "function") {
          window.openToolsMenu({ section: "add" });
        } else {
          const toolsMenuBtn = document.getElementById("tools-menu-button");
          if (toolsMenuBtn) toolsMenuBtn.click();
        }
        break;

      case "S":
      case "s":
        // Show fullscreen saved songs view
        e.preventDefault();
        // Close any open dropdowns first
        const openDropdowns = document.querySelectorAll(
          ".dropdown-content:not(.hidden)"
        );
        openDropdowns.forEach((dropdown) => dropdown.classList.add("hidden"));

        // Close shortcuts popup if open
        const shortcutsPopupS = document.getElementById("shortcuts-popup");
        if (shortcutsPopupS && !shortcutsPopupS.classList.contains("hidden")) {
          shortcutsPopupS.classList.add("hidden");
        }

        // Check if fullscreen view function exists and call it
        if (typeof window.showFullscreenSavedSongs === "function") {
          window.showFullscreenSavedSongs();
        } else {
          // Fallback to old behavior if function doesn't exist
          const savedSongsBtn = document.getElementById("saved-songs-button");
          if (savedSongsBtn) {
            savedSongsBtn.click();
          }
        }
        break;

      case "I":
      case "i":
        e.preventDefault();
        if (typeof window.openToolsMenu === "function") {
          window.openToolsMenu({ section: "library" });
        } else {
          const toolsMenuBtn = document.getElementById("tools-menu-button");
          if (toolsMenuBtn) toolsMenuBtn.click();
        }
        break;

      case "K":
      case "k":
        // Show keyboard shortcuts
        e.preventDefault();
        const shortcutsPopup = document.getElementById("shortcuts-popup");
        if (shortcutsPopup) {
          shortcutsPopup.classList.toggle("hidden");
        }
        break;
    }
  }
});
