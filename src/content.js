chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "EXTRACT_META") {
    return;
  }

  try {
    const track = extractTrack();
    if (!track.song_title) {
      sendResponse({ ok: false, error: "NO_TITLE" });
      return;
    }

    sendResponse({ ok: true, track });
  } catch {
    sendResponse({ ok: false, error: "EXTRACT_FAILED" });
  }
});

function extractTrack() {
  const mediaSessionMetadata = navigator.mediaSession?.metadata;
  if (mediaSessionMetadata?.title) {
    return {
      song_title: sanitize(mediaSessionMetadata.title),
      artist: sanitize(mediaSessionMetadata.artist || ""),
      album: sanitize(mediaSessionMetadata.album || ""),
      source: "mediaSession",
    };
  }

  const titleElement = document.querySelector("ytmusic-player-bar .title");
  const artistElement = document.querySelector("ytmusic-player-bar .byline");
  const title = sanitize(titleElement?.textContent || "");
  const artist = sanitize(artistElement?.textContent || "");

  if (title) {
    return { song_title: title, artist, album: "", source: "dom" };
  }

  const metaTitle = firstMetaContent([
    'meta[property="og:title"]',
    'meta[name="title"]',
    'meta[itemprop="name"]',
  ]);
  const metaArtist = firstMetaContent([
    'meta[name="author"]',
    'meta[property="music:musician"]',
    'meta[property="og:description"]',
  ]);

  if (metaTitle) {
    return {
      song_title: sanitize(metaTitle),
      artist: sanitize(metaArtist || ""),
      album: "",
      source: "meta",
    };
  }

  return {
    song_title: sanitize(document.title),
    artist: "",
    album: "",
    source: "titleFallback",
  };
}

function firstMetaContent(selectors) {
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    const content = sanitize(element?.getAttribute("content") || "");
    if (content) {
      return content;
    }
  }

  return "";
}

function sanitize(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 200);
}
