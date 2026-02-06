const wordsButton = document.getElementById("wordsBtn");
const captureButton = document.getElementById("captureBtn");
const statusElement = document.getElementById("status");

function setStatus(message, isError = false) {
  statusElement.textContent = message || "";
  statusElement.classList.toggle("error", isError);
}

async function openCollectedWords() {
  const response = await chrome.runtime.sendMessage({ type: "OPEN_WORDS_PAGE" });
  if (!response?.ok) {
    setStatus("Failed to open words page.", true);
  }
}

function mapError(errorCode) {
  if (errorCode === "AUTH_REQUIRED") {
    return "Login required. Redirecting to HUM login.";
  }
  if (errorCode?.startsWith("TOKEN_FETCH_")) {
    return `Auth token fetch failed (${errorCode}).`;
  }
  if (errorCode === "UNSUPPORTED_HOST") {
    return "Use this on a YouTube Music tab.";
  }
  if (errorCode === "EXTRACT_FAILED" || errorCode === "NO_TITLE") {
    return "Could not read track metadata.";
  }
  if (errorCode === "BACKEND_POST_NETWORK") {
    return "Cannot reach capture API (network/CORS).";
  }
  if (errorCode?.startsWith("BACKEND_POST_")) {
    return `Send failed (${errorCode}).`;
  }
  return `Request failed (${errorCode}).`;
}

async function captureAndSend() {
  setStatus("Collecting track metadata...");
  captureButton.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({ type: "CAPTURE_AND_SEND" });
    if (!response?.ok) {
      setStatus(mapError(response?.error || "UNKNOWN"), true);
      return;
    }

    const title = response?.result?.track?.song_title || response?.result?.song_title;
    setStatus(title ? `Sent: ${title}` : "Sent.");
  } catch (error) {
    setStatus(mapError(error?.message || "UNKNOWN"), true);
  } finally {
    captureButton.disabled = false;
  }
}

captureButton.addEventListener("click", () => {
  void captureAndSend();
});

wordsButton.addEventListener("click", () => {
  void openCollectedWords();
});

