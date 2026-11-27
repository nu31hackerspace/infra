const DEFAULT_WILDCARDS = [
  "*jlcpcb*",
  "*jlc*",
  "*lcsc*",
  "*easyeda*",
  "*lceda*",
  "*oshwlab*"
];

const DEFAULT_DOMAINS = [
  "oshpark.com",
  "pcbway.com",
  "mouser.com",
  "mouser.co.uk",
  "digikey.com",
  "digikey.co.uk",
  "farnell.com",
  "rs-online.com",
  "ipinfo.io",
  "ifconfig.me",
  "ipleak.net"
];

const attemptedAuthRequests = new Set();

function getStorageArea(area, keys) {
  return new Promise((resolve) => {
    if (!area) {
      resolve({});
      return;
    }
    area.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        resolve({});
        return;
      }
      resolve(result || {});
    });
  });
}

async function loadEffectiveConfig() {
  const managedKeys = [
    "proxyHost",
    "proxyPort",
    "proxyUsername",
    "proxyPassword",
    "defaultMode",
    "extraDomains"
  ];
  const localKeys = [
    "mode",
    "proxyHost",
    "proxyPort",
    "proxyUsername",
    "proxyPassword",
    "extraDomains"
  ];

  const [managed, local] = await Promise.all([
    getStorageArea(chrome.storage.managed, managedKeys),
    getStorageArea(chrome.storage.local, localKeys)
  ]);

  const isManaged = Boolean(managed.proxyUsername && managed.proxyPassword);
  const proxyHost = (managed.proxyHost || local.proxyHost || "proxy.nu31.space").trim();
  const proxyPort = Number(managed.proxyPort || local.proxyPort || 443);
  const proxyUsername = managed.proxyUsername || local.proxyUsername || "";
  const proxyPassword = managed.proxyPassword || local.proxyPassword || "";
  const mode = local.mode || managed.defaultMode || "smart";

  const extra = [
    ...(Array.isArray(managed.extraDomains) ? managed.extraDomains : []),
    ...(Array.isArray(local.extraDomains) ? local.extraDomains : [])
  ]
    .map((d) => String(d).trim().toLowerCase().replace(/^\*\./, "").replace(/^\./, ""))
    .filter(Boolean);

  const domains = Array.from(new Set([...DEFAULT_DOMAINS, ...extra]));

  return {
    isManaged,
    mode,
    proxyHost,
    proxyPort,
    proxyUsername,
    proxyPassword,
    domains
  };
}

function buildSmartPacScript(proxyHost, proxyPort, domains) {
  const wildcardsJson = JSON.stringify(DEFAULT_WILDCARDS);
  const domainsJson = JSON.stringify(domains);
  const proxyToken = `HTTPS ${proxyHost}:${proxyPort}`;
  return `function FindProxyForURL(url, host) {
  host = host.toLowerCase();
  if (host === ${JSON.stringify(proxyHost.toLowerCase())}) {
    return "DIRECT";
  }
  var wildcards = ${wildcardsJson};
  for (var w = 0; w < wildcards.length; w++) {
    if (shExpMatch(host, wildcards[w])) {
      return ${JSON.stringify(proxyToken)};
    }
  }
  var domains = ${domainsJson};
  for (var i = 0; i < domains.length; i++) {
    var d = domains[i];
    if (host === d || shExpMatch(host, "*." + d)) {
      return ${JSON.stringify(proxyToken)};
    }
  }
  return "DIRECT";
}`;
}

function buildFullPacScript(proxyHost, proxyPort) {
  const proxyToken = `HTTPS ${proxyHost}:${proxyPort}`;
  return `function FindProxyForURL(url, host) {
  host = host.toLowerCase();
  if (isPlainHostName(host) ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === ${JSON.stringify(proxyHost.toLowerCase())} ||
      shExpMatch(host, "*.local") ||
      shExpMatch(host, "10.*") ||
      shExpMatch(host, "192.168.*")) {
    return "DIRECT";
  }
  return ${JSON.stringify(proxyToken)};
}`;
}

async function applyProxyState() {
  const cfg = await loadEffectiveConfig();

  if (cfg.mode === "off") {
    await chrome.proxy.settings.clear({ scope: "regular" });
    await chrome.privacy.network.webRTCIPHandlingPolicy.clear({ scope: "regular" });
    await chrome.action.setBadgeText({ text: "OFF" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6b7280" });
    return cfg;
  }

  // Prevent WebRTC STUN UDP from leaking the colleague's real ISP IP outside the proxy
  await chrome.privacy.network.webRTCIPHandlingPolicy.set({
    value: "disable_non_proxied_udp",
    scope: "regular"
  });

  const pacData =
    cfg.mode === "full"
      ? buildFullPacScript(cfg.proxyHost, cfg.proxyPort)
      : buildSmartPacScript(cfg.proxyHost, cfg.proxyPort, cfg.domains);

  await chrome.proxy.settings.set({
    value: {
      mode: "pac_script",
      pacScript: {
        data: pacData,
        mandatory: true
      }
    },
    scope: "regular"
  });

  if (cfg.mode === "full") {
    await chrome.action.setBadgeText({ text: "ALL" });
    await chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
  } else {
    await chrome.action.setBadgeText({ text: "UK" });
    await chrome.action.setBadgeBackgroundColor({ color: "#2563eb" });
  }

  return cfg;
}

chrome.webRequest.onAuthRequired.addListener(
  async (details, callback) => {
    if (!details.isProxy) {
      callback({});
      return;
    }

    if (attemptedAuthRequests.has(details.requestId)) {
      attemptedAuthRequests.delete(details.requestId);
      callback({});
      return;
    }

    const cfg = await loadEffectiveConfig();
    const challengerHost = (details.challenger && details.challenger.host || "").toLowerCase();

    if (
      challengerHost === cfg.proxyHost.toLowerCase() &&
      cfg.proxyUsername &&
      cfg.proxyPassword
    ) {
      if (attemptedAuthRequests.size > 500) {
        attemptedAuthRequests.clear();
      }
      attemptedAuthRequests.add(details.requestId);
      callback({
        authCredentials: {
          username: cfg.proxyUsername,
          password: cfg.proxyPassword
        }
      });
      return;
    }

    callback({});
  },
  { urls: ["<all_urls>"] },
  ["asyncBlocking"]
);

chrome.webRequest.onCompleted.addListener(
  (details) => attemptedAuthRequests.delete(details.requestId),
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => attemptedAuthRequests.delete(details.requestId),
  { urls: ["<all_urls>"] }
);

chrome.runtime.onInstalled.addListener(() => {
  applyProxyState();
});

chrome.runtime.onStartup.addListener(() => {
  applyProxyState();
});

chrome.storage.onChanged.addListener(() => {
  applyProxyState();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "GET_STATE") {
    loadEffectiveConfig().then((cfg) => sendResponse({ ok: true, cfg }));
    return true;
  }
  if (msg && msg.type === "APPLY_STATE") {
    applyProxyState().then((cfg) => sendResponse({ ok: true, cfg }));
    return true;
  }
  return false;
});
