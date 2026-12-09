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

  // Mirrors transport-sync speedPxPerMs: px/ms = speed/250 → seconds = 0.25 * maxPx / speed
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
    return JSON.parse(localStorage.getItem("savedSongs") || "{}");
  }

  function saveStoredSongs(songs) {
    if (window.songStorage && typeof window.songStorage.saveSongs === "function") {
      window.songStorage.saveSongs(songs);
      return;
    }
    localStorage.setItem("savedSongs", JSON.stringify(songs));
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

  function getCurrentSongTransportId() {
    if (typeof window.getCurrentSongTransportId === "function") {
      const stableId = window.getCurrentSongTransportId();
      if (stableId) return stableId;
    }
    return getCurrentSongKey();
  }

  function renderTransportPosition() {
    if (window.transportSync && typeof window.transportSync.tick === "function") {
      window.transportSync.tick();
    }
    visualRafId = requestAnimationFrame(renderTransportPosition);
  }

  function startVisualLoop() {
    if (visualRafId) cancelAnimationFrame(visualRafId);
    visualRafId = requestAnimationFrame(renderTransportPosition);
  }

  function transportAttempt(actionType, overrides) {
    if (!window.transportSync) return Promise.resolve(false);
    return window.transportSync.attemptTakeover(actionType, overrides);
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
      saveZoomLevelForCurrentSong();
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
    saveScrollSpeedForCurrentSong();
    updateScrollDurationEstimate();
    transportAttempt("speed").catch((error) => {
      console.warn("Failed to publish speed update", error);
    });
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
    if (window.transportSync && typeof window.transportSync.onSongLoaded === "function") {
      window.transportSync.onSongLoaded().catch((error) => {
        console.warn("Failed to publish song reset", error);
      });
    }
  });

  window.addEventListener("welcomeShown", () => {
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

    transportAttempt("play", { isPlaying: true })
      .then((ok) => {
        if (!ok) {
          // Another browser is the conductor; stay follower and wait for sync.
          isScrolling = false;
          startScrollBtn.classList.remove("hidden");
          stopScrollBtn.classList.add("hidden");
          if (
            window.songPlayCount &&
            typeof window.songPlayCount.onTimelineReset === "function"
          ) {
            window.songPlayCount.onTimelineReset();
          }
        }
      })
      .catch((error) => {
        console.warn("Failed to publish play state", error);
      });
  }

  function stopScrolling() {
    if (!isScrolling) return;

    isScrolling = false;

    // Show start button, hide stop button
    startScrollBtn.classList.remove("hidden");
    stopScrollBtn.classList.add("hidden");
    transportAttempt("pause", { isPlaying: false }).catch((error) => {
      console.warn("Failed to publish pause state", error);
    });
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
    transportAttempt("seek", { isPlaying: false, positionPx: 0 }).catch((error) => {
      console.warn("Failed to publish reset state", error);
    });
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

  if (window.transportSync && typeof window.transportSync.init === "function") {
    window.transportSync.init({
      scrollSpeedInput,
      startScrollBtn,
      stopScrollBtn,
      getTimelinePosition: () => timelinePositionPx,
      setTimelinePosition,
      maxTimelinePosition,
      getSongTransportId: getCurrentSongTransportId,
      getIsScrolling: () => isScrolling,
      setIsScrolling: (value) => {
        isScrolling = !!value;
      },
      isEditMode: () => isEditMode,
      onReachedEnd: handleReachedEnd,
    });
    window.transportSync.attachGestureListeners(teleprompter);
  }

  startVisualLoop();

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
  function saveZoomLevelForCurrentSong() {
    // Get current song info
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();

    if (currentTitle && currentArtist && !window.navigationInProgress) {
      const savedSongs = getStoredSongs();
      if (Object.keys(savedSongs).length > 0) {

        // Find and update the matching song
        Object.keys(savedSongs).forEach((timestamp) => {
          const song = savedSongs[timestamp];
          if (song.title === currentTitle && song.artist === currentArtist) {
            song.zoomLevel = currentZoomLevel;
          }
        });

        saveStoredSongs(savedSongs);
      }
    }
  }

  // Load zoom level for the current song
  function loadZoomLevelForCurrentSong() {
    // Get current song info
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();

    if (currentTitle && currentArtist) {
      const savedSongs = getStoredSongs();
      if (Object.keys(savedSongs).length > 0) {

        // Find the matching song and get its zoom level
        for (const timestamp of Object.keys(savedSongs)) {
          const song = savedSongs[timestamp];
          if (song.title === currentTitle && song.artist === currentArtist) {
            if (song.zoomLevel) {
              currentZoomLevel = song.zoomLevel;
              if (zoomLevelInput) {
                zoomLevelInput.value = currentZoomLevel;
              }
              updateZoom();
              return;
            }
            break;
          }
        }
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

  function getEditRawContent() {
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

  function insertChordAtSelection() {
    if (!editBody) return;
    const chordName = prompt("Chord name (e.g. Am, F#m7):");
    if (!chordName || !chordName.trim()) return;
    const span = document.createElement("span");
    span.className = "chord";
    span.textContent = chordName.trim();

    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && editBody.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(span);
      range.setStartAfter(span);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      let line = editBody.querySelector(".chord-line:last-of-type");
      if (!line) {
        line = document.createElement("div");
        line.className = "chord-line";
        editBody.appendChild(line);
      }
      line.appendChild(span);
    }
  }

  function insertSectionAtSelection() {
    if (!editBody) return;
    const label = prompt("Section name (e.g. Verse 1, Chorus):", "Verse 1");
    if (!label || !label.trim()) return;
    const section = document.createElement("div");
    section.className = "section-title";
    section.textContent = label.trim();
    editBody.insertBefore(section, editBody.firstChild);
  }

  function getTopLevelEditLine(node) {
    if (!editBody || !node) return null;
    let current = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (current && current !== editBody && current.parentElement !== editBody) {
      current = current.parentElement;
    }
    if (current && current.parentElement === editBody) return current;
    return null;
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
  }

  function makeChordFromSelection() {
    if (!editBody) return;
    const selection = window.getSelection();
    const hasRange =
      editSavedRange ||
      (selection && selection.rangeCount > 0 && !selection.isCollapsed);

    if (hasRange) {
      const range = editSavedRange
        ? editSavedRange.cloneRange()
        : selection.getRangeAt(0).cloneRange();
      if (!editBody.contains(range.commonAncestorContainer)) {
        insertChordAtSelection();
        return;
      }
      let text = range.toString().trim();
      if (!text) {
        text = prompt("Chord name (e.g. Am, F#m7):");
        if (!text || !text.trim()) return;
        text = text.trim();
      }
      const span = document.createElement("span");
      span.className = "chord";
      span.textContent = text;
      range.deleteContents();
      range.insertNode(span);
      range.setStartAfter(span);
      range.collapse(true);
      restoreEditSelection(range);
      return;
    }
    insertChordAtSelection();
  }

  function makeSectionFromSelection() {
    if (!editBody) return;
    const selection = window.getSelection();
    let line = null;
    let defaultLabel = "Verse 1";

    if (editSavedRange && editBody.contains(editSavedRange.commonAncestorContainer)) {
      line = getTopLevelEditLine(editSavedRange.commonAncestorContainer);
      const selected = editSavedRange.toString().trim();
      if (selected) defaultLabel = selected;
      else if (line) defaultLabel = line.textContent.trim() || defaultLabel;
    } else if (selection && selection.rangeCount > 0) {
      line = getTopLevelEditLine(selection.anchorNode);
      const selected = selection.toString().trim();
      if (selected) defaultLabel = selected;
      else if (line) defaultLabel = line.textContent.trim() || defaultLabel;
    }

    if (!line) {
      insertSectionAtSelection();
      return;
    }

    const label = prompt("Section name (e.g. Verse 1, Chorus):", defaultLabel);
    if (!label || !label.trim()) return;
    line.className = "section-title";
    line.textContent = label.trim();
  }

  function makePlainTextFromSelection() {
    if (!editBody) return;
    const selection = window.getSelection();
    let node = null;

    if (editSavedRange) {
      node = editSavedRange.commonAncestorContainer;
    } else if (selection && selection.rangeCount > 0) {
      node = selection.anchorNode;
    }
    if (!node) return;

    const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    const chord = el?.closest?.(".chord");
    if (chord && editBody.contains(chord)) {
      const text = document.createTextNode(chord.textContent || "");
      chord.replaceWith(text);
      return;
    }

    const line = getTopLevelEditLine(node);
    if (line && line.classList.contains("section-title")) {
      line.className = "lyric-line";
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
        hideEditContextMenu();
        restoreEditSelection(editSavedRange);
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
    const plain = (event.clipboardData || window.clipboardData)?.getData("text/plain") || "";
    if (!plain.trim()) return;

    let tagged = plain;
    if (typeof window.processChords === "function") {
      tagged = window.processChords(plain, true);
    }

    const existing = getEditRawContent().replace(/\n+$/, "");
    const merged = existing ? `${existing}\n${tagged}` : tagged;
    rebuildEditableBody(merged);
    editBody.focus();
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
      hideEditContextMenu();
      saveEditedSong();
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      hideEditContextMenu();
      event.preventDefault();
      const lyric = document.createElement("div");
      lyric.className = "lyric-line";
      lyric.innerHTML = "<br>";

      const selection = window.getSelection();
      let insertAfter = null;
      if (selection && selection.rangeCount > 0) {
        let node = selection.anchorNode;
        while (node && node !== editBody && node.parentElement !== editBody) {
          node = node.parentElement;
        }
        if (node && node.parentElement === editBody) {
          insertAfter = node;
        }
      }
      if (insertAfter && insertAfter.nextSibling) {
        editBody.insertBefore(lyric, insertAfter.nextSibling);
      } else if (insertAfter) {
        editBody.appendChild(lyric);
      } else {
        editBody.appendChild(lyric);
      }

      const range = document.createRange();
      range.selectNodeContents(lyric);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function cancelEditAndRedisplay() {
    exitEditMode();
    const currentTitle = document.querySelector(".song-header h2")?.textContent;
    const currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();
    if (currentTitle && currentArtist) {
      const songs = loadSavedSongs();
      const currentSong = songs.find(
        (song) => song.title === currentTitle && song.artist === currentArtist
      );
      if (currentSong) {
        displaySavedSong(currentSong);
      }
    } else if (window.currentDisplayedSong) {
      displaySavedSong(window.currentDisplayedSong);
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
    editBody.addEventListener("keydown", editKeydownHandler);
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

  function saveEditedSong() {
    if (!isEditMode || !editBody) return;

    try {
      const songTitle = document.querySelector(".song-header h2")?.textContent;
      const songArtist = document
        .querySelector(".song-header h3")
        ?.textContent?.replace(/by\s+/i, "")
        .trim();

      if (!songTitle || !songArtist) {
        throw new Error("Could not find song title or artist");
      }

      const editedContent = getEditRawContent();

      const savedSongs = getStoredSongs();
      const entries = Object.entries(savedSongs);
      const match = entries.find(
        ([id, song]) => song.title === songTitle && song.artist === songArtist
      );

      if (match) {
        const [id, song] = match;
        song.content = editedContent;
        savedSongs[id] = song;
        saveStoredSongs(savedSongs);

        if (typeof window.updateLocalSongsCache === "function") {
          window.updateLocalSongsCache(savedSongs);
        }
        if (window.currentDisplayedSong) {
          window.currentDisplayedSong.content = editedContent;
        }

        displayEditedSong({
          title: songTitle,
          artist: songArtist,
          content: editedContent,
        });
      } else {
        console.error("Could not find song in local storage");
      }
    } catch (error) {
      console.error("Error saving edited song:", error);
    } finally {
      exitEditMode();
    }
  }

  function displayEditedSong(songData) {
    const editNotice = document.querySelector(".edit-mode-notice");
    if (editNotice) {
      editNotice.remove();
    }
    if (typeof window.processSongFromBookmarklet === "function") {
      window.processSongFromBookmarklet(songData);
    }
  }

  function exitEditMode() {
    if (!isEditMode) return;
    isEditMode = false;

    hideEditContextMenu();
    editSavedRange = null;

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
        editBody.removeEventListener("keydown", editKeydownHandler);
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

    if (currentTitle && currentArtist) {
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

  // Navigate to previous song
  function goToPreviousSong() {
    // Don't allow navigation in edit mode
    if (isEditMode) return;

    const uniqueSongs = getNavigationSongList();
    if (uniqueSongs.length === 0) return;

    // Find current song in unique list
    let currentTitle = document.querySelector(".song-header h2")?.textContent;
    let currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();

    let uniqueIndex = uniqueSongs.findIndex(
      (song) => song.title === currentTitle && song.artist === currentArtist
    );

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

    // Find current song in unique list
    let currentTitle = document.querySelector(".song-header h2")?.textContent;
    let currentArtist = document
      .querySelector(".song-header h3")
      ?.textContent?.replace(/by\s+/i, "")
      .trim();

    let uniqueIndex = uniqueSongs.findIndex(
      (song) => song.title === currentTitle && song.artist === currentArtist
    );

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
            <p>Use keyboard shortcuts (<kbd>K</kbd>) for quick navigation</p>
            <div class="welcome-stats" id="welcome-stats" hidden>
              <dl class="welcome-stats-list"></dl>
            </div>
          </div>`;

    window.currentDisplayedSong = null;
    window.currentDisplayedSongId = null;
    currentSongIndex = -1;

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
    window.dispatchEvent(new CustomEvent("welcomeShown"));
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
      const key = `${song.title}-${song.artist}`;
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
    const currentSpeed = parseInt(scrollSpeedInput.value);
    // Check if we have a current song displayed and an updateSongScrollSpeed function
    if (window.currentDisplayedSong) {
      // Get current song title and artist
      const currentTitle =
        document.querySelector(".song-header h2")?.textContent;
      const currentArtist = document
        .querySelector(".song-header h3")
        ?.textContent?.replace(/by\s+/i, "")
        .trim();

      if (currentTitle && currentArtist) {
        const savedSongs = getStoredSongs();
        const entries = Object.entries(savedSongs);
        const match = entries.find(
          ([id, song]) =>
            song.title === currentTitle && song.artist === currentArtist
        );

        if (match) {
          const [id, song] = match;
          // Update the song's scroll speed
          song.scrollSpeed = currentSpeed;
          savedSongs[id] = song;
          saveStoredSongs(savedSongs);

          // Update the reference if we have it
          if (window.currentDisplayedSong) {
            window.currentDisplayedSong.scrollSpeed = currentSpeed;
          }
        }
      }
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
        transportAttempt("seek", {
          isPlaying: false,
          positionPx: timelinePositionPx,
        }).catch(() => {});
        break;

      case "ArrowDown":
        e.preventDefault();
        // Scroll down manually
        setTimelinePosition(timelinePositionPx + 40);
        transportAttempt("seek", {
          isPlaying: false,
          positionPx: timelinePositionPx,
        }).catch(() => {});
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
            if (currentTitle && currentArtist) {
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
        saveScrollSpeedForCurrentSong();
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
        saveScrollSpeedForCurrentSong();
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
        saveZoomLevelForCurrentSong();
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
        saveZoomLevelForCurrentSong();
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
          window.openToolsMenu();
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
          window.openToolsMenu({ scrollToImport: true });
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
