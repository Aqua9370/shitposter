// Supabase anonymous auth session handling.
import { SUPABASE_URL, SUPABASE_ANON_KEY, STORAGE_SUPA_SESSION, AUTH_EXPIRY_MARGIN_SEC } from "../config.js";
import { state } from "../state.js";
import { safeStorage } from "./storage.js";
import { getDeviceId } from "./identity.js";
import { dom } from "../dom.js";


  function loadAuthSession() {
    const raw = safeStorage.get(STORAGE_SUPA_SESSION);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        return null;
      }
      const accessToken = String(parsed.access_token == null ? "" : parsed.access_token);
      const refreshToken = String(parsed.refresh_token == null ? "" : parsed.refresh_token);
      const userId = String(parsed.user_id == null ? "" : parsed.user_id).trim().toLowerCase();
      const expiresAt = Number(parsed.expires_at) || 0;
      if (!accessToken || !userId) {
        return null;
      }
      return {
        access_token: accessToken,
        refresh_token: refreshToken,
        user_id: userId,
        expires_at: expiresAt
      };
    } catch (error) {
      return null;
    }
  }

  function authSessionValid(session) {
    if (!session || !session.access_token || !session.expires_at) {
      return false;
    }
    return session.expires_at - AUTH_EXPIRY_MARGIN_SEC > (Date.now() / 1000);
  }

  function authPayloadToSession(payload, fallbackRefreshToken) {
    const source = payload && typeof payload === "object" ? payload : {};
    const accessToken = String(source.access_token == null ? "" : source.access_token);
    const refreshToken = String(source.refresh_token == null ? "" : source.refresh_token) ||
      String(fallbackRefreshToken == null ? "" : fallbackRefreshToken);
    const userId = source.user && source.user.id ? String(source.user.id) : "";
    const expiresAt = Number(source.expires_at) ||
      (Math.floor(Date.now() / 1000) + (Number(source.expires_in) || 3600));
    if (!accessToken || !userId) {
      return null;
    }
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      user_id: userId.trim().toLowerCase(),
      expires_at: expiresAt
    };
  }

  function syncMyUidDisplay() {
    if (!dom.messagesMyUid) {
      return;
    }
    const uid = getDeviceId();
    if (uid && dom.messagesMyUid.value !== uid && dom.messagesPage && !dom.messagesPage.hidden) {
      dom.messagesMyUid.value = uid;
    }
  }

  function applyAuthSession(session) {
    state.authSession = session || null;
    if (state.authSession) {
      safeStorage.set(STORAGE_SUPA_SESSION, JSON.stringify(state.authSession));
    } else {
      safeStorage.remove(STORAGE_SUPA_SESSION);
    }
    syncMyUidDisplay();
  }

  async function authRequest(path, body) {
    const root = String(SUPABASE_URL).trim().replace(/\/+$/, "");
    const response = await fetch(root + path, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_ANON_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body && typeof body === "object" ? body : {})
    });
    if (!response) {
      return { ok: false, status: 0, payload: null };
    }
    if (!response.ok) {
      return { ok: false, status: Number(response.status) || 0, payload: null };
    }
    const payload = await response.json().catch(() => null);
    return { ok: true, status: Number(response.status) || 200, payload };
  }

  async function requestAuthSession(force) {
    const stored = loadAuthSession();
    const current = state.authSession || stored;
    if (current && !force && authSessionValid(current)) {
      state.authSession = current;
      return current;
    }

    const hasSession = Boolean(current);
    const refreshToken = current && current.refresh_token ? current.refresh_token : "";
    let allowSignup = !hasSession;
    if (refreshToken) {
      let refreshStatus = 0;
      let refreshedPayload = null;
      let refreshNetworkError = false;
      try {
        const result = await authRequest(
          "/auth/v1/token?grant_type=refresh_token",
          { refresh_token: refreshToken }
        );
        refreshStatus = result.status;
        refreshedPayload = result.payload;
      } catch (error) {
        refreshNetworkError = true;
      }
      if (!refreshNetworkError) {
        const refreshed = authPayloadToSession(refreshedPayload, refreshToken);
        if (refreshed) {
          applyAuthSession(refreshed);
          return refreshed;
        }
      }
      if (hasSession) {
        if (refreshNetworkError || refreshStatus === 0 || refreshStatus === 429 || refreshStatus >= 500) {
          throw new Error("auth refresh temporarily unavailable");
        }
        if (refreshStatus !== 400 && refreshStatus !== 401 && refreshStatus !== 403) {
          throw new Error("auth refresh failed");
        }
        applyAuthSession(null);
        allowSignup = true;
      }
    } else if (hasSession) {
      throw new Error("auth session cannot be refreshed");
    }

    if (!allowSignup) {
      throw new Error("auth session unavailable");
    }

    const createdResult = await authRequest("/auth/v1/signup", {});
    if (!createdResult.ok) {
      throw new Error("auth signup failed");
    }
    const created = authPayloadToSession(createdResult.payload, "");
    if (!created) {
      throw new Error("auth signup failed");
    }
    applyAuthSession(created);
    return created;
  }

  function ensureAuthSession(force) {
    if (!force && authSessionValid(state.authSession)) {
      return Promise.resolve(state.authSession);
    }
    if (state.authInFlight) {
      return state.authInFlight;
    }
    state.authInFlight = requestAuthSession(Boolean(force)).finally(() => {
      state.authInFlight = null;
    });
    return state.authInFlight;
  }

export {
  loadAuthSession,
  authSessionValid,
  authPayloadToSession,
  syncMyUidDisplay,
  applyAuthSession,
  authRequest,
  requestAuthSession,
  ensureAuthSession
};
