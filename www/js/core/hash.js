// URL hash parsing and writing for seeds and shared memes.
import { BG_MODES, LEGACY_BG_MODES, TEXT_MODES } from "../config.js";
import { state } from "../state.js";
import { canonicalSeed } from "../engine/prng.js";

function hashQuery() {
  const params = new URLSearchParams();
  params.set("seed", state.currentSeed);
  params.set("bg", state.backgroundMode);
  params.set("text", state.mode);
  return "#" + params.toString();
}

function shareUrl() {
  return location.href.split("#")[0] + hashQuery();
}

function updateHash() {
  if (!state.currentSeed || state.activeTab !== "generator") {
    return;
  }
  const next = hashQuery();
  if (location.hash === next) {
    return;
  }
  try {
    history.replaceState(null, "", next);
  } catch (error) {
  }
}

function readHash() {
  const raw = location.hash.replace(/^#/, "");
  const result = {};
  if (!raw) {
    return result;
  }
  if (!raw.includes("=") && /^\d+$/.test(raw)) {
    const seed = canonicalSeed(raw);
    if (seed !== null) {
      result.seed = seed;
    }
    return result;
  }
  const params = new URLSearchParams(raw);
  const seed = canonicalSeed(params.get("seed"));
  if (seed !== null) {
    result.seed = seed;
  }
  const bg = params.get("bg");
  if (BG_MODES.has(bg)) {
    result.bg = bg;
  } else if (LEGACY_BG_MODES.has(bg)) {
    result.bg = "standard";
  }
  const text = params.get("text");
  if (TEXT_MODES.has(text)) {
    result.text = text;
  }
  return result;
}

function readMemeHash() {
  const match = /^#m=([A-Za-z0-9]{1,16})$/.exec(location.hash || "");
  return match ? match[1] : null;
}

export {
  hashQuery,
  shareUrl,
  updateHash,
  readHash,
  readMemeHash
};
