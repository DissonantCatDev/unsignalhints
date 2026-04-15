const API_BASE = "https://unsignal-hints.dissonantcatdev.workers.dev";
const ACTIVE_SESSION_KEY = "unsignal.activeSession";
const PENDING_PENALTY_KEY = "unsignal.pendingPenalty";

const dom = {
  puzzleInput: document.getElementById("puzzleInput"),
  startButton: document.getElementById("startButton"),
  statusMessage: document.getElementById("statusMessage"),
  hintButtons: [1, 2, 3].map((level) =>
    document.getElementById(`hintBtn${level}`),
  ),
  countdowns: [1, 2, 3].map((level) =>
    document.getElementById(`countdown${level}`),
  ),
  hints: [1, 2, 3].map((level) => document.getElementById(`hint${level}`)),
};

let appState = {
  sessionToken: null,
  puzzleId: "",
  startedAt: 0,
  unlockAtSeconds: [60, 180, 300],
  revealedLevels: new Set(),
};

let countdownInterval = null;

bootstrap();

function bootstrap() {
  detectRefreshPenalty();
  bindEvents();
  resetCards();

  showStatus("Type a code like Puzzle 1.1 to begin.");
}

function bindEvents() {
  dom.startButton.addEventListener("click", startPuzzle);

  dom.puzzleInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      startPuzzle();
    }
  });

  dom.hintButtons.forEach((button, index) => {
    button.addEventListener("click", () => revealHint(index + 1));
  });
}

function detectRefreshPenalty() {
  const active = readStorage(ACTIVE_SESSION_KEY);
  if (!active || !active.sessionToken) {
    return;
  }

  writeStorage(PENDING_PENALTY_KEY, {
    sessionToken: active.sessionToken,
    savedAt: Date.now(),
  });

  localStorage.removeItem(ACTIVE_SESSION_KEY);
  showStatus(
    "Refresh detected. Your next run will get a +1:00 penalty.",
    "warn",
  );
}

async function startPuzzle() {
  const puzzleId = dom.puzzleInput.value.trim();
  if (!puzzleId) {
    showStatus("Type a valid code. Example: Puzzle 1.1", "warn");
    return;
  }

  dom.startButton.disabled = true;

  const pendingPenalty = readStorage(PENDING_PENALTY_KEY);

  try {
    const { response, data } = await apiPost("/api/start", {
      puzzleId,
      previousSessionToken: pendingPenalty?.sessionToken || null,
    });

    if (!response.ok) {
      const errorMessage = data?.error || "Could not start that puzzle.";
      showStatus(errorMessage, "warn");
      return;
    }

    appState = {
      sessionToken: data.sessionToken,
      puzzleId: data.puzzleId,
      startedAt: data.startedAt,
      unlockAtSeconds: data.unlockAtSeconds,
      revealedLevels: new Set(),
    };

    writeStorage(ACTIVE_SESSION_KEY, {
      sessionToken: appState.sessionToken,
      puzzleId: appState.puzzleId,
      startedAt: appState.startedAt,
    });

    localStorage.removeItem(PENDING_PENALTY_KEY);

    resetCards();
    startTicker();

    const penaltyLabel =
      data.penaltySeconds > 0 ? " Penalty applied: +1:00." : "";
    showStatus(`Puzzle ${appState.puzzleId} started.${penaltyLabel}`, "ok");
  } catch (error) {
    showStatus("Connection error with the hints server.", "warn");
    console.error(error);
  } finally {
    dom.startButton.disabled = false;
  }
}

async function revealHint(level) {
  if (!appState.sessionToken) {
    showStatus("Start a puzzle first.", "warn");
    return;
  }

  const button = dom.hintButtons[level - 1];
  button.disabled = true;

  try {
    const { response, data } = await apiPost("/api/hint", {
      sessionToken: appState.sessionToken,
      level,
    });

    if (!response.ok) {
      if (
        response.status === 423 &&
        typeof data?.remainingSeconds === "number"
      ) {
        const remaining = formatClock(data.remainingSeconds);
        showStatus(
          `Hint ${level} is still locked. ${remaining} remaining.`,
          "warn",
        );
      } else {
        showStatus(data?.error || "Could not fetch that hint.", "warn");
      }
      return;
    }

    dom.hints[level - 1].textContent = data.hint;
    appState.revealedLevels.add(level);
    showStatus(`Hint ${level} revealed.`, "ok");

    if (appState.revealedLevels.size === 3) {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      localStorage.removeItem(PENDING_PENALTY_KEY);
    }
  } catch (error) {
    showStatus("Error while requesting the hint.", "warn");
    console.error(error);
  } finally {
    renderCountdowns();
  }
}

function resetCards() {
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

  dom.countdowns.forEach((el) => {
    el.textContent = "--:--";
  });

  dom.hints.forEach((el) => {
    el.textContent = "";
  });

  dom.hintButtons.forEach((button) => {
    button.disabled = true;
  });
}

function startTicker() {
  if (countdownInterval) {
    clearInterval(countdownInterval);
  }

  renderCountdowns();
  countdownInterval = setInterval(renderCountdowns, 1000);
}

function renderCountdowns() {
  if (!appState.sessionToken) {
    return;
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - appState.startedAt) / 1000),
  );

  appState.unlockAtSeconds.forEach((unlockSecond, index) => {
    const level = index + 1;
    const remaining = Math.max(0, unlockSecond - elapsedSeconds);
    const isReady = remaining === 0;

    dom.countdowns[index].textContent = formatClock(remaining);

    const alreadyRevealed = appState.revealedLevels.has(level);
    dom.hintButtons[index].disabled = !isReady || alreadyRevealed;

    if (alreadyRevealed) {
      dom.hintButtons[index].textContent = `Hint ${level} revealed`;
    } else if (isReady) {
      dom.hintButtons[index].textContent = `Show hint ${level}`;
    } else {
      dom.hintButtons[index].textContent = `Wait ${formatClock(remaining)}`;
    }
  });
}

function formatClock(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (safeSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function showStatus(message, type = "") {
  dom.statusMessage.textContent = message;
  dom.statusMessage.classList.remove("warn", "ok");

  if (type) {
    dom.statusMessage.classList.add(type);
  }
}

function readStorage(key) {
  const raw = localStorage.getItem(key);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

async function apiPost(path, payload) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  return { response, data };
}
