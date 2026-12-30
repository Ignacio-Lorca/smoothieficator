// Song scraper functionality
document.addEventListener("DOMContentLoaded", async () => {
  const songContent = document.getElementById("song-content");
  const loadingIndicator = document.getElementById("loading-indicator");
  const errorLoad = document.getElementById("error-load");
  const teleprompter = document.getElementById("teleprompter");

  // In-memory songs cache; source of truth is window.songStorage when available.
  const localSongs = {};

  function getSongsSnapshot() {
    return JSON.parse(JSON.stringify(localSongs));
  }

  function generateSyncId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `sync-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function ensureSongSyncIds(songs) {
    let changed = false;
    const seen = new Set();

    Object.entries(songs || {}).forEach(([key, song]) => {
      if (!song || typeof song !== "object") return;

      if (!song.syncId || typeof song.syncId !== "string") {
        song.syncId = generateSyncId();
        changed = true;
      }

      if (seen.has(song.syncId)) {
        song.syncId = generateSyncId();
        changed = true;
      }
      seen.add(song.syncId);
      songs[key] = song;
    });

    return { songs, changed };
  }

  async function migrateSongSyncIdsIfNeeded() {
    const { changed } = ensureSongSyncIds(localSongs);
    const remoteOk =
      window.songStorage &&
      typeof window.songStorage.didRemoteLoadSucceed === "function" &&
      window.songStorage.didRemoteLoadSucceed();
    if (changed && remoteOk) {
      await persistSongs();
    }
  }

  async function persistSongs() {
    if (window.songStorage && typeof window.songStorage.saveSongs === "function") {
      return window.songStorage.saveSongs(getSongsSnapshot());
    }
    if (window.songStorage && typeof window.songStorage.writeLocalCache === "function") {
      window.songStorage.writeLocalCache(getSongsSnapshot());
      return true;
    }
    return false;
  }

  async function persistSong(id, song) {
    if (!id || !song) return false;
    localSongs[id] = song;
    if (window.songStorage && typeof window.songStorage.saveSong === "function") {
      return window.songStorage.saveSong(id, song);
    }
    return persistSongs();
  }

  async function persistDelete(id) {
    if (!id) return false;
    delete localSongs[id];
    if (window.songStorage && typeof window.songStorage.deleteSong === "function") {
      return window.songStorage.deleteSong(id);
    }
    return persistSongs();
  }

  function publishNowPlaying(song) {
    if (
      !window.songStorage ||
      typeof window.songStorage.publishNowPlaying !== "function"
    ) {
      return;
    }
    const songId =
      (song && (song.syncId || song.__songId)) ||
      window.currentDisplayedSongId ||
      "";
    window.songStorage.publishNowPlaying(songId).catch(() => {});
  }

  async function refreshSongsFromStorage() {
    let songs = {};
    if (window.songStorage && typeof window.songStorage.loadSongs === "function") {
      songs = await window.songStorage.loadSongs();
    } else if (
      window.songStorage &&
      typeof window.songStorage.readLocalCache === "function"
    ) {
      songs = window.songStorage.readLocalCache();
    }

    Object.keys(localSongs).forEach((key) => delete localSongs[key]);
    Object.assign(localSongs, songs || {});
    await migrateSongSyncIdsIfNeeded();
  }

  // Pass-based play count (arm on scroll start; credit at ≥30% or end)
  let playPassArmed = false;
  let playPassCredited = false;
  let activePlaySong = null;

  // Make a function to update the localSongs cache from teleprompter.js edit mode
  window.updateLocalSongsCache = function (updatedSongs) {
    // Update the in-memory cache to match localStorage
    Object.keys(localSongs).forEach((key) => delete localSongs[key]);
    Object.assign(localSongs, updatedSongs);
  };

  await refreshSongsFromStorage();

  function artistLabel(song) {
    const name = (song.artist || "").trim();
    return name || "Unknown";
  }

  function formatSongStatLine(song, dateValue) {
    const dateLabel = formatMetaDate(dateValue);
    const base = `${song.title || "Untitled"} · ${artistLabel(song)}`;
    return dateLabel ? `${base} · ${dateLabel}` : base;
  }

  function computeWelcomeStats(songsMap) {
    const unique = [];
    const seen = new Set();
    Object.entries(songsMap || {}).forEach(([id, song]) => {
      if (!song || typeof song !== "object") return;
      const key = `${song.title}-${song.artist}`;
      if (seen.has(key)) return;
      seen.add(key);
      unique.push({
        ...song,
        __songId: id,
        playCount: song.playCount || 0,
      });
    });

    if (unique.length === 0) return null;

    const artists = new Set();
    let totalPlays = 0;
    let neverPlayed = 0;
    const playsByArtist = new Map();
    let lastPlayed = null;
    let lastPlayedMs = -Infinity;
    let newest = null;
    let newestMs = -Infinity;

    unique.forEach((song) => {
      const artist = artistLabel(song);
      artists.add(artist);
      totalPlays += song.playCount;
      if (song.playCount === 0) neverPlayed += 1;
      playsByArtist.set(artist, (playsByArtist.get(artist) || 0) + song.playCount);

      if (song.lastPlayedAt) {
        const ms = new Date(song.lastPlayedAt).getTime();
        if (!Number.isNaN(ms) && ms > lastPlayedMs) {
          lastPlayedMs = ms;
          lastPlayed = song;
        }
      }

      const addedSource = song.dateAdded || song.__songId || "";
      const addedMs = new Date(addedSource).getTime();
      if (!Number.isNaN(addedMs) && addedMs > newestMs) {
        newestMs = addedMs;
        newest = song;
      }
    });

    let topArtist = null;
    let topArtistPlays = 0;
    [...playsByArtist.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([name, plays], index) => {
        if (index === 0) {
          topArtist = name;
          topArtistPlays = plays;
        }
      });

    return {
      totalSongs: unique.length,
      totalPlays,
      artistCount: artists.size,
      neverPlayed,
      lastPlayed: lastPlayed
        ? formatSongStatLine(lastPlayed, lastPlayed.lastPlayedAt)
        : "—",
      newest: newest
        ? formatSongStatLine(newest, newest.dateAdded || newest.__songId)
        : "—",
      mostPlayedArtist:
        topArtist && topArtistPlays > 0
          ? `${topArtist} (${topArtistPlays}×)`
          : "—",
    };
  }

  function renderWelcomeStats() {
    const root = document.getElementById("welcome-stats");
    if (!root) return;
    const list = root.querySelector(".welcome-stats-list");
    if (!list) return;

    const stats = computeWelcomeStats(localSongs);
    if (!stats) {
      list.replaceChildren();
      root.hidden = true;
      return;
    }

    const rows = [
      ["Total songs", String(stats.totalSongs)],
      ["Total plays", String(stats.totalPlays)],
      ["Artists", String(stats.artistCount)],
      ["Never played", String(stats.neverPlayed)],
      ["Last played", stats.lastPlayed],
      ["Newest", stats.newest],
      ["Most played artist", stats.mostPlayedArtist],
    ];

    list.replaceChildren();
    rows.forEach(([label, value]) => {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      list.appendChild(dt);
      list.appendChild(dd);
    });
    root.hidden = false;
  }

  window.renderWelcomeStats = renderWelcomeStats;
  document.addEventListener("welcomeShown", renderWelcomeStats);
  renderWelcomeStats();

  // Listen for the manual extraction event
  document.addEventListener("songExtracted", (event) => {
    if (event.detail) {
      displaySong(event.detail);

      // Collapse controls to maximize teleprompter space
      const controls = document.getElementById("controls");
      if (controls && !controls.classList.contains("collapsed")) {
        document.getElementById("toggle-controls").click();
      }
    }
  });

  function showError(message) {
    errorLoad.textContent = message;
    errorLoad.classList.remove("hidden");
  }

  function findStoredSongEntry(song) {
    if (!song) return null;
    const syncId =
      song.syncId ||
      window.currentDisplayedSongId ||
      (song.__songId ? localSongs[song.__songId]?.syncId || song.__songId : null);
    if (syncId) {
      const bySync = Object.entries(localSongs).find(
        ([id, savedSong]) => savedSong.syncId === syncId || id === syncId
      );
      if (bySync) return bySync;
    }
    if (song.__songId && localSongs[song.__songId]) {
      return [song.__songId, localSongs[song.__songId]];
    }
    if (song.title && song.artist) {
      return (
        Object.entries(localSongs).find(
          ([, savedSong]) =>
            savedSong.title === song.title && savedSong.artist === song.artist
        ) || null
      );
    }
    return null;
  }

  async function creditPlay() {
    if (playPassCredited || !playPassArmed) return;

    const song = activePlaySong || window.currentDisplayedSong;
    const match = findStoredSongEntry(song);
    if (!match) return;

    const [id, savedSong] = match;
    savedSong.playCount = (savedSong.playCount || 0) + 1;
    savedSong.lastPlayedAt = new Date().toISOString();
    localSongs[id] = savedSong;
    playPassCredited = true;

    try {
      const ok = await persistSong(id, savedSong);
      if (!ok) {
        console.error("Failed to persist play count");
      }
    } catch (error) {
      console.error("Failed to persist play count:", error);
    }
  }

  function onSongDisplayedForPlayCount(song) {
    activePlaySong = song || null;
    playPassArmed = false;
    playPassCredited = false;
  }

  function armPlayPass() {
    if (playPassCredited) return;
    playPassArmed = true;
  }

  function noteTimelineProgress(ratio) {
    if (!playPassArmed || playPassCredited) return;
    if (!Number.isFinite(ratio) || ratio < 0.3) return;
    creditPlay().catch((error) => {
      console.error("Failed to credit play count:", error);
    });
  }

  function noteReachedEnd() {
    if (!playPassArmed || playPassCredited) return;
    creditPlay().catch((error) => {
      console.error("Failed to credit play count:", error);
    });
  }

  function onTimelineReset() {
    // New pass eligible after returning to top (same song can count again)
    playPassArmed = false;
    playPassCredited = false;
  }

  window.songPlayCount = {
    onSongDisplayed: onSongDisplayedForPlayCount,
    armPlayPass,
    noteTimelineProgress,
    noteReachedEnd,
    onTimelineReset,
  };

  function formatMetaDate(value) {
    if (value === undefined || value === null || value === "") return "";
    let parsed = new Date(value);
    if (Number.isNaN(parsed.getTime()) && /^\d+$/.test(String(value))) {
      parsed = new Date(Number(value));
    }
    if (Number.isNaN(parsed.getTime())) return "";
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, "0");
    const day = String(parsed.getDate()).padStart(2, "0");
    return `${year}/${month}/${day}`;
  }

  async function displaySong(song) {
    onSongDisplayedForPlayCount(song);

    if (window.songRender && typeof window.songRender.renderSongToContainer === "function") {
      window.songRender.renderSongToContainer(song, songContent);
    } else {
      songContent.replaceChildren();
      const fallback = document.createElement("div");
      fallback.className = "song-body";
      fallback.textContent = song.content || "";
      songContent.appendChild(fallback);
    }

    // Safely scroll to the top of the content if teleprompter exists
    if (teleprompter) {
      teleprompter.scrollTop = 0;
    }

    // Load saved scroll speed if available
    if (song.scrollSpeed) {
      const scrollSpeedInput = document.getElementById("scroll-speed");
      const speedValueDisplay = document.querySelector(".speed-value");

      if (scrollSpeedInput) {
        scrollSpeedInput.value = song.scrollSpeed;
        if (speedValueDisplay) {
          speedValueDisplay.textContent = song.scrollSpeed;
        }
      }
    }

    // Check if song already exists before saving
    // Don't save if this is triggered by keyboard navigation
    const isKeyboardNavigation = window.navigationInProgress === true;
    let persistAfterDisplay = null;

    if (!isKeyboardNavigation && !songExistsInStorage(song)) {
      const timestamp = new Date().toISOString();
      if (!song.playCount) {
        song.playCount = 0;
      }
      if (!song.dateAdded) {
        song.dateAdded = timestamp;
      }
      if (!song.syncId) {
        song.syncId = generateSyncId();
      }
      localSongs[timestamp] = song;
      persistAfterDisplay = persistSong(timestamp, song);
      updateSavedSongsDropdown();
    } else if (songExistsInStorage(song)) {
      const currentScrollSpeed = document.getElementById("scroll-speed")?.value;
      if (
        currentScrollSpeed &&
        song.scrollSpeed !== parseInt(currentScrollSpeed)
      ) {
        persistAfterDisplay = updateSongScrollSpeed(
          song,
          parseInt(currentScrollSpeed)
        );
      }
    }

    // Store current song reference for scroll speed updates
    window.currentDisplayedSong = song;
    if (song && song.syncId) {
      window.currentDisplayedSongId = song.syncId;
    } else if (song && song.__songId) {
      const entry = localSongs[song.__songId];
      window.currentDisplayedSongId =
        entry && entry.syncId ? entry.syncId : song.__songId;
    } else {
      const entries = Object.entries(localSongs);
      const match = entries.find(
        ([id, savedSong]) => savedSong.title === song.title && savedSong.artist === song.artist
      );
      window.currentDisplayedSongId = match ? match[1].syncId || match[0] : null;
    }

    publishNowPlaying(song);

    // Dispatch event that song has loaded
    window.dispatchEvent(new CustomEvent("songLoaded"));

    // Make sure mini controls are visible if they exist
    const miniControls = document.getElementById("mini-controls");
    if (miniControls) {
      miniControls.classList.add("visible");
    }

    if (persistAfterDisplay) {
      const saved = await persistAfterDisplay;
      if (saved === false) {
        console.error("Failed to persist song");
      }
    }
  }

  // Helper function to check if song already exists in storage
  function songExistsInStorage(newSong) {
    return !!findStoredSongEntry(newSong);
  }

  async function updateSongScrollSpeed(song, newSpeed) {
    const match = findStoredSongEntry(song);
    if (match) {
      const [id, savedSong] = match;
      savedSong.scrollSpeed = newSpeed;
      localSongs[id] = savedSong;
      await persistSong(id, savedSong);

      if (window.currentDisplayedSong) {
        window.currentDisplayedSong.scrollSpeed = newSpeed;
      }
    }
  }

  // Process song data from extraction tools
  window.processSongFromBookmarklet = function (songData) {
    if (!songData || !songData.content) {
      showError("Invalid or missing song data");
      return false;
    }

    // Display the song
    displaySong(songData);

    return true;
  };

  let renameDialogEl = null;

  function isRenameDialogOpen() {
    return !!(renameDialogEl && renameDialogEl.isConnected);
  }

  function handleRenameDialogKeydown(e) {
    if (!isRenameDialogOpen()) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closeRenameDialog();
    }
  }

  function closeRenameDialog() {
    if (!renameDialogEl) return;
    document.removeEventListener("keydown", handleRenameDialogKeydown, true);
    renameDialogEl.remove();
    renameDialogEl = null;
  }

  function isCurrentDisplayedSong(id, song) {
    const displayed = window.currentDisplayedSong;
    const displayedId = window.currentDisplayedSongId;
    const syncId = song && song.syncId;
    if (displayedId && (displayedId === id || (syncId && displayedId === syncId))) {
      return true;
    }
    if (!displayed) return false;
    if (displayed.__songId && displayed.__songId === id) return true;
    if (syncId && displayed.syncId && displayed.syncId === syncId) return true;
    return false;
  }

  function updateDisplayedSongMeta(id, song) {
    if (!isCurrentDisplayedSong(id, song)) return;
    if (window.currentDisplayedSong) {
      window.currentDisplayedSong.title = song.title;
      window.currentDisplayedSong.artist = song.artist;
      window.currentDisplayedSong.__songId = id;
      if (song.syncId) {
        window.currentDisplayedSong.syncId = song.syncId;
        window.currentDisplayedSongId = song.syncId;
      }
    }
    const titleEl = songContent.querySelector(".song-header h2");
    const artistEl = songContent.querySelector(".song-header h3");
    if (titleEl) titleEl.textContent = song.title || "";
    if (artistEl) artistEl.textContent = `by ${song.artist || ""}`;
  }

  function openRenameDialog(id, song, onSaved) {
    if (!id) return;
    const sourceSong = localSongs[id] || song;
    if (!sourceSong) return;

    closeRenameDialog();

    const overlay = document.createElement("div");
    overlay.className = "rename-dialog-overlay";

    const dialog = document.createElement("form");
    dialog.className = "rename-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "rename-dialog-heading");
    dialog.setAttribute("novalidate", "");

    const heading = document.createElement("h2");
    heading.id = "rename-dialog-heading";
    heading.textContent = "Rename song";

    const titleLabel = document.createElement("label");
    titleLabel.htmlFor = "rename-dialog-title-input";
    titleLabel.textContent = "Title";

    const titleInput = document.createElement("input");
    titleInput.id = "rename-dialog-title-input";
    titleInput.type = "text";
    titleInput.value = sourceSong.title || "";
    titleInput.autocomplete = "off";

    const artistLabel = document.createElement("label");
    artistLabel.htmlFor = "rename-dialog-artist-input";
    artistLabel.textContent = "Artist";

    const artistInput = document.createElement("input");
    artistInput.id = "rename-dialog-artist-input";
    artistInput.type = "text";
    artistInput.value = sourceSong.artist || "";
    artistInput.autocomplete = "off";

    const errorEl = document.createElement("p");
    errorEl.className = "rename-dialog-error";
    errorEl.setAttribute("role", "alert");
    errorEl.hidden = true;

    const actions = document.createElement("div");
    actions.className = "rename-dialog-actions";

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "rename-dialog-cancel";
    cancelButton.textContent = "Cancel";

    const saveButton = document.createElement("button");
    saveButton.type = "submit";
    saveButton.className = "rename-dialog-save";
    saveButton.textContent = "Save";

    actions.appendChild(cancelButton);
    actions.appendChild(saveButton);

    dialog.appendChild(heading);
    dialog.appendChild(titleLabel);
    dialog.appendChild(titleInput);
    dialog.appendChild(artistLabel);
    dialog.appendChild(artistInput);
    dialog.appendChild(errorEl);
    dialog.appendChild(actions);
    overlay.appendChild(dialog);

    function showRenameError(message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }

    function hideRenameError() {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }

    let savingRename = false;

    async function saveRename() {
      if (savingRename) return;
      const newTitle = titleInput.value.trim();
      const newArtist = artistInput.value.trim();
      hideRenameError();

      if (!newTitle || !newArtist) {
        showRenameError("Title and artist cannot be empty.");
        (!newTitle ? titleInput : artistInput).focus();
        return;
      }

      const duplicate = Object.entries(localSongs).some(
        ([songId, savedSong]) =>
          songId !== id &&
          savedSong.title === newTitle &&
          savedSong.artist === newArtist
      );
      if (duplicate) {
        showRenameError("A song with this title and artist already exists.");
        titleInput.focus();
        return;
      }

      const previousSong = { ...(localSongs[id] || sourceSong) };
      const updatedSong = {
        ...previousSong,
        title: newTitle,
        artist: newArtist,
      };

      savingRename = true;
      saveButton.disabled = true;
      cancelButton.disabled = true;
      const ok = await persistSong(id, updatedSong);
      savingRename = false;
      saveButton.disabled = false;
      cancelButton.disabled = false;

      if (ok === false) {
        localSongs[id] = previousSong;
        if (
          window.songStorage &&
          typeof window.songStorage.writeLocalCache === "function"
        ) {
          const cache = window.songStorage.readLocalCache
            ? window.songStorage.readLocalCache()
            : {};
          cache[id] = previousSong;
          window.songStorage.writeLocalCache(cache);
        }
        showRenameError("Save failed. Try again.");
        return;
      }

      updateDisplayedSongMeta(id, updatedSong);
      closeRenameDialog();
      if (typeof onSaved === "function") {
        onSaved(updatedSong);
      }
    }

    cancelButton.addEventListener("click", closeRenameDialog);
    dialog.addEventListener("submit", (e) => {
      e.preventDefault();
      e.stopPropagation();
      saveRename();
    });
    dialog.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        saveRename();
      }
    });
    document.body.appendChild(overlay);
    renameDialogEl = overlay;
    document.addEventListener("keydown", handleRenameDialogKeydown, true);
    titleInput.focus();
    titleInput.select();
  }

  // Function to display and manage saved songs
  function showSavedSongs() {
    // Clear song content
    songContent.innerHTML = "";

    // Create saved songs UI
    const savedSongsDiv = document.createElement("div");
    savedSongsDiv.classList.add("saved-songs");

    // Check if controls are collapsed and add appropriate class
    const controls = document.getElementById("controls");
    const isControlsCollapsed =
      controls && controls.classList.contains("collapsed");
    if (isControlsCollapsed) {
      savedSongsDiv.classList.add("with-collapsed-controls");
    } else {
      savedSongsDiv.classList.add("with-expanded-controls");
    }

    // Add a back button to return to extraction UI
    const topControls = document.createElement("div");
    topControls.classList.add("saved-songs-controls");

    const backButton = document.createElement("button");
    backButton.textContent = "Back to Song Extraction";
    backButton.classList.add("compact-button");
    backButton.addEventListener("click", function () {
      // Hide the saved songs view
      songContent.innerHTML = "";
    });

    topControls.appendChild(backButton);
    savedSongsDiv.appendChild(topControls);

    const savedSongsHeader = document.createElement("h2");
    savedSongsHeader.textContent = "Your Saved Songs";
    savedSongsDiv.appendChild(savedSongsHeader);

    const songsList = document.createElement("ul");
    songsList.classList.add("songs-list");

    const savedSongsEntries = getSongsInSortOrder().map((song) => [
      song.__songId,
      song,
    ]);

    if (savedSongsEntries.length === 0) {
      const noSongs = document.createElement("p");
      noSongs.textContent =
        "No songs saved yet. Load a song to save it automatically.";
      savedSongsDiv.appendChild(noSongs);
    } else {
      savedSongsEntries.forEach(([id, song]) => {
        const songItem = document.createElement("li");

        const songTitle = document.createElement("span");
        const limitedTitle = limitLength(song.title, 60);
        const limitedArtist = limitLength(song.artist, 60);
        songTitle.textContent = `${limitedTitle} - ${limitedArtist}`;
        songTitle.title = `${song.title} - ${song.artist}`; // Add tooltip for full names
        songItem.appendChild(songTitle);

        const loadButton = document.createElement("button");
        loadButton.textContent = "Load";
        loadButton.addEventListener("click", () => {
          displaySong(song);
        });
        songItem.appendChild(loadButton);

        // Add Rename button
        const renameButton = document.createElement("button");
        renameButton.textContent = "Rename";
        renameButton.addEventListener("click", () => {
          openRenameDialog(id, song, () => {
            showSavedSongs();
          });
        });
        songItem.appendChild(renameButton);

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "Delete";
        deleteButton.classList.add("delete-button");
        deleteButton.addEventListener("click", async () => {
          if (confirm(`Delete "${song.title}" from saved songs?`)) {
            const ok = await persistDelete(id);
            if (ok === false) {
              await refreshSongsFromStorage();
            }
            showSavedSongs(); // Refresh the list
          }
        });
        songItem.appendChild(deleteButton);

        songsList.appendChild(songItem);
      });
      savedSongsDiv.appendChild(songsList);
    }

    songContent.appendChild(savedSongsDiv);
  }

  // Saved songs dropdown functionality
  const savedSongsBtn = document.getElementById("saved-songs-button");
  const songsDropdownContent = document.querySelector(
    "#songs-dropdown .dropdown-content"
  );
  const savedSongsContainer = document.getElementById("saved-songs-container");

  if (savedSongsBtn && songsDropdownContent) {
    savedSongsBtn.addEventListener("click", (e) => {
      e.stopPropagation();

      // Show fullscreen view instead of dropdown
      showFullscreenSavedSongs();

      // Close tools menu if open
      if (typeof window.closeToolsMenu === "function") {
        window.closeToolsMenu();
      } else {
        const toolsMenu = document.getElementById("tools-menu-content");
        if (toolsMenu) toolsMenu.classList.add("hidden");
      }

      // Close shortcuts popup if open
      const shortcutsPopup = document.getElementById("shortcuts-popup");
      if (shortcutsPopup && !shortcutsPopup.classList.contains("hidden")) {
        shortcutsPopup.classList.add("hidden");
      }
    });
  }

  // Initialize navigation buttons
  const prevSongBtn = document.getElementById("prev-song");
  const nextSongBtn = document.getElementById("next-song");

  if (prevSongBtn) {
    prevSongBtn.addEventListener("click", () => {
      if (typeof window.goToPreviousSong === "function") {
        window.goToPreviousSong();
      }
    });
  }

  if (nextSongBtn) {
    nextSongBtn.addEventListener("click", () => {
      if (typeof window.goToNextSong === "function") {
        window.goToNextSong();
      }
    });
  }

  // Helper function to limit string length
  function limitLength(str, maxLength) {
    if (str.length <= maxLength) return str;
    return str.substring(0, maxLength - 3) + "...";
  }

  // Update the saved songs dropdown content
  function updateSavedSongsDropdown() {
    if (!savedSongsContainer) return;

    const savedSongsData = localSongs;
    savedSongsContainer.innerHTML = "";

    const header = document.createElement("div");
    header.classList.add("songs-header");
    header.innerHTML = `<h3>Saved Songs</h3>`;
    savedSongsContainer.appendChild(header);

    const savedSongsEntries = getSongsInSortOrder().map((song) => [
      song.__songId,
      song,
    ]);

    if (savedSongsEntries.length === 0) {
      const noSongs = document.createElement("p");
      noSongs.textContent =
        "No songs saved yet. Extract a song to save it automatically.";
      noSongs.style.padding = "10px 5px";
      savedSongsContainer.appendChild(noSongs);
    } else {
      const songsList = document.createElement("ul");
      songsList.classList.add("songs-list");

      savedSongsEntries.forEach(([id, song]) => {
        const songItem = document.createElement("li");

        const songTitle = document.createElement("span");
        const limitedTitle = limitLength(song.title, 20);
        const limitedArtist = limitLength(song.artist, 20);
        songTitle.textContent = `${limitedTitle} - ${limitedArtist}`;
        songTitle.title = `${song.title} - ${song.artist}`; // Add tooltip for full names
        songItem.appendChild(songTitle);

        const loadButton = document.createElement("button");
        loadButton.textContent = "Load";
        loadButton.addEventListener("click", () => {
          displaySong(song);
          songsDropdownContent.classList.add("hidden");
        });
        songItem.appendChild(loadButton);

        // Add Rename button to dropdown
        const renameButton = document.createElement("button");
        renameButton.textContent = "Rename";
        renameButton.addEventListener("click", (e) => {
          e.stopPropagation();
          openRenameDialog(id, song, () => {
            updateSavedSongsDropdown();
          });
        });
        songItem.appendChild(renameButton);

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "X";
        deleteButton.classList.add("delete-button");
        deleteButton.title = "Delete Song";
        deleteButton.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (confirm(`Delete "${song.title}" from saved songs?`)) {
            const ok = await persistDelete(id);
            if (ok === false) {
              await refreshSongsFromStorage();
            }
            updateSavedSongsDropdown(); // Refresh the list
          }
        });
        songItem.appendChild(deleteButton);

        songsList.appendChild(songItem);
      });

      savedSongsContainer.appendChild(songsList);
    }
  }

  // Import/Export functionality
  const exportSongsBtn = document.getElementById("export-songs-button");
  const importSongsBtn = document.getElementById("import-songs-button");
  const importFileInput = document.getElementById("import-file-input");
  const importStatus = document.getElementById("import-status");

  // Export songs functionality
  if (exportSongsBtn) {
    exportSongsBtn.addEventListener("click", () => {
      const savedSongsData = JSON.stringify(localSongs);

      if (!savedSongsData || savedSongsData === "{}") {
        alert("No songs to export. Save some songs first!");
        return;
      }

      // Create JSON file blob
      const blob = new Blob([savedSongsData], { type: "application/json" });
      const url = URL.createObjectURL(blob);

      // Create download link
      const a = document.createElement("a");
      a.href = url;
      a.download = `smoothieficator-songs-${
        new Date().toISOString().split("T")[0]
      }.json`;
      document.body.appendChild(a);
      a.click();

      // Clean up
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 100);

      // Hide tools menu after export
      if (typeof window.closeToolsMenu === "function") {
        window.closeToolsMenu();
      }
    });
  }

  // Import songs functionality
  if (importSongsBtn && importFileInput) {
    importSongsBtn.addEventListener("click", () => {
      importFileInput.click();
    });

    importFileInput.addEventListener("change", (e) => {
      if (!e.target.files.length) return;

      const file = e.target.files[0];
      if (file.type !== "application/json" && !file.name.endsWith(".json")) {
        showImportStatus("Error: Please select a valid JSON file.", "error");
        return;
      }

      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const importedData = JSON.parse(event.target.result);

          // Validate imported data format
          if (typeof importedData !== "object" || importedData === null) {
            showImportStatus("Error: Invalid data format.", "error");
            return;
          }

          const importedSongs =
            importedData.songs && typeof importedData.songs === "object"
              ? importedData.songs
              : importedData;

          // Get current songs
          const currentSongs = { ...localSongs };

          // Count stats for user feedback
          let totalImported = 0;
          let newSongs = 0;
          let updatedSongs = 0;

          // Process imported songs
          Object.entries(importedSongs).forEach(([id, song]) => {
            // Validate song data
            if (!song || typeof song !== "object" || !song.title || !song.artist || !song.content) {
              return; // Skip invalid entries
            }

            // Initialize playCount if it doesn't exist
            if (typeof song.playCount === "undefined") {
              song.playCount = 0;
            }

            // Initialize dateAdded if it doesn't exist (for old exports)
            if (!song.dateAdded) {
              song.dateAdded = id; // Use the key as fallback
            }

            totalImported++;

            const existingEntry = Object.entries(currentSongs).find(
              ([savedId, savedSong]) =>
                (song.syncId && savedSong.syncId === song.syncId) ||
                savedId === id ||
                (savedSong.title === song.title &&
                  savedSong.artist === song.artist)
            );

            if (existingEntry) {
              updatedSongs++;
              // Update existing song, preserving playCount if higher and dateAdded
              const [existingId, existingSong] = existingEntry;
              const existingPlayCount = existingSong.playCount || 0;
              const importedPlayCount = song.playCount || 0;
              // Keep the higher play count
              song.playCount = Math.max(existingPlayCount, importedPlayCount);
              // Keep the newer lastPlayedAt
              const existingLast = existingSong.lastPlayedAt || "";
              const importedLast = song.lastPlayedAt || "";
              const newerLast = [existingLast, importedLast]
                .filter(Boolean)
                .sort()
                .pop();
              if (newerLast) {
                song.lastPlayedAt = newerLast;
              } else {
                delete song.lastPlayedAt;
              }
              // Preserve the original dateAdded (keep the earlier one)
              if (existingSong.dateAdded) {
                song.dateAdded = existingSong.dateAdded;
              }
              if (existingSong.syncId) {
                song.syncId = existingSong.syncId;
              } else if (!song.syncId) {
                song.syncId = generateSyncId();
              }
              if (typeof song.hidden === "undefined" && existingSong.hidden) {
                song.hidden = existingSong.hidden;
              }
              currentSongs[existingId] = song;
            } else {
              newSongs++;
              // Add as new song - preserve original dateAdded or use key as fallback
              if (!song.dateAdded) {
                song.dateAdded = id; // Use the timestamp key as fallback for old exports
              }
              if (!song.syncId) {
                song.syncId = generateSyncId();
              }
              currentSongs[id] = song;
            }
          });

          // Update cache and persist remotely/local fallback
          Object.keys(localSongs).forEach((key) => delete localSongs[key]);
          Object.assign(localSongs, currentSongs);
          ensureSongSyncIds(localSongs);
          const ok = await persistSongs();
          updateSavedSongsDropdown();
          if (ok === false) {
            showImportStatus(
              "Import saved locally, but the server library could not be updated.",
              "error"
            );
            return;
          }
          showImportStatus(
            `Import successful: ${totalImported} songs imported (${newSongs} new, ${updatedSongs} updated).`,
            "success"
          );
        } catch (error) {
          console.error("Import error:", error);
          showImportStatus(
            "Error: Could not parse the imported file.",
            "error"
          );
        }
      };

      reader.onerror = () => {
        showImportStatus("Error: Could not read the file.", "error");
      };

      reader.readAsText(file);

      // Reset the input so the same file can be selected again
      e.target.value = "";
    });
  }

  // Helper function to show import status
  function showImportStatus(message, type) {
    if (!importStatus) return;

    importStatus.textContent = message;
    importStatus.className =
      type === "error" ? "error-status" : "success-status";
    importStatus.classList.remove("hidden");

    // Auto-hide after 5 seconds
    setTimeout(() => {
      importStatus.classList.add("hidden");
    }, 5000);
  }

  // Fullscreen saved songs functionality
  let fullscreenSongsView = null;
  let selectedSongIndex = 0;
  let fullscreenSongsList = [];
  let allSongsData = []; // Store all songs for filtering
  let searchInput = null; // Store reference to search input
  const SORT_MODE_STORAGE_KEY = "songSortMode";
  const SEARCH_FILTER_STORAGE_KEY = "songSearchFilter";
  const MEAT_FILTER_STORAGE_KEY = "songMeatSmoothieFilter";
  const SHOW_HIDDEN_STORAGE_KEY = "songShowHidden";
  let openSongRowMenu = null;
  const sortModes = [
    { id: "newest", label: "Newest First" },
    { id: "oldest", label: "Oldest First" },
    { id: "songAZ", label: "Song Name (A-Ö)" },
    { id: "songZA", label: "Song Name (Ö-A)" },
    { id: "artistAZ", label: "Artist (A-Ö)" },
    { id: "artistZA", label: "Artist (Ö-A)" },
    { id: "playCount", label: "Most Played" },
    { id: "leastPlayed", label: "Least Played" },
    { id: "recentlyPlayed", label: "Recently Played" },
    { id: "leastRecentlyPlayed", label: "Least Recently Played" },
  ];
  const columnSorts = [
    { id: "name", label: "Name", defaultMode: "songAZ", otherMode: "songZA" },
    { id: "artist", label: "Artist", defaultMode: "artistAZ", otherMode: "artistZA" },
    { id: "added", label: "Added", defaultMode: "newest", otherMode: "oldest" },
    {
      id: "lastPlayed",
      label: "Last played",
      defaultMode: "recentlyPlayed",
      otherMode: "leastRecentlyPlayed",
    },
    { id: "plays", label: "Plays", defaultMode: "playCount", otherMode: "leastPlayed" },
  ];

  function isMeatSmoothieArtist(artist) {
    return String(artist || "").trim().toLowerCase() === "meat smoothie";
  }

  function isSongHidden(song) {
    return !!(song && song.hidden);
  }

  function applyHiddenFilter(entries) {
    if (showHiddenSongs) return entries;
    return entries.filter(([, song]) => !isSongHidden(song));
  }

  function applySortModeFilters(entries) {
    let filtered = applyHiddenFilter(entries);
    if (!meatSmoothieOnly) return filtered;
    return filtered.filter(([, song]) => isMeatSmoothieArtist(song.artist));
  }

  function readStoredSortMode() {
    try {
      const stored = localStorage.getItem(SORT_MODE_STORAGE_KEY);
      if (stored === "meatSmoothie") {
        return "songAZ";
      }
      if (stored && sortModes.some((mode) => mode.id === stored)) {
        return stored;
      }
    } catch {
      /* ignore */
    }
    return "newest";
  }

  function readStoredMeatFilter() {
    try {
      if (localStorage.getItem(SORT_MODE_STORAGE_KEY) === "meatSmoothie") {
        return true;
      }
      return localStorage.getItem(MEAT_FILTER_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  }

  function persistMeatFilter(enabled) {
    meatSmoothieOnly = !!enabled;
    try {
      localStorage.setItem(MEAT_FILTER_STORAGE_KEY, meatSmoothieOnly ? "true" : "false");
    } catch {
      /* ignore */
    }
  }

  function readStoredShowHidden() {
    try {
      return localStorage.getItem(SHOW_HIDDEN_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  }

  function persistShowHidden(enabled) {
    showHiddenSongs = !!enabled;
    try {
      localStorage.setItem(SHOW_HIDDEN_STORAGE_KEY, showHiddenSongs ? "true" : "false");
    } catch {
      /* ignore */
    }
  }

  function persistSortMode(mode) {
    try {
      localStorage.setItem(SORT_MODE_STORAGE_KEY, mode);
    } catch {
      /* ignore */
    }
  }

  function readStoredSearchFilter() {
    try {
      return localStorage.getItem(SEARCH_FILTER_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function persistSearchFilter(value) {
    persistedSearchFilter = String(value || "");
    try {
      localStorage.setItem(SEARCH_FILTER_STORAGE_KEY, persistedSearchFilter);
    } catch {
      /* ignore */
    }
  }

  let currentSortMode = readStoredSortMode();
  let persistedSearchFilter = readStoredSearchFilter();
  let meatSmoothieOnly = readStoredMeatFilter();
  let showHiddenSongs = readStoredShowHidden();

  // Function to sort songs based on current sort mode
  function sortSongs(songsArray, sortMode) {
    const sorted = [...songsArray]; // Create a copy to avoid mutating original

    switch (sortMode) {
      case "songAZ":
        sorted.sort((a, b) =>
          String(a[1].title || "").localeCompare(String(b[1].title || ""), "fi", {
            sensitivity: "base",
          })
        );
        break;
      case "songZA":
        sorted.sort((a, b) =>
          String(b[1].title || "").localeCompare(String(a[1].title || ""), "fi", {
            sensitivity: "base",
          })
        );
        break;
      case "artistAZ":
        sorted.sort((a, b) =>
          String(a[1].artist || "").localeCompare(String(b[1].artist || ""), "fi", {
            sensitivity: "base",
          })
        );
        break;
      case "artistZA":
        sorted.sort((a, b) =>
          String(b[1].artist || "").localeCompare(String(a[1].artist || ""), "fi", {
            sensitivity: "base",
          })
        );
        break;
      case "playCount":
        sorted.sort((a, b) => {
          const countA = a[1].playCount || 0;
          const countB = b[1].playCount || 0;
          return countB - countA; // Most played first
        });
        break;
      case "leastPlayed":
        sorted.sort((a, b) => {
          const countA = a[1].playCount || 0;
          const countB = b[1].playCount || 0;
          return countA - countB; // Least played first
        });
        break;
      case "recentlyPlayed":
        sorted.sort((a, b) => {
          const dateA = a[1].lastPlayedAt || "";
          const dateB = b[1].lastPlayedAt || "";
          if (!dateA && !dateB) return 0;
          if (!dateA) return 1; // missing dates last
          if (!dateB) return -1;
          return dateB.localeCompare(dateA);
        });
        break;
      case "leastRecentlyPlayed":
        sorted.sort((a, b) => {
          const dateA = a[1].lastPlayedAt || "";
          const dateB = b[1].lastPlayedAt || "";
          if (!dateA && !dateB) return 0;
          if (!dateA) return 1;
          if (!dateB) return -1;
          return dateA.localeCompare(dateB);
        });
        break;
      case "oldest":
        sorted.sort((a, b) => {
          const dateA = a[1].dateAdded || a[0];
          const dateB = b[1].dateAdded || b[0];
          return dateA.localeCompare(dateB);
        });
        break;
      case "newest":
      default:
        sorted.sort((a, b) => {
          const dateA = a[1].dateAdded || a[0];
          const dateB = b[1].dateAdded || b[0];
          return dateB.localeCompare(dateA);
        });
        break;
    }

    return sorted;
  }

  // Apply current sort and re-render the list
  function applySortAndRender() {
    // Get current search term
    const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : "";
    
    // Start with all songs, then sort-mode filters (e.g. Meat Smoothie)
    let songsToSort = applySortModeFilters(allSongsData);
    
    // Apply search filter if needed
    if (searchTerm) {
      songsToSort = songsToSort.filter(([, song]) => {
        const titleMatch = song.title.toLowerCase().includes(searchTerm);
        const artistMatch = song.artist.toLowerCase().includes(searchTerm);
        return titleMatch || artistMatch;
      });
    }
    
    // Apply sorting
    fullscreenSongsList = sortSongs(songsToSort, currentSortMode);
    selectedSongIndex = 0;
    
    // Re-render
    renderFilteredSongs();
  }

  // Cycle to next sort mode (for keyboard shortcut)
  function cycleNextSortMode() {
    const currentIndex = sortModes.findIndex(mode => mode.id === currentSortMode);
    const nextIndex = (currentIndex + 1) % sortModes.length;
    currentSortMode = sortModes[nextIndex].id;
    persistSortMode(currentSortMode);
    
    updateColumnSortHeaders();
    applySortAndRender();
  }

  // Cycle to previous sort mode (for keyboard shortcut)
  function cyclePrevSortMode() {
    const currentIndex = sortModes.findIndex(mode => mode.id === currentSortMode);
    const prevIndex = (currentIndex - 1 + sortModes.length) % sortModes.length;
    currentSortMode = sortModes[prevIndex].id;
    persistSortMode(currentSortMode);
    updateColumnSortHeaders();
    applySortAndRender();
  }

  function toggleColumnSort(columnId) {
    const column = columnSorts.find((entry) => entry.id === columnId);
    if (!column) return;
    if (currentSortMode === column.defaultMode) {
      currentSortMode = column.otherMode;
    } else {
      currentSortMode = column.defaultMode;
    }
    persistSortMode(currentSortMode);
    updateColumnSortHeaders();
    applySortAndRender();
  }

  function updateColumnSortHeaders() {
    document.querySelectorAll(".fullscreen-songs-column").forEach((button) => {
      const column = columnSorts.find((entry) => entry.id === button.dataset.column);
      if (!column) return;
      const isDefault = currentSortMode === column.defaultMode;
      const isOther = currentSortMode === column.otherMode;
      button.classList.toggle("is-active", isDefault || isOther);
      const descendingModes = [
        "newest",
        "recentlyPlayed",
        "playCount",
        "songZA",
        "artistZA",
      ];
      const activeMode = isDefault
        ? column.defaultMode
        : isOther
          ? column.otherMode
          : "";
      button.setAttribute(
        "aria-sort",
        !activeMode
          ? "none"
          : descendingModes.includes(activeMode)
            ? "descending"
            : "ascending"
      );
      const indicator = button.querySelector(".fullscreen-songs-column-indicator");
      if (indicator) {
        indicator.textContent = isDefault || isOther
          ? button.getAttribute("aria-sort") === "descending"
            ? "▼"
            : "▲"
          : "";
      }
    });
  }

  // Current song list for prev/next: sticky search filter + sticky sort
  function getSongsInSortOrder() {
    let entries = applySortModeFilters(Object.entries(localSongs));
    const searchTerm = persistedSearchFilter.toLowerCase().trim();
    if (searchTerm) {
      entries = entries.filter(([, song]) => {
        const titleMatch = String(song.title || "")
          .toLowerCase()
          .includes(searchTerm);
        const artistMatch = String(song.artist || "")
          .toLowerCase()
          .includes(searchTerm);
        return titleMatch || artistMatch;
      });
    }
    const sorted = sortSongs(entries, currentSortMode);
    const uniqueSongs = [];
    const seen = new Set();
    for (const [id, song] of sorted) {
      const key = song.syncId || id;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueSongs.push({ ...song, __songId: id });
    }
    return uniqueSongs;
  }

  function ensureSongsTable(content) {
    let table = content.querySelector(".fullscreen-songs-table");
    if (!table) {
      table = document.createElement("div");
      table.classList.add("fullscreen-songs-table");
      content.appendChild(table);
    }
    return table;
  }

  function createColumnHeaderRow() {
    const row = document.createElement("div");
    row.classList.add("fullscreen-songs-columns");
    row.setAttribute("role", "row");

    columnSorts.forEach((column) => {
      const button = document.createElement("button");
      button.type = "button";
      button.classList.add("fullscreen-songs-column");
      button.dataset.column = column.id;
      button.title = `Sort by ${column.label}`;
      const label = document.createElement("span");
      label.textContent = column.label;
      const indicator = document.createElement("span");
      indicator.classList.add("fullscreen-songs-column-indicator");
      button.appendChild(label);
      button.appendChild(indicator);
      button.addEventListener("click", () => {
        toggleColumnSort(column.id);
      });
      row.appendChild(button);
    });

    const actionsSpacer = document.createElement("span");
    actionsSpacer.classList.add("fullscreen-songs-column-actions");
    actionsSpacer.textContent = "";
    row.appendChild(actionsSpacer);
    return row;
  }

  function createFullscreenSongItem(id, song, index) {
    const songItem = document.createElement("li");
    songItem.dataset.songId = id;
    songItem.dataset.index = index;
    if (index === selectedSongIndex) {
      songItem.classList.add("selected");
    }

    const nameCell = document.createElement("div");
    nameCell.classList.add("fullscreen-songs-title");
    nameCell.textContent = song.title || "Untitled";

    const artistCell = document.createElement("div");
    artistCell.classList.add("fullscreen-songs-artist");
    artistCell.textContent = song.artist || "Unknown";

    const addedCell = document.createElement("div");
    addedCell.classList.add("fullscreen-songs-added");
    addedCell.textContent = formatMetaDate(song.dateAdded || id) || "—";

    const lastPlayedCell = document.createElement("div");
    lastPlayedCell.classList.add("fullscreen-songs-last-played");
    lastPlayedCell.textContent = formatMetaDate(song.lastPlayedAt) || "—";

    const playsCell = document.createElement("div");
    playsCell.classList.add("fullscreen-songs-plays");
    playsCell.textContent = String(song.playCount || 0);

    if (isSongHidden(song)) {
      songItem.classList.add("is-hidden");
    }

    const actions = document.createElement("div");
    actions.classList.add("fullscreen-songs-actions");

    const menuButton = document.createElement("button");
    menuButton.type = "button";
    menuButton.classList.add("fullscreen-songs-menu-button");
    menuButton.setAttribute("aria-label", `Actions for ${song.title || "song"}`);
    menuButton.setAttribute("aria-haspopup", "menu");
    menuButton.innerHTML = '<i class="fas fa-ellipsis-v" aria-hidden="true"></i>';
    menuButton.addEventListener("click", (e) => {
      e.stopPropagation();
      selectSongInFullscreen(index);
      toggleSongRowMenu(menuButton, id, song);
    });
    actions.appendChild(menuButton);

    songItem.appendChild(nameCell);
    songItem.appendChild(artistCell);
    songItem.appendChild(addedCell);
    songItem.appendChild(lastPlayedCell);
    songItem.appendChild(playsCell);
    songItem.appendChild(actions);

    songItem.addEventListener("click", (e) => {
      if (e.target.closest(".fullscreen-songs-actions")) return;
      if (index === selectedSongIndex && songItem.classList.contains("selected")) {
        loadSongFromLibrary(song);
        return;
      }
      selectSongInFullscreen(index);
    });

    return songItem;
  }

  function loadSongFromLibrary(song) {
    closeSongRowMenu();
    displaySong(song);
    closeFullscreenSavedSongs();
  }

  function closeSongRowMenu() {
    if (!openSongRowMenu) return;
    openSongRowMenu.remove();
    openSongRowMenu = null;
    document.removeEventListener("click", handleSongRowMenuOutsideClick, true);
  }

  function handleSongRowMenuOutsideClick(e) {
    if (!openSongRowMenu) return;
    if (openSongRowMenu.contains(e.target)) return;
    if (e.target.closest(".fullscreen-songs-menu-button")) return;
    closeSongRowMenu();
  }

  function toggleSongRowMenu(button, id, song) {
    const alreadyOpen = openSongRowMenu && openSongRowMenu.dataset.songId === id;
    closeSongRowMenu();
    if (alreadyOpen) return;

    const menu = document.createElement("div");
    menu.className = "fullscreen-songs-row-menu";
    menu.dataset.songId = id;
    menu.setAttribute("role", "menu");

    const renameItem = document.createElement("button");
    renameItem.type = "button";
    renameItem.setAttribute("role", "menuitem");
    renameItem.textContent = "Rename";
    renameItem.addEventListener("click", (e) => {
      e.stopPropagation();
      closeSongRowMenu();
      renameSongInFullscreen(id, song);
    });

    const hideItem = document.createElement("button");
    hideItem.type = "button";
    hideItem.setAttribute("role", "menuitem");
    hideItem.textContent = isSongHidden(song) ? "Unhide" : "Hide";
    hideItem.addEventListener("click", (e) => {
      e.stopPropagation();
      setSongHidden(id, !isSongHidden(song));
    });

    const deleteItem = document.createElement("button");
    deleteItem.type = "button";
    deleteItem.classList.add("is-danger");
    deleteItem.setAttribute("role", "menuitem");
    deleteItem.textContent = "Delete";
    deleteItem.addEventListener("click", (e) => {
      e.stopPropagation();
      closeSongRowMenu();
      deleteSongInFullscreen(id, song);
    });

    menu.appendChild(renameItem);
    menu.appendChild(hideItem);
    menu.appendChild(deleteItem);
    document.body.appendChild(menu);

    const rect = button.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 4;
    if (top + menuRect.height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - menuRect.height - 4);
    }
    let left = rect.right - menuRect.width;
    left = Math.min(Math.max(8, left), window.innerWidth - menuRect.width - 8);
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;

    openSongRowMenu = menu;
    document.addEventListener("click", handleSongRowMenuOutsideClick, true);
  }

  async function setSongHidden(id, hidden) {
    closeSongRowMenu();
    const current = localSongs[id];
    if (!current) return;
    const updatedSong = { ...current };
    if (hidden) {
      updatedSong.hidden = true;
    } else {
      delete updatedSong.hidden;
    }
    const ok = await persistSong(id, updatedSong);
    if (ok === false) {
      await refreshSongsFromStorage();
    }
    allSongsData = Object.entries(localSongs);
    applySortAndRender();
    updateSavedSongsDropdown();
  }

  // Show fullscreen saved songs view
  function showFullscreenSavedSongs() {
    const savedSongsData = localSongs;

    // Create fullscreen overlay
    fullscreenSongsView = document.createElement("div");
    fullscreenSongsView.classList.add("fullscreen-songs-view");

    // Header
    const header = document.createElement("div");
    header.classList.add("fullscreen-songs-header");

    const headerTop = document.createElement("div");
    headerTop.classList.add("fullscreen-songs-header-top");

    const title = document.createElement("h2");
    title.textContent = "Saved Songs";

    // Add search input
    const searchContainer = document.createElement("div");
    searchContainer.classList.add("fullscreen-songs-search");
    
    searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.placeholder = "Search...";
    searchInput.classList.add("fullscreen-songs-search-input");
    searchInput.value = persistedSearchFilter;
    searchInput.addEventListener("input", handleSearchInput);
    searchInput.addEventListener("keydown", handleSearchKeydown);

    const clearSearchButton = document.createElement("button");
    clearSearchButton.type = "button";
    clearSearchButton.classList.add("fullscreen-songs-clear-search");
    clearSearchButton.textContent = "clear";
    clearSearchButton.title = "Clear search";
    clearSearchButton.addEventListener("click", () => {
      if (!searchInput) return;
      searchInput.value = "";
      persistSearchFilter("");
      handleSearchInput();
      searchInput.focus();
    });

    searchContainer.appendChild(searchInput);
    searchContainer.appendChild(clearSearchButton);

    const meatFilterLabel = document.createElement("label");
    meatFilterLabel.classList.add("fullscreen-songs-meat-filter");
    const meatFilterInput = document.createElement("input");
    meatFilterInput.type = "checkbox";
    meatFilterInput.checked = meatSmoothieOnly;
    meatFilterInput.addEventListener("change", () => {
      persistMeatFilter(meatFilterInput.checked);
      applySortAndRender();
    });
    meatFilterLabel.appendChild(meatFilterInput);
    meatFilterLabel.appendChild(document.createTextNode("Meat Smoothie"));

    const hiddenFilterLabel = document.createElement("label");
    hiddenFilterLabel.classList.add("fullscreen-songs-meat-filter");
    const hiddenFilterInput = document.createElement("input");
    hiddenFilterInput.type = "checkbox";
    hiddenFilterInput.checked = showHiddenSongs;
    hiddenFilterInput.addEventListener("change", () => {
      persistShowHidden(hiddenFilterInput.checked);
      applySortAndRender();
    });
    hiddenFilterLabel.appendChild(hiddenFilterInput);
    hiddenFilterLabel.appendChild(document.createTextNode("Show hidden"));

    const closeButton = document.createElement("button");
    closeButton.classList.add("fullscreen-songs-close");
    closeButton.textContent = "Close";
    closeButton.addEventListener("click", closeFullscreenSavedSongs);

    headerTop.appendChild(title);
    headerTop.appendChild(searchContainer);
    headerTop.appendChild(meatFilterLabel);
    headerTop.appendChild(hiddenFilterLabel);
    headerTop.appendChild(closeButton);
    header.appendChild(headerTop);
    
    fullscreenSongsView.appendChild(header);

    // Content area
    const content = document.createElement("div");
    content.classList.add("fullscreen-songs-content");

    const savedSongsEntries = Object.entries(savedSongsData);

    if (savedSongsEntries.length === 0) {
      const emptyMessage = document.createElement("div");
      emptyMessage.classList.add("fullscreen-songs-empty");
      emptyMessage.textContent =
        "No songs saved yet. Add a song to get started!";
      content.appendChild(emptyMessage);
    } else {
      // Store all songs data; apply sticky search + sort-mode filters
      allSongsData = savedSongsEntries;
      let songsToSort = applySortModeFilters(allSongsData);
      const searchTerm = persistedSearchFilter.toLowerCase().trim();
      if (searchTerm) {
        songsToSort = songsToSort.filter(([, song]) => {
          const titleMatch = song.title.toLowerCase().includes(searchTerm);
          const artistMatch = song.artist.toLowerCase().includes(searchTerm);
          return titleMatch || artistMatch;
        });
      }
      fullscreenSongsList = sortSongs(songsToSort, currentSortMode);
      selectedSongIndex = 0;

      const table = document.createElement("div");
      table.classList.add("fullscreen-songs-table");
      table.appendChild(createColumnHeaderRow());

      if (fullscreenSongsList.length === 0) {
        const emptyMessage = document.createElement("div");
        emptyMessage.classList.add("fullscreen-songs-empty");
        emptyMessage.textContent = persistedSearchFilter
          ? "No songs match your search."
          : "No songs to show.";
        table.appendChild(emptyMessage);
      } else {
        const songsList = document.createElement("ul");
        songsList.classList.add("fullscreen-songs-list");
        songsList.id = "fullscreen-songs-list";

        fullscreenSongsList.forEach(([id, song], index) => {
          songsList.appendChild(createFullscreenSongItem(id, song, index));
        });

        table.appendChild(songsList);

        // Ensure first song is selected and visible
        setTimeout(() => {
          selectSongInFullscreen(0);
        }, 100);
      }
      content.appendChild(table);
    }

    fullscreenSongsView.appendChild(content);

    // Instructions footer
    const instructions = document.createElement("div");
    instructions.classList.add("fullscreen-songs-instructions");
    instructions.innerHTML = `
      <strong>Search:</strong> Type to filter • 
      <kbd>↑</kbd><kbd>↓</kbd> Navigate • Click selected row or <kbd>Enter</kbd> Load Song • 
      <kbd>←</kbd><kbd>→</kbd> Change Sort • Click a column to sort • <kbd>R</kbd> Rename • <kbd>Delete</kbd> Remove • <kbd>Esc</kbd> Clear/Close
    `;
    fullscreenSongsView.appendChild(instructions);

    // Add to DOM
    document.body.appendChild(fullscreenSongsView);
    updateColumnSortHeaders();

    // Add event listeners for keyboard navigation
    document.addEventListener("keydown", handleFullscreenSongsKeydown);

    // Focus the search input
    if (searchInput) {
      setTimeout(() => searchInput.focus(), 100);
    }
  }

  // Close fullscreen saved songs view
  function closeFullscreenSavedSongs() {
    closeRenameDialog();
    closeSongRowMenu();
    if (fullscreenSongsView) {
      document.removeEventListener("keydown", handleFullscreenSongsKeydown);
      document.body.removeChild(fullscreenSongsView);
      fullscreenSongsView = null;
      fullscreenSongsList = [];
      allSongsData = [];
      searchInput = null;
      selectedSongIndex = 0;
    }
  }

  // Handle keyboard navigation in fullscreen view
  function handleFullscreenSongsKeydown(e) {
    if (!fullscreenSongsView) return;
    if (isRenameDialogOpen()) return;

    if (e.key === "Escape" && openSongRowMenu) {
      e.preventDefault();
      e.stopPropagation();
      closeSongRowMenu();
      return;
    }

    // Don't handle keys if there are no songs
    if (fullscreenSongsList.length === 0) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeFullscreenSavedSongs();
      }
      return;
    }

    // Don't intercept typing in search input, except for specific navigation keys
    const isSearchFocused = document.activeElement === searchInput;
    
    switch (e.key) {
      case "ArrowUp":
        e.preventDefault();
        navigateFullscreenSongs(-1);
        break;

      case "ArrowDown":
        e.preventDefault();
        navigateFullscreenSongs(1);
        break;

      case "Enter":
        e.preventDefault();
        loadSelectedSong();
        break;

      case "Delete":
        // Only delete song if not focused on search input
        if (!isSearchFocused) {
          e.preventDefault();
          deleteSelectedSong();
        }
        break;

      case "Backspace":
        // Only delete song if not focused on search input
        if (!isSearchFocused) {
          e.preventDefault();
          deleteSelectedSong();
        }
        break;

      case "r":
      case "R":
        // Only rename if not focused on search input
        if (!isSearchFocused) {
          e.preventDefault();
          renameSelectedSong();
        }
        break;

      case "ArrowLeft":
        e.preventDefault();
        cyclePrevSortMode();
        break;

      case "ArrowRight":
        e.preventDefault();
        cycleNextSortMode();
        break;

      case "Escape":
        e.preventDefault();
        // If search has text, clear it; otherwise close the view
        if (isSearchFocused && searchInput.value) {
          searchInput.value = "";
          persistSearchFilter("");
          handleSearchInput();
        } else {
          closeFullscreenSavedSongs();
        }
        break;
    }
  }

  // Handle search input keydown for special keys
  function handleSearchKeydown(e) {
    // These keys are handled by handleFullscreenSongsKeydown
    // No need to do anything special here
  }

  // Handle search input changes
  function handleSearchInput() {
    if (!searchInput) return;
    persistSearchFilter(searchInput.value);
    // Use the new unified sort and render function
    applySortAndRender();
  }

  // Render the filtered songs list
  function renderFilteredSongs() {
    const content = document.querySelector(".fullscreen-songs-content");
    if (!content) return;
    closeSongRowMenu();
    
    const table = ensureSongsTable(content);

    // Get or create the songs list element
    let songsList = document.getElementById("fullscreen-songs-list");
    
    if (!table.querySelector(".fullscreen-songs-columns") && allSongsData.length > 0) {
      table.insertBefore(createColumnHeaderRow(), table.firstChild);
    }

    if (fullscreenSongsList.length === 0) {
      // Remove the list if it exists
      if (songsList) {
        songsList.remove();
      }
      
      // Remove any existing empty message
      const existingEmpty = table.querySelector(".fullscreen-songs-empty");
      if (existingEmpty) {
        existingEmpty.remove();
      }
      
      // Add empty message
      const emptyMessage = document.createElement("div");
      emptyMessage.classList.add("fullscreen-songs-empty");
      const searchTerm = searchInput
        ? searchInput.value.toLowerCase().trim()
        : persistedSearchFilter.toLowerCase().trim();
      emptyMessage.textContent = searchTerm
        ? "No songs match your search."
        : "No songs to show.";
      table.appendChild(emptyMessage);
      updateColumnSortHeaders();
      return;
    }
    
    // Remove any empty message
    const existingEmpty = table.querySelector(".fullscreen-songs-empty");
    if (existingEmpty) {
      existingEmpty.remove();
    }
    
    // Create the list if it doesn't exist
    if (!songsList) {
      songsList = document.createElement("ul");
      songsList.classList.add("fullscreen-songs-list");
      songsList.id = "fullscreen-songs-list";
      table.appendChild(songsList);
    }
    
    // Clear current list content
    songsList.innerHTML = "";
    
    // Render filtered songs
    fullscreenSongsList.forEach(([id, song], index) => {
      songsList.appendChild(createFullscreenSongItem(id, song, index));
    });
    updateColumnSortHeaders();
    
    // Select first song if available
    if (fullscreenSongsList.length > 0) {
      setTimeout(() => {
        selectSongInFullscreen(0);
      }, 10);
    }
  }

  // Navigate songs in fullscreen view
  function navigateFullscreenSongs(direction) {
    const newIndex = selectedSongIndex + direction;

    if (newIndex >= 0 && newIndex < fullscreenSongsList.length) {
      selectSongInFullscreen(newIndex);
    }
  }

  // Select a song in fullscreen view
  function selectSongInFullscreen(index) {
    const songsList = document.getElementById("fullscreen-songs-list");
    if (!songsList) return;

    // Remove previous selection
    const previousSelected = songsList.querySelector(".selected");
    if (previousSelected) {
      previousSelected.classList.remove("selected");
    }

    // Add new selection
    selectedSongIndex = index;
    const newSelected = songsList.children[index];
    if (newSelected) {
      newSelected.classList.add("selected");
      // Scroll into view
      newSelected.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  // Load the currently selected song
  function loadSelectedSong() {
    if (
      selectedSongIndex >= 0 &&
      selectedSongIndex < fullscreenSongsList.length
    ) {
      const [, song] = fullscreenSongsList[selectedSongIndex];
      loadSongFromLibrary(song);
    }
  }

  // Delete the currently selected song
  function deleteSelectedSong() {
    if (
      selectedSongIndex >= 0 &&
      selectedSongIndex < fullscreenSongsList.length
    ) {
      const [id, song] = fullscreenSongsList[selectedSongIndex];
      deleteSongInFullscreen(id, song);
    }
  }

  // Rename the currently selected song
  function renameSelectedSong() {
    if (
      selectedSongIndex >= 0 &&
      selectedSongIndex < fullscreenSongsList.length
    ) {
      const [id, song] = fullscreenSongsList[selectedSongIndex];
      renameSongInFullscreen(id, song);
    }
  }

  // Rename song in fullscreen view
  function renameSongInFullscreen(id, song) {
    openRenameDialog(id, song, () => {
      allSongsData = Object.entries(localSongs);
      applySortAndRender();
      updateSavedSongsDropdown();
    });
  }

  // Delete song in fullscreen view
  async function deleteSongInFullscreen(id, song) {
    if (confirm(`Delete "${song.title}" from saved songs?`)) {
      const deleted = await persistDelete(id);
      if (deleted === false) {
        await refreshSongsFromStorage();
        closeFullscreenSavedSongs();
        showFullscreenSavedSongs();
        return;
      }

      // Remove from UI and update arrays
      const songItem = document.querySelector(`[data-song-id="${id}"]`);
      if (songItem) {
        songItem.remove();
      }

      // Update both filtered and all songs lists
      fullscreenSongsList = fullscreenSongsList.filter(
        ([songId]) => songId !== id
      );
      allSongsData = allSongsData.filter(
        ([songId]) => songId !== id
      );

      // Adjust selected index if necessary
      if (selectedSongIndex >= fullscreenSongsList.length) {
        selectedSongIndex = Math.max(0, fullscreenSongsList.length - 1);
      }

      // If no songs left in filtered list
      if (fullscreenSongsList.length === 0) {
        // Check if there are songs in allSongsData (i.e., search is active)
        if (allSongsData.length === 0) {
          // No songs at all, close and reopen to show empty state
          closeFullscreenSavedSongs();
          showFullscreenSavedSongs();
        } else {
          // Songs exist but not in current search, show no matches message
          renderFilteredSongs();
        }
      } else {
        // Re-select current song
        selectSongInFullscreen(selectedSongIndex);
      }

      // Update the dropdown if it's open
      updateSavedSongsDropdown();
    }
  }

  // Make fullscreen function globally available
  window.showFullscreenSavedSongs = showFullscreenSavedSongs;
  window.closeFullscreenSavedSongs = closeFullscreenSavedSongs;
  window.getSongsInSortOrder = getSongsInSortOrder;

  // Initialize saved songs UI from remote/local storage.
  updateSavedSongsDropdown();
  renderWelcomeStats();
});
