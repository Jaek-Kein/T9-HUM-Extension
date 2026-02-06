const DEFAULT_SETTINGS = {
  apiUrl: "https://onewave-hackathon-backend.condev.workers.dev/v1/vocabulary/generate",
  tokenUrl: "https://api.onewave.com/v1/api/auth/extension-token",
  loginUrl: "https://2026-one-wave-t9-hum.vercel.app/login",
  wordsUrl: "https://2026-one-wave-t9-hum.vercel.app/words",
  appOrigin: "https://2026-one-wave-t9-hum.vercel.app",
  humUserToken: "",
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "SAVE_SETTINGS") {
    void saveSettings(message?.payload)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "GET_SETTINGS") {
    void getSettings()
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "OPEN_WORDS_PAGE") {
    void openWordsPage()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "CAPTURE_AND_SEND") {
    void captureAndSend()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || "CAPTURE_FAILED" }));
    return true;
  }
});

async function getSettings() {
  const stored = await chrome.storage.local.get([
    "apiUrl",
    "tokenUrl",
    "loginUrl",
    "wordsUrl",
    "appOrigin",
    "humUserToken",
  ]);
  return {
    apiUrl: normalizeApiUrl(sanitizeUrl(stored.apiUrl, DEFAULT_SETTINGS.apiUrl)),
    tokenUrl: sanitizeUrl(stored.tokenUrl, DEFAULT_SETTINGS.tokenUrl),
    loginUrl: sanitizeUrl(stored.loginUrl, DEFAULT_SETTINGS.loginUrl),
    wordsUrl: sanitizeUrl(stored.wordsUrl, DEFAULT_SETTINGS.wordsUrl),
    appOrigin: sanitizeUrl(stored.appOrigin, DEFAULT_SETTINGS.appOrigin),
    humUserToken: String(stored.humUserToken || ""),
  };
}

async function saveSettings(payload) {
  const apiUrl = normalizeApiUrl(sanitizeUrl(payload?.apiUrl, DEFAULT_SETTINGS.apiUrl));
  const tokenUrl = sanitizeUrl(payload?.tokenUrl, DEFAULT_SETTINGS.tokenUrl);
  const loginUrl = sanitizeUrl(payload?.loginUrl, DEFAULT_SETTINGS.loginUrl);
  const wordsUrl = sanitizeUrl(payload?.wordsUrl, DEFAULT_SETTINGS.wordsUrl);
  const appOrigin = sanitizeUrl(payload?.appOrigin, DEFAULT_SETTINGS.appOrigin);
  const humUserToken = String(payload?.humUserToken || "").trim();
  await chrome.storage.local.set({ apiUrl, tokenUrl, loginUrl, wordsUrl, appOrigin, humUserToken });
}

function sanitizeUrl(url, fallbackUrl) {
  const candidate = String(url || "").trim();
  if (!candidate) {
    return fallbackUrl;
  }
  return candidate;
}

function normalizeApiUrl(apiUrl) {
  const legacyUrl = "https://api.onewave.com/v1/api/captures";
  if (apiUrl === legacyUrl) {
    return DEFAULT_SETTINGS.apiUrl;
  }
  return apiUrl;
}

async function captureAndSend() {
  const settings = await getSettings();
  const humUserToken = await resolveHumUserToken(settings, true);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    throw new Error("NO_ACTIVE_TAB");
  }
  if (!tab.url.startsWith("https://music.youtube.com/")) {
    throw new Error("UNSUPPORTED_HOST");
  }

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["src/content.js"],
  });

  const extraction = await chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_META" });
  if (!extraction?.ok || !extraction?.track?.song_title) {
    throw new Error(extraction?.error || "EXTRACT_FAILED");
  }

  const payload = {
    song_title: extraction.track.song_title,
    artist: extraction.track.artist || "",
    album: extraction.track.album || "",
    source: extraction.track.source || "youtube-music",
    sourceUrl: tab.url,
    capturedAt: new Date().toISOString(),
    humUserToken,
    save: true,
  };

  let response;
  try {
    response = await fetch(settings.apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${humUserToken}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("BACKEND_POST_NETWORK");
  }

  if (!response.ok) {
    throw new Error(`BACKEND_POST_${response.status}`);
  }

  return { payload, track: extraction.track };
}

