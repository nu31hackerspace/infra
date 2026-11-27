const modeButtons = document.querySelectorAll(".mode-btn");
const checkIpBtn = document.getElementById("checkIpBtn");
const ipResult = document.getElementById("ipResult");
const managedBadge = document.getElementById("managedBadge");
const credWarn = document.getElementById("credWarn");
const settingsBox = document.getElementById("settingsBox");
const hostInput = document.getElementById("proxyHost");
const portInput = document.getElementById("proxyPort");
const userInput = document.getElementById("proxyUsername");
const passInput = document.getElementById("proxyPassword");
const saveBtn = document.getElementById("saveBtn");

function renderState(cfg) {
  modeButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === cfg.mode);
  });

  hostInput.value = cfg.proxyHost || "proxy.nu31.space";
  portInput.value = cfg.proxyPort || 443;
  userInput.value = cfg.proxyUsername || "";
  passInput.value = cfg.proxyPassword || "";

  if (cfg.isManaged) {
    managedBadge.style.display = "inline-block";
    settingsBox.style.display = "none";
    credWarn.style.display = "none";
  } else {
    managedBadge.style.display = "none";
    const missingCreds = !cfg.proxyUsername || !cfg.proxyPassword;
    credWarn.style.display = missingCreds && cfg.mode !== "off" ? "block" : "none";
    if (missingCreds) {
      settingsBox.open = true;
    }
  }
}

chrome.runtime.sendMessage({ type: "GET_STATE" }, (res) => {
  if (res && res.ok) {
    renderState(res.cfg);
  }
});

modeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.dataset.mode;
    chrome.storage.local.set({ mode }, () => {
      chrome.runtime.sendMessage({ type: "APPLY_STATE" }, (res) => {
        if (res && res.ok) {
          renderState(res.cfg);
        }
      });
    });
  });
});

saveBtn.addEventListener("click", () => {
  chrome.storage.local.set(
    {
      proxyHost: hostInput.value.trim() || "proxy.nu31.space",
      proxyPort: Number(portInput.value) || 443,
      proxyUsername: userInput.value.trim(),
      proxyPassword: passInput.value
    },
    () => {
      saveBtn.textContent = "Saved ✓";
      setTimeout(() => {
        saveBtn.textContent = "Save Settings";
      }, 1200);
      chrome.runtime.sendMessage({ type: "APPLY_STATE" }, (res) => {
        if (res && res.ok) {
          renderState(res.cfg);
        }
      });
    }
  );
});

checkIpBtn.addEventListener("click", async () => {
  ipResult.textContent = "Checking via ipinfo.io...";
  try {
    const resp = await fetch("https://ipinfo.io/json", { cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = await resp.json();
    ipResult.textContent = `IP: ${data.ip} — ${data.city || "?"}, ${data.country || "?"} (${data.org || ""})`;
  } catch (err) {
    ipResult.textContent = `Error: ${err.message}. Check DNS for proxy.nu31.space and credentials.`;
  }
});
