// Stable device/user identifiers.
import { STORAGE_DEVICE_ID } from "../config.js";
import { state } from "../state.js";
import { safeStorage } from "./storage.js";


  const SHORT_ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

  function cryptoProvider() {
    try {
      if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
        return crypto;
      }
    } catch (error) {
    }
    return null;
  }

  function generateUuidV4() {
    try {
      if (typeof crypto !== "undefined" && crypto && typeof crypto.randomUUID === "function") {
        const direct = crypto.randomUUID();
        if (typeof direct === "string" && direct.length >= 32) {
          return direct.toLowerCase();
        }
      }
    } catch (error) {
    }

    const provider = cryptoProvider();
    let bytes = null;
    if (provider) {
      try {
        bytes = new Uint8Array(16);
        provider.getRandomValues(bytes);
      } catch (error) {
        bytes = null;
      }
    }
    if (!bytes) {
      bytes = new Uint8Array(16);
      for (let i = 0; i < 16; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }

    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    let hex = "";
    for (let i = 0; i < 16; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function getDeviceId() {
    if (state.authSession && state.authSession.user_id) {
      return state.authSession.user_id;
    }
    const stored = safeStorage.get(STORAGE_DEVICE_ID);
    const normalized = String(stored == null ? "" : stored).trim().toLowerCase();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)) {
      if (normalized !== stored) {
        safeStorage.set(STORAGE_DEVICE_ID, normalized);
      }
      return normalized;
    }
    const value = generateUuidV4();
    safeStorage.set(STORAGE_DEVICE_ID, value);
    return value;
  }

  function normalizeUid(value) {
    return String(value == null ? "" : value).trim().toLowerCase();
  }

  const SAFE_UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  function isSafeUid(value) {
    return SAFE_UID_RE.test(normalizeUid(value));
  }

  function uidValidationMessage(value) {
    const uid = normalizeUid(value);
    if (!uid) {
      return "Укажите UID получателя";
    }
    if (uid.indexOf("http://") !== -1 ||
      uid.indexOf("https://") !== -1 ||
      uid.indexOf("localhost") !== -1 ||
      uid.indexOf("#m=") !== -1 ||
      uid.indexOf("=") !== -1 ||
      uid.indexOf("/") !== -1 ||
      /\s/.test(uid)) {
      return "Вставьте UID друга (например f5450b58-...), а не ссылку на мем";
    }
    if (!SAFE_UID_RE.test(uid)) {
      return "Неверный формат UID";
    }
    return "";
  }

  function makeShortId() {
    const provider = cryptoProvider();
    let bytes = null;
    if (provider) {
      try {
        bytes = new Uint8Array(6);
        provider.getRandomValues(bytes);
      } catch (error) {
        bytes = null;
      }
    }

    let id = "";
    for (let i = 0; i < 6; i += 1) {
      const index = bytes
        ? bytes[i] % SHORT_ID_ALPHABET.length
        : Math.floor(Math.random() * SHORT_ID_ALPHABET.length);
      id += SHORT_ID_ALPHABET[index];
    }
    return id;
  }

export {
  cryptoProvider,
  generateUuidV4,
  getDeviceId,
  normalizeUid,
  isSafeUid,
  uidValidationMessage,
  makeShortId
};