async function openWordsPage() {
  const settings = await getSettings();
  await chrome.tabs.create({ url: settings.wordsUrl });
}

async function resolveHumUserToken(settings, openLoginOnFail) {
  const localToken = String(settings.humUserToken || "").trim();
  if (localToken) {
    return localToken;
  }

  try {
    const token = await requestTokenFromSession(settings.tokenUrl);
    if (token) {
      await chrome.storage.local.set({ humUserToken: token });
      return token;
    }
  } catch (error) {
    const code = String(error?.message || "TOKEN_FETCH_FAILED");
    if (code.startsWith("TOKEN_FETCH_")) {
      const localStorageToken = await readTokenFromAppLocalStorage(settings.appOrigin);
      if (localStorageToken) {
        await chrome.storage.local.set({ humUserToken: localStorageToken });
        return localStorageToken;
      }
    } else {
      throw error;
    }
  }

  const localStorageToken = await readTokenFromAppLocalStorage(settings.appOrigin);
  if (localStorageToken) {
    await chrome.storage.local.set({ humUserToken: localStorageToken });
    return localStorageToken;
  }

  if (openLoginOnFail) {
    await chrome.tabs.create({ url: settings.loginUrl });
  }

  throw new Error("AUTH_REQUIRED");
}

async function requestTokenFromSession(tokenUrl) {
  let response;
  try {
    response = await fetch(tokenUrl, {
      method: "GET",
      credentials: "include",
      headers: {
        Accept: "application/json",
      },
    });
  } catch {
    throw new Error("TOKEN_FETCH_NETWORK");
  }

  if (response.status === 401 || response.status === 403) {
    return "";
  }

  if (!response.ok) {
    throw new Error(`TOKEN_FETCH_${response.status}`);
  }

  const data = await response.json();
  return readTokenValue(data);
}

async function readTokenFromAppLocalStorage(appOrigin) {
  const normalizedOrigin = String(appOrigin || "").replace(/\/+$/, "");
  if (!normalizedOrigin) {
    return "";
  }

  const tabs = await chrome.tabs.query({ url: `${normalizedOrigin}/*` });
  if (!tabs.length) {
    return "";
  }

  for (const tab of tabs) {
    if (!tab.id) {
      continue;
    }

    const execution = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const keys = Object.keys(window.localStorage || {});
        const preferredKeys = [
          "humUserToken",
          "accessToken",
          "token",
          "authToken",
          "onewave_auth_token",
          "onewave_user_token",
          "onewave_auth_session",
          "userInfo",
          "user",
          "profile",
        ];

        const keyCandidates = [...preferredKeys, ...keys];

        const tryExtract = (rawValue) => {
          const value = String(rawValue || "").trim();
          if (!value || value === "1") {
            return "";
          }

          if (/^eyJ[A-Za-z0-9_-]+\./.test(value)) {
            return value;
          }

          try {
            const parsed = JSON.parse(value);
            if (parsed && typeof parsed === "object") {
              const nested = [
                parsed.humUserToken,
                parsed.token,
                parsed.accessToken,
                parsed.authToken,
                parsed?.data?.humUserToken,
                parsed?.data?.token,
                parsed?.data?.accessToken,
              ];
              for (const item of nested) {
                const token = String(item || "").trim();
                if (token && token !== "1") {
                  return token;
                }
              }
            }
          } catch {
            return "";
          }

          return "";
        };

        for (const key of keyCandidates) {
          const raw = window.localStorage.getItem(key);
          const token = tryExtract(raw);
          if (token) {
            return token;
          }
        }

        return "";
      },
    });

    const token = String(execution?.[0]?.result || "").trim();
    if (token) {
      return token;
    }
  }

  return "";
}

function readTokenValue(data) {
  if (!data || typeof data !== "object") {
    return "";
  }

  const candidates = [
    data.humUserToken,
    data.token,
    data.accessToken,
    data?.data?.humUserToken,
    data?.data?.token,
    data?.data?.accessToken,
  ];

  for (const candidate of candidates) {
    const value = String(candidate || "").trim();
    if (value) {
      return value;
    }
  }

  return "";
}

