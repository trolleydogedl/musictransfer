var SongBridgeApp = (() => {
  // matcher.js
  var EDITION_FLAGS = {
    remix: [/\bremix\b/, /\brework\b/, /\bvip\b/, /\bmix\b/],
    edit: [/\bedit\b/, /\bradio edit\b/],
    extended: [/\bextended\b/, /\bextended mix\b/],
    live: [/\blive\b/, /\blive at\b/],
    acoustic: [/\bacoustic\b/],
    instrumental: [/\binstrumental\b/],
    remaster: [/\bremaster(ed)?\b/, /\b20\d\d remaster(ed)?\b/],
    explicit: [/\bexplicit\b/],
    clean: [/\bclean\b/],
    demo: [/\bdemo\b/],
    karaoke: [/\bkaraoke\b/],
    tribute: [/\btribute\b/],
    cover: [/\bcover\b/],
    nightcore: [/\bnightcore\b/],
    slowed: [/\bslowed\b/, /\bslowed down\b/],
    spedup: [/\bsped up\b/, /\bspeed up\b/, /\bspedup\b/]
  };
  var STOP_WORDS = /* @__PURE__ */ new Set([
    "the",
    "a",
    "an",
    "and",
    "or",
    "of",
    "to",
    "in",
    "on",
    "for",
    "by",
    "feat",
    "ft",
    "with"
  ]);
  var SOFT_TITLE_WORDS = /* @__PURE__ */ new Set([
    "version",
    "original",
    "track",
    "audio"
  ]);
  function normalizeText(value) {
    return (value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[’']/g, "").replace(/[()\[\]{}]/g, " ").replace(/\b(featuring|feat\.?|ft\.?)\b/g, " ").replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
  }
  function splitArtists(value) {
    return normalizeText(value).split(/\b(?:,| and | x | vs | with )\b/g).map((part) => part.trim()).filter(Boolean);
  }
  function extractEditionFlags(value) {
    const normalized = normalizeText(value);
    const flags = /* @__PURE__ */ new Set();
    Object.entries(EDITION_FLAGS).forEach(([flag, patterns]) => {
      if (patterns.some((pattern) => pattern.test(normalized))) {
        flags.add(flag);
      }
    });
    return flags;
  }
  function stripEditionNoise(value) {
    let output = normalizeText(value);
    Object.values(EDITION_FLAGS).forEach((patterns) => {
      patterns.forEach((pattern) => {
        output = output.replace(pattern, " ");
      });
    });
    return output.replace(/\s+/g, " ").trim();
  }
  function tokenizeTitle(value) {
    return stripEditionNoise(value).split(" ").map((token) => token.trim()).filter((token) => token && !STOP_WORDS.has(token) && !SOFT_TITLE_WORDS.has(token));
  }
  function tokenizeArtist(value) {
    return normalizeText(value).split(" ").map((token) => token.trim()).filter((token) => token && !STOP_WORDS.has(token));
  }
  function tokenSet(tokens) {
    return new Set(tokens);
  }
  function coverageScore(expectedTokens, candidateTokens) {
    if (!expectedTokens.length || !candidateTokens.length) return 0;
    const expected = tokenSet(expectedTokens);
    const candidate = tokenSet(candidateTokens);
    let shared = 0;
    expected.forEach((token) => {
      if (candidate.has(token)) shared += 1;
    });
    return shared / expected.size;
  }
  function jaccardScore(aTokens, bTokens) {
    if (!aTokens.length || !bTokens.length) return 0;
    const a = tokenSet(aTokens);
    const b = tokenSet(bTokens);
    let intersection = 0;
    a.forEach((token) => {
      if (b.has(token)) intersection += 1;
    });
    const union = (/* @__PURE__ */ new Set([...a, ...b])).size;
    return union ? intersection / union : 0;
  }
  function bigrams(value) {
    const normalized = stripEditionNoise(value).replace(/\s+/g, "");
    if (normalized.length < 2) return normalized ? [normalized] : [];
    const grams = [];
    for (let i = 0; i < normalized.length - 1; i += 1) {
      grams.push(normalized.slice(i, i + 2));
    }
    return grams;
  }
  function diceScore(aValue, bValue) {
    const a = bigrams(aValue);
    const b = bigrams(bValue);
    if (!a.length || !b.length) return 0;
    const counts = /* @__PURE__ */ new Map();
    a.forEach((gram) => counts.set(gram, (counts.get(gram) || 0) + 1));
    let overlap = 0;
    b.forEach((gram) => {
      const current = counts.get(gram) || 0;
      if (current > 0) {
        overlap += 1;
        counts.set(gram, current - 1);
      }
    });
    return 2 * overlap / (a.length + b.length);
  }
  function artistScore(sourceTrack, candidateTrack) {
    const sourceArtists = sourceTrack.artists.length ? sourceTrack.artists : sourceTrack.artist ? splitArtists(sourceTrack.artist) : [];
    const candidateArtists = (candidateTrack.artists || []).flatMap(splitArtists);
    if (!sourceArtists.length || !candidateArtists.length) {
      return { score: 0.45, reasons: ["artist missing on one side"] };
    }
    const sourceJoinedTokens = sourceArtists.flatMap(tokenizeArtist);
    const candidateJoinedTokens = candidateArtists.flatMap(tokenizeArtist);
    const primaryCoverage = coverageScore(tokenizeArtist(sourceArtists[0]), candidateJoinedTokens);
    const fullCoverage = coverageScore(sourceJoinedTokens, candidateJoinedTokens);
    const nameSimilarity = Math.max(
      ...sourceArtists.map(
        (artist) => Math.max(...candidateArtists.map((candidate) => diceScore(artist, candidate)), 0)
      )
    );
    const score = Math.max(0, Math.min(1, 0.45 * primaryCoverage + 0.25 * fullCoverage + 0.3 * nameSimilarity));
    const reasons = [];
    if (primaryCoverage > 0.9) reasons.push("primary artist aligned");
    if (fullCoverage > 0.7) reasons.push("supporting artists aligned");
    if (!reasons.length && score > 0.6) reasons.push("artist names close");
    if (!reasons.length && score < 0.45) reasons.push("artist mismatch risk");
    return { score, reasons };
  }
  function titleScore(sourceTrack, candidateTrack) {
    const expectedTokens = tokenizeTitle(sourceTrack.title || sourceTrack.original || "");
    const candidateTokens = tokenizeTitle(candidateTrack.title || candidateTrack.name || "");
    const coverage = coverageScore(expectedTokens, candidateTokens);
    const jaccard = jaccardScore(expectedTokens, candidateTokens);
    const dice = diceScore(sourceTrack.title || sourceTrack.original || "", candidateTrack.title || candidateTrack.name || "");
    const score = Math.max(0, Math.min(1, 0.4 * coverage + 0.2 * jaccard + 0.4 * dice));
    const reasons = [];
    if (coverage >= 0.95) reasons.push("title tokens fully covered");
    if (dice >= 0.9) reasons.push("title phrasing very close");
    if (!reasons.length && score < 0.55) reasons.push("title mismatch risk");
    return { score, reasons };
  }
  function editionScore(sourceTrack, candidateTrack, options) {
    const sourceFlags = /* @__PURE__ */ new Set([
      ...extractEditionFlags(sourceTrack.original),
      ...extractEditionFlags(sourceTrack.title),
      ...sourceTrack.explicit ? ["explicit"] : [],
      ...sourceTrack.clean ? ["clean"] : []
    ]);
    const candidateFlags = /* @__PURE__ */ new Set([
      ...extractEditionFlags(candidateTrack.title || candidateTrack.name),
      ...extractEditionFlags(candidateTrack.album),
      ...candidateTrack.explicit ? ["explicit"] : [],
      ...candidateTrack.clean ? ["clean"] : []
    ]);
    const hardNegativeFlags = ["karaoke", "tribute", "nightcore", "slowed", "spedup"];
    if (options.rejectUnofficial && hardNegativeFlags.some((flag) => candidateFlags.has(flag) && !sourceFlags.has(flag))) {
      return {
        score: 0,
        reasons: ["unofficial or altered version"],
        reject: true
      };
    }
    const expectedCore = ["remix", "edit", "extended", "live", "acoustic", "instrumental", "remaster", "demo"];
    let penalty = 0;
    const reasons = [];
    expectedCore.forEach((flag) => {
      const sourceHas = sourceFlags.has(flag);
      const candidateHas = candidateFlags.has(flag);
      if (sourceHas && candidateHas) reasons.push(flag + " matches");
      if (sourceHas !== candidateHas) {
        penalty += options.strictEditions ? 0.3 : 0.14;
      }
    });
    if (options.preferExplicit) {
      if (sourceFlags.has("explicit") && !candidateFlags.has("explicit") && !candidateFlags.has("clean")) {
        penalty += 0.08;
      }
      if (sourceFlags.has("clean") && candidateFlags.has("explicit")) {
        penalty += 0.1;
      }
    }
    const score = Math.max(0, 1 - penalty);
    if (!reasons.length && score > 0.88) reasons.push("edition compatible");
    if (!reasons.length && score < 0.6) reasons.push("edition mismatch risk");
    return { score, reasons, reject: false };
  }
  function durationScore(sourceTrack, candidateTrack, options) {
    if (!options.useDuration) return { score: 0.5, reasons: ["duration disabled"] };
    if (!sourceTrack.durationMs || !candidateTrack.durationMs) {
      return { score: 0.55, reasons: ["duration unavailable"] };
    }
    const deltaSeconds = Math.abs(sourceTrack.durationMs - candidateTrack.durationMs) / 1e3;
    let score;
    if (deltaSeconds <= 2) score = 1;
    else if (deltaSeconds <= 5) score = 0.94;
    else if (deltaSeconds <= 10) score = 0.82;
    else if (deltaSeconds <= 20) score = 0.62;
    else if (deltaSeconds <= 35) score = 0.34;
    else score = 0.08;
    const reasons = [];
    if (deltaSeconds <= 5) reasons.push("duration nearly exact");
    else if (deltaSeconds <= 15) reasons.push("duration close");
    else if (deltaSeconds > 35) reasons.push("duration far off");
    return { score, reasons, deltaSeconds };
  }
  function parseTrackLine(line, index) {
    const cleaned = String(line || "").trim().replace(/^\d+[.)-]\s*/, "").replace(/^[-*]\s*/, "");
    if (!cleaned) return null;
    const pieces = cleaned.split(/\s+-\s+/);
    let artist = "";
    let title = cleaned;
    if (pieces.length >= 2) {
      artist = pieces[0].trim();
      title = pieces.slice(1).join(" - ").trim();
    }
    return {
      id: "src-" + index,
      index,
      original: cleaned,
      artist,
      artists: artist ? splitArtists(artist) : [],
      title,
      explicit: /\bexplicit\b/i.test(cleaned),
      clean: /\bclean\b/i.test(cleaned),
      durationMs: null
    };
  }
  function scoreCandidate(sourceTrack, candidateTrack, options = {}) {
    const mergedOptions = {
      strictEditions: true,
      rejectUnofficial: true,
      preferExplicit: false,
      useDuration: true,
      ...options
    };
    const title = titleScore(sourceTrack, candidateTrack);
    const artist = artistScore(sourceTrack, candidateTrack);
    const edition = editionScore(sourceTrack, candidateTrack, mergedOptions);
    const duration = durationScore(sourceTrack, candidateTrack, mergedOptions);
    if (edition.reject) {
      return {
        score: 0,
        reasons: edition.reasons,
        rejected: true,
        breakdown: { title, artist, edition, duration }
      };
    }
    const score = Math.max(
      0,
      Math.min(
        1,
        0.4 * title.score + 0.28 * artist.score + 0.22 * edition.score + 0.1 * duration.score
      )
    );
    const reasons = [...title.reasons, ...artist.reasons, ...edition.reasons, ...duration.reasons].filter(Boolean).slice(0, 5);
    return {
      score,
      reasons,
      rejected: false,
      breakdown: { title, artist, edition, duration }
    };
  }
  function chooseBestCandidate(sourceTrack, candidates, options = {}) {
    const ranked = candidates.map((candidate) => {
      const evaluation = scoreCandidate(sourceTrack, candidate, options);
      return {
        candidate,
        ...evaluation
      };
    }).sort((left, right) => right.score - left.score);
    const best = ranked[0] || null;
    const second = ranked[1] || null;
    const margin = best ? Math.max(0, best.score - (second ? second.score : 0)) : 0;
    return {
      best,
      second,
      ranked,
      margin,
      confidence: best ? Math.round(best.score * 100) : 0,
      marginPoints: Math.round(margin * 100)
    };
  }

  // data/demo-catalog.js
  var demoCatalog = {
    spotify: [
      {
        id: "sp-1",
        platform: "spotify",
        title: "One More Time",
        artists: ["Daft Punk"],
        album: "Discovery",
        durationMs: 320357,
        url: "https://open.spotify.com/track/demo1"
      },
      {
        id: "sp-2",
        platform: "spotify",
        title: "One More Time - Radio Edit",
        artists: ["Daft Punk"],
        album: "One More Time",
        durationMs: 26e4,
        url: "https://open.spotify.com/track/demo2"
      },
      {
        id: "sp-3",
        platform: "spotify",
        title: "Style",
        artists: ["Taylor Swift"],
        album: "1989",
        durationMs: 231e3,
        explicit: false,
        url: "https://open.spotify.com/track/demo3"
      },
      {
        id: "sp-4",
        platform: "spotify",
        title: "Style - Taylor's Version",
        artists: ["Taylor Swift"],
        album: "1989 (Taylor's Version)",
        durationMs: 231e3,
        url: "https://open.spotify.com/track/demo4"
      },
      {
        id: "sp-5",
        platform: "spotify",
        title: "Delilah (pull me out of this)",
        artists: ["Fred again.."],
        album: "Actual Life 3",
        durationMs: 25e4,
        explicit: true,
        url: "https://open.spotify.com/track/demo5"
      },
      {
        id: "sp-6",
        platform: "spotify",
        title: "Flowers",
        artists: ["Miley Cyrus"],
        album: "Endless Summer Vacation",
        durationMs: 2e5,
        url: "https://open.spotify.com/track/demo6"
      },
      {
        id: "sp-7",
        platform: "spotify",
        title: "Flowers (Acoustic)",
        artists: ["Miley Cyrus"],
        album: "Endless Summer Vacation",
        durationMs: 204e3,
        url: "https://open.spotify.com/track/demo7"
      },
      {
        id: "sp-8",
        platform: "spotify",
        title: "Flowers - Karaoke Version",
        artists: ["Backtrack Professional Karaoke Band"],
        album: "Karaoke Hits",
        durationMs: 201e3,
        url: "https://open.spotify.com/track/demo8"
      }
    ],
    youtube: [
      {
        id: "yt-1",
        platform: "youtube",
        title: "Daft Punk - One More Time (Official Audio)",
        artists: ["Daft Punk"],
        album: "YouTube",
        durationMs: 32e4,
        url: "https://youtube.com/watch?v=demo1"
      },
      {
        id: "yt-2",
        platform: "youtube",
        title: "Daft Punk - One More Time (Slowed + Reverb)",
        artists: ["edit channel"],
        album: "YouTube",
        durationMs: 353e3,
        url: "https://youtube.com/watch?v=demo2"
      },
      {
        id: "yt-3",
        platform: "youtube",
        title: "Taylor Swift - Style (Official Music Video)",
        artists: ["Taylor Swift"],
        album: "YouTube",
        durationMs: 231e3,
        url: "https://youtube.com/watch?v=demo3"
      },
      {
        id: "yt-4",
        platform: "youtube",
        title: "Taylor Swift - Style cover",
        artists: ["cover artist"],
        album: "YouTube",
        durationMs: 228e3,
        url: "https://youtube.com/watch?v=demo4"
      },
      {
        id: "yt-5",
        platform: "youtube",
        title: "Fred again.. - Delilah (pull me out of this)",
        artists: ["Fred again.."],
        album: "YouTube",
        durationMs: 25e4,
        explicit: true,
        url: "https://youtube.com/watch?v=demo5"
      },
      {
        id: "yt-6",
        platform: "youtube",
        title: "Miley Cyrus - Flowers (Official Video)",
        artists: ["Miley Cyrus"],
        album: "YouTube",
        durationMs: 2e5,
        url: "https://youtube.com/watch?v=demo6"
      },
      {
        id: "yt-7",
        platform: "youtube",
        title: "Miley Cyrus - Flowers (Acoustic)",
        artists: ["Miley Cyrus"],
        album: "YouTube",
        durationMs: 204e3,
        url: "https://youtube.com/watch?v=demo7"
      }
    ]
  };

  // config.js
  var currentUrl = new URL(window.location.href);
  currentUrl.search = "";
  currentUrl.hash = "";
  var config = {
    spotify: {
      enabled: true,
      clientId: "b233fd1ccecc45dfb6fdbef54dc29017",
      redirectUri: "https://trolleydogedl.github.io/musictransfer/",
      scopes: [
        "playlist-read-private",
        "playlist-read-collaborative",
        "playlist-modify-private",
        "playlist-modify-public",
        "user-read-private",
        "user-read-email"
      ]
    },
    youtube: {
      enabled: true,
      clientId: "825557283670-tord63qf1i844kc12i0ht604bpjilal1.apps.googleusercontent.com",
      apiKey: "AIzaSyBba3YmuhC41QC0thmsFxbjbvG0ttHYwLw",
      scopes: [
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/youtube"
      ]
    }
  };

  // adapters/spotify.js
  var AUTH_STORAGE_KEY = "songbridge.spotify.auth";
  var CODE_VERIFIER_KEY = "songbridge.spotify.code_verifier";
  var STATE_KEY = "songbridge.spotify.oauth_state";
  function isPlaceholder(value) {
    return !value || /^YOUR_/.test(value);
  }
  function readAuth() {
    try {
      return JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "null");
    } catch {
      return null;
    }
  }
  function writeAuth(value) {
    if (!value) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return;
    }
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(value));
  }
  function clearOAuthState() {
    localStorage.removeItem(CODE_VERIFIER_KEY);
    localStorage.removeItem(STATE_KEY);
  }
  function randomString(length = 64) {
    const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const values = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(values, (value) => possible[value % possible.length]).join("");
  }
  async function sha256(value) {
    const encoder = new TextEncoder();
    const data = encoder.encode(value);
    return crypto.subtle.digest("SHA-256", data);
  }
  function base64UrlEncode(input) {
    const bytes = new Uint8Array(input);
    let binary = "";
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  }
  async function buildCodeChallenge(verifier) {
    return base64UrlEncode(await sha256(verifier));
  }
  function parsePlaylistId(input) {
    const raw = String(input || "").trim();
    if (!raw) return "";
    if (/^[A-Za-z0-9]{22}$/.test(raw)) return raw;
    const uriMatch = raw.match(/^spotify:playlist:([A-Za-z0-9]{22})$/i);
    if (uriMatch) return uriMatch[1];
    const urlMatch = raw.match(/spotify\.com\/playlist\/([A-Za-z0-9]{22})/i);
    if (urlMatch) return urlMatch[1];
    return "";
  }
  function normalizeTrack(item) {
    if (!item) return null;
    return {
      id: item.id,
      platform: "spotify",
      title: item.name,
      artists: (item.artists || []).map((artist) => artist.name).filter(Boolean),
      album: item.album?.name || "",
      durationMs: item.duration_ms || null,
      explicit: Boolean(item.explicit),
      clean: false,
      url: item.external_urls?.spotify || "",
      original: `${(item.artists || []).map((artist) => artist.name).join(", ")} - ${item.name}`,
      artist: item.artists?.[0]?.name || "",
      index: null
    };
  }
  async function fetchToken(body) {
    const response = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams(body)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error_description || payload.error || "Spotify token exchange failed.");
    }
    return payload;
  }
  async function spotifyApi(path, options = {}) {
    const token = await spotifyAdapter.getAccessToken();
    const url = /^https?:\/\//i.test(path) ? path : `https://api.spotify.com${path}`;
    const response = await fetch(url, {
      method: options.method || "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...options.body ? { "Content-Type": "application/json" } : {},
        ...options.headers || {}
      },
      body: options.body ? JSON.stringify(options.body) : void 0
    });
    if (response.status === 204) return null;
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error?.message || payload.error_description || "Spotify API request failed.");
    }
    return payload;
  }
  var spotifyAdapter = {
    name: "spotify",
    isConfigured() {
      return Boolean(config.spotify?.enabled && !isPlaceholder(config.spotify.clientId));
    },
    enabled() {
      return this.isConfigured();
    },
    getStoredAuth() {
      return readAuth();
    },
    isAuthenticated() {
      const auth = readAuth();
      return Boolean(auth?.accessToken && auth?.expiresAt && auth.expiresAt > Date.now() + 6e4);
    },
    async handleRedirect() {
      const url = new URL(window.location.href);
      const code = url.searchParams.get("code");
      const state2 = url.searchParams.get("state");
      const error = url.searchParams.get("error");
      if (!code && !error) return null;
      try {
        if (error) {
          throw new Error(`Spotify login failed: ${error}`);
        }
        const storedState = localStorage.getItem(STATE_KEY);
        const codeVerifier = localStorage.getItem(CODE_VERIFIER_KEY);
        if (!state2 || state2 !== storedState) {
          throw new Error("Spotify login failed because the returned state did not match.");
        }
        if (!codeVerifier) {
          throw new Error("Spotify login failed because the PKCE verifier was missing.");
        }
        const tokenResponse = await fetchToken({
          client_id: config.spotify.clientId,
          grant_type: "authorization_code",
          code,
          redirect_uri: config.spotify.redirectUri,
          code_verifier: codeVerifier
        });
        const auth = {
          accessToken: tokenResponse.access_token,
          refreshToken: tokenResponse.refresh_token || null,
          scope: tokenResponse.scope || "",
          expiresAt: Date.now() + Number(tokenResponse.expires_in || 3600) * 1e3,
          tokenType: tokenResponse.token_type || "Bearer",
          profile: null
        };
        writeAuth(auth);
        clearOAuthState();
        const profile = await this.fetchProfile().catch(() => null);
        if (profile) {
          const nextAuth = { ...readAuth(), profile };
          writeAuth(nextAuth);
        }
        return { ok: true };
      } finally {
        url.searchParams.delete("code");
        url.searchParams.delete("state");
        url.searchParams.delete("error");
        window.history.replaceState({}, document.title, url.toString());
      }
    },
    async login() {
      if (!this.isConfigured()) {
        throw new Error("Add your Spotify client ID in config.js first.");
      }
      const codeVerifier = randomString(64);
      const codeChallenge = await buildCodeChallenge(codeVerifier);
      const state2 = randomString(24);
      localStorage.setItem(CODE_VERIFIER_KEY, codeVerifier);
      localStorage.setItem(STATE_KEY, state2);
      const authUrl = new URL("https://accounts.spotify.com/authorize");
      authUrl.search = new URLSearchParams({
        response_type: "code",
        client_id: config.spotify.clientId,
        scope: (config.spotify.scopes || []).join(" "),
        code_challenge_method: "S256",
        code_challenge: codeChallenge,
        redirect_uri: config.spotify.redirectUri,
        state: state2
      }).toString();
      window.location.assign(authUrl.toString());
    },
    logout() {
      writeAuth(null);
      clearOAuthState();
    },
    async refreshAccessToken() {
      const auth = readAuth();
      if (!auth?.refreshToken) {
        throw new Error("Spotify session expired. Sign in again.");
      }
      const tokenResponse = await fetchToken({
        client_id: config.spotify.clientId,
        grant_type: "refresh_token",
        refresh_token: auth.refreshToken
      });
      const nextAuth = {
        ...auth,
        accessToken: tokenResponse.access_token,
        refreshToken: tokenResponse.refresh_token || auth.refreshToken,
        scope: tokenResponse.scope || auth.scope,
        expiresAt: Date.now() + Number(tokenResponse.expires_in || 3600) * 1e3,
        tokenType: tokenResponse.token_type || auth.tokenType || "Bearer"
      };
      writeAuth(nextAuth);
      return nextAuth.accessToken;
    },
    async getAccessToken() {
      if (!this.isConfigured()) {
        throw new Error("Spotify is not configured.");
      }
      const auth = readAuth();
      if (!auth?.accessToken) {
        throw new Error("Sign in to Spotify first.");
      }
      if (auth.expiresAt <= Date.now() + 6e4) {
        return this.refreshAccessToken();
      }
      return auth.accessToken;
    },
    async fetchProfile() {
      const me = await spotifyApi("/v1/me");
      return {
        id: me.id,
        name: me.display_name || me.id,
        email: me.email || "",
        url: me.external_urls?.spotify || ""
      };
    },
    async getAuthState() {
      const auth = readAuth();
      const expired = Boolean(auth?.expiresAt && auth.expiresAt <= Date.now() + 6e4);
      if (auth?.accessToken && expired && auth?.refreshToken) {
        try {
          await this.refreshAccessToken();
        } catch {
          this.logout();
        }
      }
      const nextAuth = readAuth();
      return {
        configured: this.isConfigured(),
        authenticated: this.isAuthenticated(),
        expiresAt: nextAuth?.expiresAt || null,
        profile: nextAuth?.profile || null
      };
    },
    async searchCandidates(track) {
      const title = track.title || track.original || "";
      const artist = track.artist || track.artists?.[0] || "";
      const query = [title ? `track:${title}` : "", artist ? `artist:${artist}` : ""].filter(Boolean).join(" ");
      const payload = await spotifyApi(`/v1/search?${new URLSearchParams({
        q: query || [artist, title].filter(Boolean).join(" "),
        type: "track",
        limit: "12"
      }).toString()}`);
      return (payload.tracks?.items || []).map(normalizeTrack).filter(Boolean);
    },
    async fetchPlaylistTracks(input) {
      const playlistId = parsePlaylistId(input);
      if (!playlistId) {
        throw new Error("Enter a Spotify playlist URL, URI, or 22-character playlist ID.");
      }
      const extractTracks = (items, startIndex) => (items || []).map((item, index) => {
        if (!item?.track || item.track.type !== "track") return null;
        const normalized = normalizeTrack(item.track);
        if (!normalized) return null;
        return {
          ...normalized,
          original: `${normalized.artists.join(", ")} - ${normalized.title}`,
          artist: normalized.artists[0] || "",
          index: startIndex + index + 1
        };
      }).filter(Boolean);
      let firstPage;
      try {
        firstPage = await spotifyApi(`/v1/playlists/${playlistId}?${new URLSearchParams({
          market: "from_token",
          fields: "id,name,owner(display_name),external_urls(spotify),tracks(total,next,items(track(id,name,duration_ms,explicit,artists(name),album(name),external_urls(spotify),type)))"
        }).toString()}`);
      } catch (error) {
        if (/forbidden/i.test(String(error?.message || ""))) {
          throw new Error("Spotify blocked track reads for that playlist. Right now the app can reliably read Spotify playlists you own, collaborate on, or that Spotify still exposes through the playlist endpoint.");
        }
        throw error;
      }
      const tracks = extractTracks(firstPage.tracks?.items, 0);
      let nextUrl = firstPage.tracks?.next || null;
      while (nextUrl) {
        try {
          const page = await spotifyApi(nextUrl);
          const pageTracks = extractTracks(page.items, tracks.length);
          tracks.push(...pageTracks);
          nextUrl = page.next || null;
        } catch (error) {
          if (/forbidden/i.test(String(error?.message || ""))) {
            throw new Error(`Spotify loaded ${tracks.length} track${tracks.length === 1 ? "" : "s"} but blocked the remaining playlist pages. This is a Spotify API restriction, not a playlist-link parsing issue.`);
          }
          throw error;
        }
      }
      return {
        playlist: {
          id: firstPage.id,
          name: firstPage.name,
          owner: firstPage.owner?.display_name || "",
          url: firstPage.external_urls?.spotify || ""
        },
        tracks
      };
    },
    async createPlaylist() {
      throw new Error("Playlist writing is not wired yet in this UI build.");
    }
  };

  // adapters/youtube.js
  var AUTH_STORAGE_KEY2 = "songbridge.youtube.auth";
  var GOOGLE_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
  var gisPromise = null;
  var tokenClient = null;
  var pendingLogin = null;
  function isPlaceholder2(value) {
    return !value || /^YOUR_/.test(value);
  }
  function readAuth2() {
    try {
      return JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY2) || "null");
    } catch {
      return null;
    }
  }
  function writeAuth2(value) {
    if (!value) {
      localStorage.removeItem(AUTH_STORAGE_KEY2);
      return;
    }
    localStorage.setItem(AUTH_STORAGE_KEY2, JSON.stringify(value));
  }
  function parsePlaylistId2(input) {
    const raw = String(input || "").trim();
    if (!raw) return "";
    if (/^[A-Za-z0-9_-]{10,}$/.test(raw)) return raw;
    try {
      const url = new URL(raw);
      return url.searchParams.get("list") || "";
    } catch {
      return "";
    }
  }
  function parseDurationMs(value) {
    if (!value) return null;
    const match = value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
    if (!match) return null;
    const hours = Number(match[1] || 0);
    const minutes = Number(match[2] || 0);
    const seconds = Number(match[3] || 0);
    return (hours * 60 * 60 + minutes * 60 + seconds) * 1e3;
  }
  function dedupe(values) {
    return Array.from(new Set(values.filter(Boolean)));
  }
  function deriveArtists(title, channelTitle) {
    const candidates = [];
    const cleanChannel = String(channelTitle || "").replace(/\s+-\s+Topic$/i, "").trim();
    if (cleanChannel) candidates.push(cleanChannel);
    const titleMatch = String(title || "").match(/^(.+?)\s+-\s+(.+)$/);
    if (titleMatch) {
      candidates.unshift(titleMatch[1].trim());
    }
    return dedupe(candidates);
  }
  function normalizeVideo(video) {
    const snippet = video?.snippet || {};
    const title = snippet.title || "";
    const artists = deriveArtists(title, snippet.channelTitle);
    return {
      id: video.id,
      platform: "youtube",
      title,
      artists,
      album: snippet.channelTitle || "YouTube",
      durationMs: parseDurationMs(video.contentDetails?.duration),
      explicit: false,
      clean: false,
      url: `https://www.youtube.com/watch?v=${video.id}`,
      original: `${artists[0] || snippet.channelTitle || "YouTube"} - ${title}`,
      artist: artists[0] || snippet.channelTitle || "",
      index: null
    };
  }
  async function ensureGoogleIdentityLoaded() {
    if (window.google?.accounts?.oauth2) return window.google;
    if (!gisPromise) {
      gisPromise = new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[src="${GOOGLE_SCRIPT_SRC}"]`);
        if (existing) {
          existing.addEventListener("load", () => resolve(window.google), { once: true });
          existing.addEventListener("error", () => reject(new Error("Google Identity Services failed to load.")), { once: true });
          return;
        }
        const script = document.createElement("script");
        script.src = GOOGLE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.onload = () => resolve(window.google);
        script.onerror = () => reject(new Error("Google Identity Services failed to load."));
        document.head.appendChild(script);
      });
    }
    return gisPromise;
  }
  async function youtubeApi(path, params = {}, options = {}) {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== void 0 && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    });
    const headers = { ...options.headers || {} };
    if (options.auth !== false && youtubeAdapter.isAuthenticated()) {
      headers.Authorization = `Bearer ${await youtubeAdapter.getAccessToken()}`;
    } else if (youtubeAdapter.hasApiKey()) {
      url.searchParams.set("key", config.youtube.apiKey);
    } else if (options.auth !== false) {
      throw new Error("Sign in to YouTube or add an API key in config.js.");
    }
    const response = await fetch(url.toString(), {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : void 0
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error?.message || "YouTube API request failed.");
    }
    return payload;
  }
  async function hydrateVideos(videoIds) {
    if (!videoIds.length) return [];
    const payload = await youtubeApi("videos", {
      part: "snippet,contentDetails,status",
      id: videoIds.join(","),
      maxResults: videoIds.length
    }, { auth: youtubeAdapter.isAuthenticated() });
    return payload.items || [];
  }
  var youtubeAdapter = {
    name: "youtube",
    isConfigured() {
      return Boolean(config.youtube?.enabled && !isPlaceholder2(config.youtube.clientId));
    },
    enabled() {
      return this.isConfigured();
    },
    hasApiKey() {
      return Boolean(config.youtube?.enabled && !isPlaceholder2(config.youtube.apiKey));
    },
    isAuthenticated() {
      const auth = readAuth2();
      return Boolean(auth?.accessToken && auth?.expiresAt && auth.expiresAt > Date.now() + 3e4);
    },
    async ensureTokenClient() {
      if (!this.isConfigured()) {
        throw new Error("Add your Google OAuth client ID in config.js first.");
      }
      const google = await ensureGoogleIdentityLoaded();
      if (!tokenClient) {
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: config.youtube.clientId,
          scope: (config.youtube.scopes || []).join(" "),
          callback: (response) => {
            if (!pendingLogin) return;
            if (response?.error) {
              pendingLogin.reject(new Error(response.error_description || response.error || "YouTube login failed."));
              pendingLogin = null;
              return;
            }
            pendingLogin.resolve(response);
            pendingLogin = null;
          }
        });
      }
      return tokenClient;
    },
    async login() {
      const client = await this.ensureTokenClient();
      const existing = readAuth2();
      const prompt = existing?.accessToken ? "" : "consent";
      return new Promise((resolve, reject) => {
        pendingLogin = { resolve, reject };
        client.requestAccessToken({ prompt });
      }).then(async (response) => {
        const auth = {
          accessToken: response.access_token,
          scope: response.scope || (config.youtube.scopes || []).join(" "),
          expiresAt: Date.now() + Number(response.expires_in || 3600) * 1e3,
          tokenType: response.token_type || "Bearer",
          profile: null
        };
        writeAuth2(auth);
        const profile = await this.fetchProfile().catch(() => null);
        if (profile) {
          writeAuth2({ ...readAuth2(), profile });
        }
        return { ok: true };
      });
    },
    async logout() {
      const auth = readAuth2();
      if (auth?.accessToken) {
        const google = await ensureGoogleIdentityLoaded().catch(() => null);
        if (google?.accounts?.oauth2?.revoke) {
          await new Promise((resolve) => {
            google.accounts.oauth2.revoke(auth.accessToken, () => resolve());
          });
        }
      }
      writeAuth2(null);
    },
    async getAccessToken() {
      const auth = readAuth2();
      if (!auth?.accessToken) {
        throw new Error("Sign in to YouTube first.");
      }
      if (auth.expiresAt <= Date.now() + 3e4) {
        writeAuth2(null);
        throw new Error("YouTube session expired. Click Connect again.");
      }
      return auth.accessToken;
    },
    async fetchProfile() {
      const payload = await youtubeApi("channels", {
        part: "snippet",
        mine: true,
        maxResults: 1
      });
      const channel = payload.items?.[0];
      if (!channel) return null;
      return {
        id: channel.id,
        name: channel.snippet?.title || "YouTube account",
        email: "",
        url: `https://www.youtube.com/channel/${channel.id}`
      };
    },
    async getAuthState() {
      const auth = readAuth2();
      if (auth?.expiresAt && auth.expiresAt <= Date.now() + 3e4) {
        writeAuth2(null);
      }
      const nextAuth = readAuth2();
      return {
        configured: this.isConfigured(),
        authenticated: this.isAuthenticated(),
        expiresAt: nextAuth?.expiresAt || null,
        profile: nextAuth?.profile || null,
        apiKeyReady: this.hasApiKey()
      };
    },
    async searchCandidates(track) {
      const query = [track.artist || track.artists?.[0] || "", track.title || track.original || ""].filter(Boolean).join(" ");
      const search = await youtubeApi("search", {
        part: "snippet",
        q: query,
        type: "video",
        videoCategoryId: "10",
        maxResults: 10
      }, { auth: this.isAuthenticated() || !this.hasApiKey() });
      const videoIds = (search.items || []).map((item) => item.id?.videoId).filter(Boolean);
      const videos = await hydrateVideos(videoIds);
      return videos.map(normalizeVideo).filter(Boolean);
    },
    async fetchPlaylistTracks(input) {
      const playlistId = parsePlaylistId2(input);
      if (!playlistId) {
        throw new Error("Enter a YouTube playlist URL or playlist ID.");
      }
      const tracks = [];
      let pageToken = "";
      let playlistTitle = "";
      while (true) {
        const payload = await youtubeApi("playlistItems", {
          part: "snippet,contentDetails",
          playlistId,
          maxResults: 50,
          pageToken
        }, { auth: this.isAuthenticated() || !this.hasApiKey() });
        const items = payload.items || [];
        if (!playlistTitle && items[0]?.snippet?.playlistId) {
          playlistTitle = items[0]?.snippet?.title || "";
        }
        const videoIds = items.map((item) => item.contentDetails?.videoId).filter(Boolean);
        const videos = await hydrateVideos(videoIds);
        const byId = new Map(videos.map((video) => [video.id, video]));
        const startIndex = tracks.length;
        items.forEach((item, index) => {
          const video = byId.get(item.contentDetails?.videoId);
          if (!video) return;
          const normalized = normalizeVideo(video);
          tracks.push({
            ...normalized,
            index: startIndex + index + 1
          });
        });
        if (!payload.nextPageToken) break;
        pageToken = payload.nextPageToken;
      }
      const playlistMeta = await youtubeApi("playlists", {
        part: "snippet",
        id: playlistId,
        maxResults: 1
      }, { auth: this.isAuthenticated() || !this.hasApiKey() }).catch(() => ({ items: [] }));
      return {
        playlist: {
          id: playlistId,
          name: playlistMeta.items?.[0]?.snippet?.title || playlistTitle || "YouTube playlist",
          owner: playlistMeta.items?.[0]?.snippet?.channelTitle || "",
          url: `https://www.youtube.com/playlist?list=${playlistId}`
        },
        tracks
      };
    },
    async createPlaylist() {
      throw new Error("Playlist writing is not wired yet in this UI build.");
    }
  };

  // app.js
  var adapters = {
    spotify: spotifyAdapter,
    youtube: youtubeAdapter
  };
  var els = {
    sourcePlatform: document.getElementById("sourcePlatform"),
    destinationPlatform: document.getElementById("destinationPlatform"),
    sourceInput: document.getElementById("sourceInput"),
    sourceInputWrap: document.getElementById("sourceInputWrap"),
    loadSampleBtn: document.getElementById("loadSampleBtn"),
    parseSourceBtn: document.getElementById("parseSourceBtn"),
    runMatchBtn: document.getElementById("runMatchBtn"),
    exportPlanBtn: document.getElementById("exportPlanBtn"),
    sourceStatus: document.getElementById("sourceStatus"),
    minConfidence: document.getElementById("minConfidence"),
    minConfidenceValue: document.getElementById("minConfidenceValue"),
    minMargin: document.getElementById("minMargin"),
    minMarginValue: document.getElementById("minMarginValue"),
    strictEditions: document.getElementById("strictEditions"),
    rejectUnofficial: document.getElementById("rejectUnofficial"),
    preferExplicit: document.getElementById("preferExplicit"),
    useDuration: document.getElementById("useDuration"),
    sourceTableBody: document.getElementById("sourceTableBody"),
    resultsTableBody: document.getElementById("resultsTableBody"),
    trackCount: document.getElementById("trackCount"),
    readyCount: document.getElementById("readyCount"),
    reviewCount: document.getElementById("reviewCount"),
    resultsMeta: document.getElementById("resultsMeta"),
    spotifyConfigBadge: document.getElementById("spotifyConfigBadge"),
    spotifyAuthSummary: document.getElementById("spotifyAuthSummary"),
    spotifyLoginBtn: document.getElementById("spotifyLoginBtn"),
    spotifyLogoutBtn: document.getElementById("spotifyLogoutBtn"),
    youtubeConfigBadge: document.getElementById("youtubeConfigBadge"),
    youtubeAuthSummary: document.getElementById("youtubeAuthSummary"),
    youtubeLoginBtn: document.getElementById("youtubeLoginBtn"),
    youtubeLogoutBtn: document.getElementById("youtubeLogoutBtn"),
    authGlobalStatus: document.getElementById("authGlobalStatus")
  };
  var state = {
    parsedTracks: [],
    matchResults: [],
    sourceMeta: null
  };
  var SAMPLE_TEXT = [
    "Daft Punk - One More Time",
    "Taylor Swift - Style",
    "Fred again.. - Delilah (pull me out of this)",
    "Miley Cyrus - Flowers"
  ].join("\n");
  function getOptions() {
    return {
      strictEditions: els.strictEditions.checked,
      rejectUnofficial: els.rejectUnofficial.checked,
      preferExplicit: els.preferExplicit.checked,
      useDuration: els.useDuration.checked,
      minConfidence: Number(els.minConfidence.value),
      minMargin: Number(els.minMargin.value)
    };
  }
  function setStatus(message) {
    els.sourceStatus.textContent = message;
  }
  function syncRangeLabels() {
    els.minConfidenceValue.textContent = `${els.minConfidence.value}%`;
    els.minMarginValue.textContent = `${els.minMargin.value} pts`;
  }
  function escapeHtml(value) {
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#039;");
  }
  function setButtonBusy(button, busy, label) {
    if (!button) return;
    if (!button.dataset.originalLabel) {
      button.dataset.originalLabel = button.textContent;
    }
    button.disabled = busy;
    button.textContent = busy ? label : button.dataset.originalLabel;
  }
  function getAdapter(platform) {
    return adapters[platform] || null;
  }
  function renderParsedTracks() {
    const tracks = state.parsedTracks;
    els.trackCount.textContent = String(tracks.length);
    if (!tracks.length) {
      els.sourceTableBody.innerHTML = '<tr><td colspan="5" class="empty-cell">Nothing parsed yet.</td></tr>';
      return;
    }
    els.sourceTableBody.innerHTML = tracks.map((track) => `
        <tr>
          <td>${track.index}</td>
          <td>${escapeHtml(track.original)}</td>
          <td>${escapeHtml(track.artist || "-")}</td>
          <td>${escapeHtml(track.title || "-")}</td>
          <td><span class="status-badge review">Parsed</span></td>
        </tr>
      `).join("");
  }
  function renderResults() {
    const rows = state.matchResults;
    const ready = rows.filter((row) => row.status === "ready").length;
    const review = rows.filter((row) => row.status !== "ready").length;
    els.readyCount.textContent = String(ready);
    els.reviewCount.textContent = String(review);
    if (!rows.length) {
      els.resultsTableBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No matches yet.</td></tr>';
      return;
    }
    els.resultsTableBody.innerHTML = rows.map((row) => {
      const candidateLabel = row.bestCandidate ? `${escapeHtml(row.bestCandidate.title)}<br /><span class="helper">${escapeHtml((row.bestCandidate.artists || []).join(", ") || "unknown artist")}</span>` : '<span class="helper">No accepted candidate</span>';
      const confidence = row.bestCandidate ? `${row.confidence}%` : "-";
      const lead = row.bestCandidate ? `${row.marginPoints} pts` : "-";
      const statusClass = row.status === "ready" ? "ready" : row.status === "rejected" ? "rejected" : "review";
      const reasonsMarkup = row.reasons.length ? `<ul class="reason-list">${row.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>` : '<span class="helper">No evidence logged.</span>';
      return `
        <tr>
          <td>${row.source.index}</td>
          <td>${escapeHtml(row.source.original)}</td>
          <td>${candidateLabel}</td>
          <td><span class="status-badge ${statusClass}">${confidence}</span></td>
          <td>${lead}</td>
          <td>${reasonsMarkup}</td>
        </tr>
      `;
    }).join("");
  }
  function updateSourcePlaceholder() {
    const source = els.sourcePlatform.value;
    if (source === "text") {
      els.sourceInputWrap.querySelector("span").textContent = "Paste one track per line";
      els.sourceInput.placeholder = SAMPLE_TEXT;
    } else {
      els.sourceInputWrap.querySelector("span").textContent = "Playlist URL or playlist ID";
      els.sourceInput.placeholder = source === "spotify" ? "https://open.spotify.com/playlist/... or spotify playlist id" : "https://www.youtube.com/playlist?list=... or YouTube playlist id";
    }
  }
  function parseTextSource() {
    const lines = els.sourceInput.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    state.parsedTracks = lines.map((line, index) => parseTrackLine(line, index + 1)).filter(Boolean);
    state.sourceMeta = { platform: "text", name: "Pasted text" };
    state.matchResults = [];
    renderParsedTracks();
    renderResults();
    setStatus(state.parsedTracks.length ? `Parsed ${state.parsedTracks.length} tracks from text.` : "No track lines found.");
  }
  async function parsePlatformSource() {
    const source = els.sourcePlatform.value;
    const raw = els.sourceInput.value.trim();
    const adapter = getAdapter(source);
    if (!raw) {
      state.parsedTracks = [];
      state.sourceMeta = null;
      renderParsedTracks();
      setStatus("Paste a playlist URL or ID first.");
      return;
    }
    if (!adapter) {
      throw new Error(`No adapter available for ${source}.`);
    }
    if (!adapter.isConfigured()) {
      throw new Error(`Add ${source} credentials in config.js first.`);
    }
    if (!adapter.isAuthenticated() && source === "spotify") {
      throw new Error("Sign in to Spotify first so the app can read that playlist.");
    }
    setStatus(`Loading ${source} playlist...`);
    const result = await adapter.fetchPlaylistTracks(raw);
    state.parsedTracks = (result.tracks || []).map((track, index) => ({ ...track, index: index + 1 }));
    state.sourceMeta = {
      platform: source,
      playlist: result.playlist || null
    };
    state.matchResults = [];
    renderParsedTracks();
    renderResults();
    const playlistName = result.playlist?.name ? `\u201C${result.playlist.name}\u201D` : "playlist";
    setStatus(`Loaded ${state.parsedTracks.length} tracks from ${source} ${playlistName}.`);
  }
  async function parseSource() {
    if (els.sourcePlatform.value === els.destinationPlatform.value && els.sourcePlatform.value === "text") {
      setStatus("Text to text is intentionally disabled. Pick a different destination.");
      return;
    }
    setButtonBusy(els.parseSourceBtn, true, "Analyzing...");
    try {
      if (els.sourcePlatform.value === "text") {
        parseTextSource();
      } else {
        await parsePlatformSource();
      }
    } catch (error) {
      setStatus(error.message || "Source parsing failed.");
    } finally {
      setButtonBusy(els.parseSourceBtn, false);
    }
  }
  async function describeEngineSource() {
    const destination = els.destinationPlatform.value;
    if (destination === "text") {
      return "Destination is text, so the export will just mirror the parsed source tracks.";
    }
    const adapter = getAdapter(destination);
    if (!adapter) {
      return "No live adapter found, so the included demo catalog is being used.";
    }
    if (adapter.isConfigured() && adapter.isAuthenticated()) {
      return `${destination} is connected, so matching will query the live ${destination} catalog for each track.`;
    }
    if (adapter.isConfigured()) {
      return `${destination} is configured but not connected, so the included demo catalog is being used until you sign in.`;
    }
    return `${destination} credentials are not configured yet, so the included demo catalog is being used.`;
  }
  function buildTextExportResult(track) {
    return {
      source: track,
      bestCandidate: {
        title: track.title,
        artists: track.artists.length ? track.artists : track.artist ? [track.artist] : []
      },
      confidence: 100,
      marginPoints: 100,
      reasons: ["text export preserves the parsed source"],
      status: "ready"
    };
  }
  function evaluateTrack(track, candidates, options) {
    const decision = chooseBestCandidate(track, candidates, options);
    if (!decision.best || !decision.best.candidate || decision.best.score <= 0) {
      return {
        source: track,
        bestCandidate: null,
        confidence: 0,
        marginPoints: 0,
        reasons: ["no candidate cleared basic scoring"],
        status: "rejected"
      };
    }
    const ready = decision.confidence >= options.minConfidence && decision.marginPoints >= options.minMargin;
    const reasons = [...decision.best.reasons];
    if (decision.marginPoints < options.minMargin) reasons.push("runner-up is too close");
    if (decision.confidence < options.minConfidence) reasons.push("confidence below threshold");
    return {
      source: track,
      bestCandidate: decision.best.candidate,
      confidence: decision.confidence,
      marginPoints: decision.marginPoints,
      reasons,
      status: ready ? "ready" : "review"
    };
  }
  async function getCandidatesForTrack(track) {
    const destination = els.destinationPlatform.value;
    if (destination === "text") return [];
    const adapter = getAdapter(destination);
    if (adapter?.isConfigured() && adapter.isAuthenticated()) {
      return adapter.searchCandidates(track);
    }
    return demoCatalog[destination] || [];
  }
  async function runMatching() {
    if (!state.parsedTracks.length) {
      setStatus("Parse or paste source tracks first.");
      return;
    }
    const destination = els.destinationPlatform.value;
    const options = getOptions();
    els.resultsMeta.textContent = await describeEngineSource();
    if (destination === "text") {
      state.matchResults = state.parsedTracks.map(buildTextExportResult);
      renderResults();
      return;
    }
    setButtonBusy(els.runMatchBtn, true, "Matching...");
    try {
      const rows = [];
      for (const track of state.parsedTracks) {
        const candidates = await getCandidatesForTrack(track);
        rows.push(evaluateTrack(track, candidates, options));
      }
      state.matchResults = rows;
      renderResults();
      setStatus(`Matched ${state.matchResults.length} tracks against ${destination}.`);
    } catch (error) {
      setStatus(error.message || "Matching failed.");
    } finally {
      setButtonBusy(els.runMatchBtn, false);
    }
  }
  function exportPlan() {
    const payload = {
      sourcePlatform: els.sourcePlatform.value,
      destinationPlatform: els.destinationPlatform.value,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      sourceMeta: state.sourceMeta,
      options: getOptions(),
      results: state.matchResults.map((row) => ({
        source: row.source.original,
        status: row.status,
        confidence: row.confidence,
        lead: row.marginPoints,
        match: row.bestCandidate ? {
          title: row.bestCandidate.title,
          artists: row.bestCandidate.artists,
          durationMs: row.bestCandidate.durationMs,
          url: row.bestCandidate.url || null
        } : null,
        reasons: row.reasons
      }))
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `songbridge-plan-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  function renderProviderState(provider, authState) {
    const badge = els[`${provider}ConfigBadge`];
    const summary = els[`${provider}AuthSummary`];
    const loginBtn = els[`${provider}LoginBtn`];
    const logoutBtn = els[`${provider}LogoutBtn`];
    if (!authState.configured) {
      badge.className = "status-badge review";
      badge.textContent = "Needs config";
      summary.innerHTML = provider === "spotify" ? 'Add your Spotify client ID in <span class="code">config.js</span>.' : 'Add your Google OAuth client ID in <span class="code">config.js</span>.';
      loginBtn.disabled = true;
      logoutBtn.disabled = true;
      return;
    }
    if (authState.authenticated) {
      badge.className = "status-badge ready";
      badge.textContent = "Connected";
      const profile = authState.profile;
      const expiry = authState.expiresAt ? new Date(authState.expiresAt).toLocaleTimeString() : "unknown";
      summary.innerHTML = profile?.url ? `Signed in as <a href="${profile.url}" target="_blank" rel="noreferrer">${escapeHtml(profile.name || profile.id || provider)}</a>. Session valid until about ${escapeHtml(expiry)}.` : `Signed in as ${escapeHtml(profile?.name || provider)}. Session valid until about ${escapeHtml(expiry)}.`;
      loginBtn.disabled = false;
      loginBtn.textContent = provider === "spotify" ? "Reconnect Spotify" : "Reconnect YouTube";
      logoutBtn.disabled = false;
      return;
    }
    badge.className = "status-badge review";
    badge.textContent = "Configured";
    if (provider === "youtube" && authState.apiKeyReady) {
      summary.innerHTML = "Configured for OAuth and API key use. Click Connect to read private playlists and use authorized YouTube features.";
    } else {
      summary.innerHTML = "Configured but not connected yet. Click Connect to start the login flow.";
    }
    loginBtn.disabled = false;
    loginBtn.textContent = provider === "spotify" ? "Connect Spotify" : "Connect YouTube";
    logoutBtn.disabled = true;
  }
  async function refreshAuthUi() {
    const spotifyState = await spotifyAdapter.getAuthState();
    const youtubeState = await youtubeAdapter.getAuthState();
    renderProviderState("spotify", spotifyState);
    renderProviderState("youtube", youtubeState);
    const connected = [spotifyState.authenticated, youtubeState.authenticated].filter(Boolean).length;
    if (!spotifyState.configured && !youtubeState.configured) {
      els.authGlobalStatus.innerHTML = 'Edit <span class="code">config.js</span> with your client IDs first, then connect your accounts.';
      return;
    }
    els.authGlobalStatus.textContent = connected ? `${connected} provider connection${connected === 1 ? "" : "s"} active. Live playlist reads and live candidate search are now available for those providers.` : "Providers are configured but not connected yet. Until you sign in, matching falls back to the included demo catalog.";
  }
  async function handleProviderLogin(provider) {
    const adapter = getAdapter(provider);
    const button = els[`${provider}LoginBtn`];
    setButtonBusy(button, true, provider === "spotify" ? "Redirecting..." : "Connecting...");
    try {
      await adapter.login();
      await refreshAuthUi();
      setStatus(`${provider} account connected.`);
    } catch (error) {
      setStatus(error.message || `${provider} login failed.`);
      setButtonBusy(button, false);
    }
  }
  async function handleProviderLogout(provider) {
    const adapter = getAdapter(provider);
    const button = els[`${provider}LogoutBtn`];
    setButtonBusy(button, true, "Disconnecting...");
    try {
      await adapter.logout();
      await refreshAuthUi();
      setStatus(`${provider} session cleared.`);
    } catch (error) {
      setStatus(error.message || `${provider} logout failed.`);
    } finally {
      setButtonBusy(button, false);
    }
  }
  async function boot() {
    updateSourcePlaceholder();
    syncRangeLabels();
    renderParsedTracks();
    renderResults();
    els.resultsMeta.textContent = await describeEngineSource();
    try {
      await spotifyAdapter.handleRedirect();
    } catch (error) {
      setStatus(error.message || "Spotify login failed.");
    }
    await refreshAuthUi();
    els.minConfidence.addEventListener("input", syncRangeLabels);
    els.minMargin.addEventListener("input", syncRangeLabels);
    els.sourcePlatform.addEventListener("change", async () => {
      updateSourcePlaceholder();
      els.resultsMeta.textContent = await describeEngineSource();
    });
    els.destinationPlatform.addEventListener("change", async () => {
      if (els.sourcePlatform.value === "text" && els.destinationPlatform.value === "text") {
        els.destinationPlatform.value = "spotify";
      }
      els.resultsMeta.textContent = await describeEngineSource();
    });
    els.loadSampleBtn.addEventListener("click", () => {
      els.sourcePlatform.value = "text";
      updateSourcePlaceholder();
      els.sourceInput.value = SAMPLE_TEXT;
      setStatus("Loaded sample tracks.");
    });
    els.parseSourceBtn.addEventListener("click", () => {
      parseSource();
    });
    els.runMatchBtn.addEventListener("click", () => {
      runMatching();
    });
    els.exportPlanBtn.addEventListener("click", exportPlan);
    els.spotifyLoginBtn.addEventListener("click", () => handleProviderLogin("spotify"));
    els.spotifyLogoutBtn.addEventListener("click", () => handleProviderLogout("spotify"));
    els.youtubeLoginBtn.addEventListener("click", () => handleProviderLogin("youtube"));
    els.youtubeLogoutBtn.addEventListener("click", () => handleProviderLogout("youtube"));
  }
  boot().catch((error) => {
    setStatus(error.message || "SongBridge failed to boot.");
  });
})();
