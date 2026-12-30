// Remote + local fallback storage adapter
(function () {
  function appApiUrl(fileName) {
    const path = window.location.pathname || "/";
    const dir = path.endsWith("/")
      ? path
      : path.slice(0, path.lastIndexOf("/") + 1);
    return dir + "api/" + fileName;
  }

  const REMOTE_ENDPOINT =
    window.SMOOTHIEFICATOR_STORAGE_ENDPOINT || appApiUrl("songs.php");
  const NOW_PLAYING_WRITE_ENDPOINT =
    window.SMOOTHIEFICATOR_NOW_PLAYING_WRITE_ENDPOINT ||
    appApiUrl("now-playing-write.php");
  const LOCAL_CACHE_KEY = "savedSongs";
  const REQUEST_TIMEOUT_MS = 20000;
  const SAVE_RETRY_COUNT = 3;

  let writeChain = Promise.resolve();
  let lastRemoteLoadOk = false;

  function isAuthError(error) {
    return Boolean(error && (error.status === 401 || error.status === 403));
  }

  function withAuthOptions(options) {
    return {
      credentials: "same-origin",
      ...options,
    };
  }

  function normalizeSongs(input) {
    if (!input || typeof input !== "object") {
      return {};
    }

    // New format: { songs: {...}, updatedAt: "..." }
    if (input.songs && typeof input.songs === "object") {
      return input.songs;
    }

    // Legacy format: { "<id>": song, ... }
    return input;
  }

  function readLocalCache() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_CACHE_KEY) || "{}");
    } catch (error) {
      console.warn("Could not parse local cache, resetting.", error);
      return {};
    }
  }

  function writeLocalCache(songs) {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(songs || {}));
  }

  function withTimeout(ms) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return { controller, timer };
  }

  function setSyncStatus(message, type) {
    const statusElement = document.getElementById("sync-status");
    if (!statusElement) return;

    statusElement.textContent = message;
    statusElement.dataset.state = type || "idle";
    statusElement.classList.remove("hidden");
  }

  function enqueueWrite(task) {
    const run = writeChain.then(task, task);
    writeChain = run.catch(() => {});
    return run;
  }

  async function fetchWithRetry(url, options, retries) {
    let lastError = null;
    for (let attempt = 1; attempt <= retries; attempt++) {
      const { controller, timer } = withTimeout(REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(url, {
          ...withAuthOptions(options),
          signal: controller.signal,
        });
        if (!response.ok) {
          const error = new Error(`Request failed (${response.status})`);
          error.status = response.status;
          throw error;
        }
        return response;
      } catch (error) {
        lastError = error;
        if (
          error &&
          (error.status === 401 ||
            error.status === 403 ||
            error.status === 405 ||
            error.status === 501)
        ) {
          break;
        }
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError || new Error("Request failed");
  }

  async function loadSongs() {
    const { controller, timer } = withTimeout(REQUEST_TIMEOUT_MS);

    try {
      setSyncStatus("Syncing library…", "saving");

      const response = await fetch(REMOTE_ENDPOINT, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
        cache: "no-store",
        credentials: "same-origin",
      });

      if (!response.ok) {
        const error = new Error(`Remote load failed (${response.status})`);
        error.status = response.status;
        throw error;
      }

      const payload = await response.json();
      const songs = normalizeSongs(payload);
      writeLocalCache(songs);
      lastRemoteLoadOk = true;
      setSyncStatus("Library synced", "ok");
      return songs;
    } catch (error) {
      lastRemoteLoadOk = false;
      console.warn("Remote load failed, using local cache.", error);
      setSyncStatus(
        isAuthError(error)
          ? "Login required — local cache only"
          : "Offline — local cache only",
        "warning"
      );
      return readLocalCache();
    } finally {
      clearTimeout(timer);
    }
  }

  function songsForStorage(songs) {
    const out = {};
    Object.entries(songs || {}).forEach(([id, song]) => {
      out[id] = song && typeof song === "object" ? songForStorage(song) : song;
    });
    return out;
  }

  function isUnsupportedMethodError(error) {
    return Boolean(error && (error.status === 405 || error.status === 501));
  }

  async function postLibrary(songs) {
    await fetchWithRetry(
      REMOTE_ENDPOINT,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          songs: songsForStorage(songs),
          updatedAt: new Date().toISOString(),
        }),
      },
      SAVE_RETRY_COUNT
    );
  }

  async function saveSongs(songs) {
    const songsToSave = songsForStorage(songs);
    writeLocalCache(songsToSave);
    setSyncStatus("Saving library…", "saving");

    return enqueueWrite(async () => {
      try {
        await postLibrary(songsToSave);
        setSyncStatus("Library synced", "ok");
        return true;
      } catch (error) {
        console.warn("Remote save failed, local cache updated only.", error);
        setSyncStatus("Save failed — local only", "error");
        return false;
      }
    });
  }

  function songForStorage(song) {
    const copy = { ...song };
    delete copy.__songId;
    delete copy.timestamp;
    return copy;
  }

  async function saveSong(id, song) {
    const songId = String(id || "").trim();
    if (!songId || !song || typeof song !== "object") {
      setSyncStatus("Save failed — missing song id", "error");
      return false;
    }

    song = songForStorage(song);
    const cache = readLocalCache();
    cache[songId] = song;
    writeLocalCache(cache);
    setSyncStatus("Saving library…", "saving");

    return enqueueWrite(async () => {
      try {
        try {
          await fetchWithRetry(
            REMOTE_ENDPOINT,
            {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify({ id: songId, song }),
            },
            SAVE_RETRY_COUNT
          );
        } catch (error) {
          if (!isUnsupportedMethodError(error)) {
            throw error;
          }
          await postLibrary(readLocalCache());
        }
        setSyncStatus("Library synced", "ok");
        return true;
      } catch (error) {
        console.warn("Remote song save failed, local cache updated only.", error);
        setSyncStatus("Save failed — local only", "error");
        return false;
      }
    });
  }

  async function deleteSong(id) {
    const songId = String(id || "").trim();
    if (!songId) {
      setSyncStatus("Delete failed — missing song id", "error");
      return false;
    }

    const cache = readLocalCache();
    delete cache[songId];
    writeLocalCache(cache);
    setSyncStatus("Saving library…", "saving");

    return enqueueWrite(async () => {
      try {
        try {
          await fetchWithRetry(
            REMOTE_ENDPOINT,
            {
              method: "DELETE",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify({ id: songId }),
            },
            SAVE_RETRY_COUNT
          );
        } catch (error) {
          if (!isUnsupportedMethodError(error)) {
            throw error;
          }
          await postLibrary(readLocalCache());
        }
        setSyncStatus("Library synced", "ok");
        return true;
      } catch (error) {
        console.warn("Remote song delete failed, local cache updated only.", error);
        setSyncStatus("Save failed — local only", "error");
        return false;
      }
    });
  }

  async function publishNowPlaying(songId) {
    try {
      await fetchWithRetry(
        NOW_PLAYING_WRITE_ENDPOINT,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ songId: songId || "" }),
        },
        SAVE_RETRY_COUNT
      );
      return true;
    } catch (error) {
      console.warn("Now-playing update failed.", error);
      return false;
    }
  }

  window.songStorage = {
    loadSongs,
    saveSongs,
    saveSong,
    deleteSong,
    readLocalCache,
    writeLocalCache,
    setSyncStatus,
    publishNowPlaying,
    normalizeSongs,
    didRemoteLoadSucceed() {
      return lastRemoteLoadOk;
    },
  };
})();
