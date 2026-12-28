// Safe song rendering (escape user text; controlled markup only)
(function () {
  const CHORD_TAG_REGEX = /\[ch\](.*?)\[\/ch\]/g;
  const LEGACY_SECTION_HTML = /<div class="section-title">[^<]+<\/div>/g;
  // Any full-line [Label] is a section (must match lineElToRaw serialize)
  const SECTION_LINE_REGEX = /^\[([^\]]+)\]$/;

  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stripRawHtml(text) {
    return String(text ?? "").replace(/<[^>]*>/g, "");
  }

  function normalizeContent(content) {
    return stripRawHtml(content).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }

  function appendChordLine(parent, lineText, options = {}) {
    const line = document.createElement("div");
    line.className = "chord-line";

    const showDiagrams =
      !options.forceNameOnly &&
      window.chordDiagrams &&
      typeof window.chordDiagrams.isEnabled === "function" &&
      window.chordDiagrams.isEnabled();

    const chordRegex = /\[ch\](.*?)\[\/ch\]/g;
    let lastIndex = 0;
    let match;

    while ((match = chordRegex.exec(lineText)) !== null) {
      if (match.index > lastIndex) {
        line.appendChild(document.createTextNode(lineText.slice(lastIndex, match.index)));
      }
      const chordSpan = document.createElement("span");
      chordSpan.className = "chord";
      chordSpan.textContent = match[1];

      if (showDiagrams) {
        const block = document.createElement("span");
        block.className = "chord-block";
        block.appendChild(chordSpan);
        if (
          window.chordDiagrams &&
          typeof window.chordDiagrams.createMiniDiagram === "function"
        ) {
          const diagram = window.chordDiagrams.createMiniDiagram(match[1]);
          if (diagram) block.appendChild(diagram);
        }
        line.appendChild(block);
      } else {
        line.appendChild(chordSpan);
      }

      lastIndex = chordRegex.lastIndex;
    }

    if (lastIndex < lineText.length) {
      line.appendChild(document.createTextNode(lineText.slice(lastIndex)));
    }

    parent.appendChild(line);
  }

  function fillSongBody(body, content, options = {}) {
    let normalized = normalizeContent(content);
    normalized = normalized.replace(LEGACY_SECTION_HTML, "");
    body.replaceChildren();

    const lines = normalized.split("\n");
    // Trailing empty split entries become accumulating spacers on rebuild
    while (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Chord lines take priority over section (e.g. [ch]Am[/ch] is not a section)
      if (/\[ch\].*\[\/ch\]/.test(line)) {
        appendChordLine(body, line, options);
        continue;
      }

      const sectionMatch = line.match(SECTION_LINE_REGEX);
      if (sectionMatch) {
        const sectionDiv = document.createElement("div");
        sectionDiv.className = "section-title";
        sectionDiv.textContent = sectionMatch[1].trim();
        body.appendChild(sectionDiv);
        continue;
      }

      if (line.trim() === "") {
        const spacer = document.createElement("div");
        spacer.className = "spacer";
        // Spacers need a visible line box while editing
        if (options.editableSpacers) {
          spacer.innerHTML = "<br>";
        }
        body.appendChild(spacer);
      } else {
        const lyric = document.createElement("div");
        lyric.className = "lyric-line";
        lyric.textContent = line;
        body.appendChild(lyric);
      }
    }

    if (body.childNodes.length === 0 && options.editableSpacers) {
      const lyric = document.createElement("div");
      lyric.className = "lyric-line";
      lyric.innerHTML = "<br>";
      body.appendChild(lyric);
    }
  }

  function renderSongBodyOnly(content, bodyEl, options = {}) {
    if (!bodyEl) return;
    fillSongBody(bodyEl, content, options);
  }

  function renderSongToContainer(song, container) {
    container.replaceChildren();

    const header = document.createElement("div");
    header.classList.add("song-header");

    const titleEl = document.createElement("h2");
    titleEl.textContent = song.title || "";
    header.appendChild(titleEl);

    const artistEl = document.createElement("h3");
    artistEl.textContent = `by ${song.artist || ""}`;
    header.appendChild(artistEl);

    container.appendChild(header);

    // Viewport clips; scroll plane is content-height and receives translateY.
    // (If the plane itself is flex-height-constrained, overflow is clipped and
    // translating only moves the empty box off-screen.)
    const scrollViewport = document.createElement("div");
    scrollViewport.classList.add("song-scroll-viewport");

    const scrollPlane = document.createElement("div");
    scrollPlane.classList.add("song-scroll-plane");

    const body = document.createElement("div");
    body.classList.add("song-body");
    fillSongBody(body, song.content || "");

    scrollPlane.appendChild(body);

    // Lead-in space so last lyrics can scroll up; SONG END sits at the true end
    // and maxTimelinePosition keeps it from leaving the viewport.
    const endLeadIn = document.createElement("div");
    endLeadIn.className = "song-end-lead-in";
    endLeadIn.setAttribute("aria-hidden", "true");
    scrollPlane.appendChild(endLeadIn);

    const endMarker = document.createElement("button");
    endMarker.type = "button";
    endMarker.className = "song-end-marker";
    endMarker.setAttribute("aria-label", "Song end — go to next song");
    endMarker.title = "Next song →";
    const endLabel = document.createElement("span");
    endLabel.className = "song-end-label";
    endLabel.textContent = "SONG END";
    const endHint = document.createElement("span");
    endHint.className = "song-end-hint";
    endHint.textContent = "Next song →";
    endMarker.appendChild(endLabel);
    endMarker.appendChild(endHint);
    endMarker.addEventListener("click", () => {
      if (typeof window.goToNextSong === "function") {
        window.goToNextSong();
      }
    });
    scrollPlane.appendChild(endMarker);

    scrollViewport.appendChild(scrollPlane);
    container.appendChild(scrollViewport);
  }

  function chordLineToRaw(lineEl) {
    let result = "";
    lineEl.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        result += node.textContent;
      } else if (
        node.nodeType === Node.ELEMENT_NODE &&
        node.classList &&
        node.classList.contains("chord-block")
      ) {
        const chordEl = node.querySelector(".chord");
        if (chordEl) {
          result += `[ch]${chordEl.textContent}[/ch]`;
        }
      } else if (
        node.nodeType === Node.ELEMENT_NODE &&
        node.classList &&
        node.classList.contains("chord")
      ) {
        result += `[ch]${node.textContent}[/ch]`;
      } else if (
        node.nodeType === Node.ELEMENT_NODE &&
        node.classList &&
        node.classList.contains("chord-diagram")
      ) {
        /* skip diagram SVG in raw export */
      } else if (node.textContent && !(node.classList && node.classList.contains("chord-diagram"))) {
        // Ignore pure diagram wrappers; keep other text
        if (!node.querySelector || !node.querySelector(".chord-diagram-svg")) {
          result += node.textContent;
        }
      }
    });
    return result;
  }

  function lineElToRaw(line) {
    if (!line || line.nodeType !== Node.ELEMENT_NODE) return "";
    if (line.classList.contains("section-title")) {
      return `[${line.textContent.trim()}]`;
    }
    // Any line with chord spans must serialize as [ch] tags (even if still lyric-line)
    if (
      line.classList.contains("chord-line") ||
      line.querySelector(".chord") ||
      /\[ch\].*\[\/ch\]/.test(line.innerHTML || "")
    ) {
      return chordLineToRaw(line);
    }
    if (line.classList.contains("lyric-line")) {
      const text = (line.textContent || "").replace(/\u00a0/g, " ");
      if (text === "\n" || text === "") return "";
      return text;
    }
    if (line.classList.contains("spacer")) {
      return "";
    }
    if (line.tagName === "DIV") {
      return (line.textContent || "").replace(/\u00a0/g, " ").trimEnd();
    }
    return "";
  }

  function extractRawContentFromDom(songBody) {
    const lines = [];
    Array.from(songBody.children || []).forEach((line) => {
      if (line.nodeType !== Node.ELEMENT_NODE) return;
      lines.push(lineElToRaw(line));
    });
    // Drop trailing spacers/empty lines so extract→rebuild does not grow blanks
    while (lines.length > 0 && lines[lines.length - 1] === "") {
      lines.pop();
    }
    return lines.join("\n").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }

  window.songRender = {
    escapeHtml,
    renderSongToContainer,
    renderSongBodyOnly,
    extractRawContentFromDom,
    lineElToRaw,
    chordLineToRaw,
  };
})();
