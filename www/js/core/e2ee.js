// End-to-end encryption for direct text messages (ECDH P-256 + AES-GCM-256).
import {
  DIRECT_TEXT_MAX_CHARS,
  DIRECT_E2EE_VERSION,
  DIRECT_E2EE_DB_NAME,
  DIRECT_E2EE_STORE
} from "../config.js";

const PEER_KEY_TTL_MS = 3 * 60 * 1000;
const KEY_FP_RE = /^[0-9a-f]{16}$/;
const IDENTITY_ALGO = "ECDH-P256";
const PEER_KEY_MAX_ENCODED_LEN = 512;
const CIPHERTEXT_MAX_ENCODED_LEN = 6000;
const IV_MAX_ENCODED_LEN = 64;
const AES_GCM_IV_BYTES = 12;
const DECRYPTED_CACHE_LIMIT = 500;
const PEER_KEY_CACHE_LIMIT = 200;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const identityPromises = new Map();
const publishedIdentities = new Set();
const publishPromises = new Map();
const peerKeyCache = new Map();
const derivedKeyCache = new Map();
const decryptedCache = new Map();

let dbPromise = null;

function isE2eeSupported() {
  return Boolean(globalThis.crypto && globalThis.crypto.subtle && globalThis.indexedDB);
}

function isValidHexFp(value) {
  return typeof value === "string" && KEY_FP_RE.test(value);
}

function normalizeUid(value) {
  return String(value == null ? "" : value).trim().toLowerCase();
}

function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < view.length; offset += chunkSize) {
    const slice = view.subarray(offset, Math.min(offset + chunkSize, view.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function base64ToBytes(value, maxEncodedLength) {
  const text = String(value == null ? "" : value);
  if (maxEncodedLength && text.length > maxEncodedLength) {
    throw new Error("encoded value too long");
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function computeKeyFp(spkiBytes) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", spkiBytes));
  let hex = "";
  for (let index = 0; index < 8; index += 1) {
    hex += digest[index].toString(16).padStart(2, "0");
  }
  return hex;
}

function openE2eeDb() {
  if (!isE2eeSupported()) {
    return Promise.reject(new Error("e2ee unsupported"));
  }
  if (dbPromise) {
    return dbPromise;
  }
  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = globalThis.indexedDB.open(DIRECT_E2EE_DB_NAME, 1);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db && !db.objectStoreNames.contains(DIRECT_E2EE_STORE)) {
        db.createObjectStore(DIRECT_E2EE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("e2ee db open failed"));
    request.onblocked = () => reject(new Error("e2ee db blocked"));
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openE2eeDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DIRECT_E2EE_STORE, "readonly");
    const store = tx.objectStore(DIRECT_E2EE_STORE);
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error("e2ee db read failed"));
  });
}

async function idbPut(key, value) {
  const db = await openE2eeDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DIRECT_E2EE_STORE, "readwrite");
    const store = tx.objectStore(DIRECT_E2EE_STORE);
    store.put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error("e2ee db write failed"));
    tx.onabort = () => reject(tx.error || new Error("e2ee db write aborted"));
  });
}

async function generateIdentityRecord() {
  const subtle = globalThis.crypto.subtle;
  const pair = await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveKey"]
  );
  const spkiBuffer = await subtle.exportKey("spki", pair.publicKey);
  const spkiBytes = new Uint8Array(spkiBuffer);
  const publicKeySpki = bytesToBase64(spkiBytes);
  const keyFp = await computeKeyFp(spkiBytes);
  return {
    privateKey: pair.privateKey,
    publicKeySpki,
    keyFp,
    algo: IDENTITY_ALGO
  };
}

async function isValidIdentityRecord(record) {
  if (!record || typeof record !== "object") {
    return false;
  }
  if (!record.privateKey) {
    return false;
  }
  if (typeof record.publicKeySpki !== "string" || record.publicKeySpki.length === 0 ||
    record.publicKeySpki.length > PEER_KEY_MAX_ENCODED_LEN) {
    return false;
  }
  if (!isValidHexFp(record.keyFp)) {
    return false;
  }
  try {
    const spkiBytes = base64ToBytes(record.publicKeySpki, PEER_KEY_MAX_ENCODED_LEN);
    if (spkiBytes.length === 0) {
      return false;
    }
    const fp = await computeKeyFp(spkiBytes);
    return fp === record.keyFp;
  } catch (error) {
    return false;
  }
}

async function loadOrCreateIdentityRecord(uid) {
  const record = await idbGet("identity:" + uid);
  if (await isValidIdentityRecord(record)) {
    return record;
  }
  const next = await generateIdentityRecord();
  await idbPut("identity:" + uid, next);
  return next;
}

function publishIdentityOnce(uid, record, backendAdapter) {
  if (publishedIdentities.has(uid)) {
    return Promise.resolve(true);
  }
  if (publishPromises.has(uid)) {
    return publishPromises.get(uid);
  }
  const task = (async () => {
    try {
      await backendAdapter.upsertUserKey({
        uid,
        public_key_spki: record.publicKeySpki,
        key_fp: record.keyFp,
        algo: IDENTITY_ALGO
      });
      publishedIdentities.add(uid);
      return true;
    } catch (error) {
      return false;
    } finally {
      publishPromises.delete(uid);
    }
  })();
  publishPromises.set(uid, task);
  return task;
}

function ensureIdentityKey(uid, backendAdapter) {
  const id = normalizeUid(uid);
  if (!id) {
    return Promise.reject(new Error("uid required"));
  }
  if (!isE2eeSupported()) {
    return Promise.reject(new Error("e2ee unsupported"));
  }
  let loading = identityPromises.get(id);
  if (!loading) {
    loading = loadOrCreateIdentityRecord(id);
    identityPromises.set(id, loading);
    loading.catch(() => {
      identityPromises.delete(id);
    });
  }
  return loading.then(async (record) => {
    let published = false;
    if (backendAdapter && typeof backendAdapter.upsertUserKey === "function") {
      published = await publishIdentityOnce(id, record, backendAdapter).catch(() => false);
    }
    return {
      publicKeySpki: record.publicKeySpki,
      keyFp: record.keyFp,
      algo: record.algo || IDENTITY_ALGO,
      privateKey: record.privateKey,
      published: Boolean(published)
    };
  });
}

async function validatePeerKeyRow(row) {
  if (!row || typeof row !== "object") {
    return null;
  }
  const publicKeySpki = typeof row.public_key_spki === "string" ? row.public_key_spki : "";
  const keyFp = row.key_fp;
  if (!publicKeySpki || publicKeySpki.length > PEER_KEY_MAX_ENCODED_LEN || !isValidHexFp(keyFp)) {
    return null;
  }
  if (row.algo != null && String(row.algo) !== "" && String(row.algo) !== IDENTITY_ALGO) {
    return null;
  }
  try {
    const spkiBytes = base64ToBytes(publicKeySpki, PEER_KEY_MAX_ENCODED_LEN);
    if (spkiBytes.length === 0) {
      return null;
    }
    const computed = await computeKeyFp(spkiBytes);
    if (computed !== keyFp) {
      return null;
    }
    await globalThis.crypto.subtle.importKey(
      "spki",
      spkiBytes,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      []
    );
    return { publicKeySpki, keyFp };
  } catch (error) {
    return null;
  }
}

function rememberPeerKeyInCache(peer, entry) {
  peerKeyCache.delete(peer);
  peerKeyCache.set(peer, entry);
  while (peerKeyCache.size > PEER_KEY_CACHE_LIMIT) {
    const oldest = peerKeyCache.keys().next();
    if (oldest.done) {
      break;
    }
    peerKeyCache.delete(oldest.value);
  }
}

async function fetchPeerKeyDetailed(peerUid, backendAdapter, forceRefresh) {
  const peer = normalizeUid(peerUid);
  if (!peer || !backendAdapter || typeof backendAdapter.fetchUserKey !== "function") {
    return { key: null, failed: false };
  }
  const now = Date.now();
  const cached = peerKeyCache.get(peer);
  if (!forceRefresh && cached && now - cached.fetchedAt < PEER_KEY_TTL_MS) {
    return { key: { publicKeySpki: cached.publicKeySpki, keyFp: cached.keyFp }, failed: false };
  }
  try {
    const row = await backendAdapter.fetchUserKey(peer);
    const valid = await validatePeerKeyRow(row);
    if (!valid) {
      peerKeyCache.delete(peer);
      return { key: null, failed: false };
    }
    rememberPeerKeyInCache(peer, {
      publicKeySpki: valid.publicKeySpki,
      keyFp: valid.keyFp,
      fetchedAt: Date.now()
    });
    return { key: { publicKeySpki: valid.publicKeySpki, keyFp: valid.keyFp }, failed: false };
  } catch (error) {
    return { key: null, failed: true };
  }
}

async function fetchPeerKey(peerUid, backendAdapter, forceRefresh) {
  const result = await fetchPeerKeyDetailed(peerUid, backendAdapter, forceRefresh);
  return result.key;
}

async function deriveAesKey(myPrivateKey, myFp, peerPublicKeySpki, peerFp) {
  const cacheKey = myFp + "|" + peerFp;
  const cached = derivedKeyCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const subtle = globalThis.crypto.subtle;
  const peerBytes = base64ToBytes(peerPublicKeySpki, PEER_KEY_MAX_ENCODED_LEN);
  const peerPublicKey = await subtle.importKey(
    "spki",
    peerBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const aesKey = await subtle.deriveKey(
    { name: "ECDH", public: peerPublicKey },
    myPrivateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  derivedKeyCache.set(cacheKey, aesKey);
  return aesKey;
}

function buildAad(fromUid, toUid, senderKeyFp, recipientKeyFp) {
  return textEncoder.encode(
    "BABEL-DM-V1|" + normalizeUid(fromUid) + "|" + normalizeUid(toUid) + "|" + senderKeyFp + "|" + recipientKeyFp
  );
}

async function encryptTextMessage(params) {
  const source = params && typeof params === "object" ? params : {};
  const fromUid = normalizeUid(source.fromUid);
  const toUid = normalizeUid(source.toUid);
  const plaintext = source.plaintext;
  if (!fromUid || !toUid) {
    throw new Error("uid required");
  }
  if (typeof plaintext !== "string" || plaintext.trim() === "") {
    throw new Error("empty message");
  }
  if (plaintext.length > DIRECT_TEXT_MAX_CHARS) {
    throw new Error("message too long");
  }
  const peerKey = source.peerKey;
  if (!peerKey || typeof peerKey !== "object" ||
    typeof peerKey.publicKeySpki !== "string" || peerKey.publicKeySpki.length === 0 ||
    peerKey.publicKeySpki.length > PEER_KEY_MAX_ENCODED_LEN ||
    !isValidHexFp(peerKey.keyFp)) {
    throw new Error("peer key required");
  }
  if (!isE2eeSupported()) {
    throw new Error("e2ee unsupported");
  }
  const identity = await ensureIdentityKey(fromUid, source.backendAdapter);
  const myFp = identity.keyFp;
  if (!isValidHexFp(myFp)) {
    throw new Error("invalid identity");
  }
  const peerFp = peerKey.keyFp;
  const aesKey = await deriveAesKey(identity.privateKey, myFp, peerKey.publicKeySpki, peerFp);
  const payload = JSON.stringify({ v: 1, text: plaintext });
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aad = buildAad(fromUid, toUid, myFp, peerFp);
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    aesKey,
    textEncoder.encode(payload)
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
    crypto_v: DIRECT_E2EE_VERSION,
    sender_key_fp: myFp,
    recipient_key_fp: peerFp
  };
}

function cacheDecryptedResult(shareId, result) {
  if (!shareId) {
    return result;
  }
  decryptedCache.delete(shareId);
  decryptedCache.set(shareId, result);
  while (decryptedCache.size > DECRYPTED_CACHE_LIMIT) {
    const oldest = decryptedCache.keys().next();
    if (oldest.done) {
      break;
    }
    decryptedCache.delete(oldest.value);
  }
  return result;
}

async function decryptTextMessage(params) {
  const source = params && typeof params === "object" ? params : {};
  const share = source.share;
  const myUid = normalizeUid(source.myUid);
  const backendAdapter = source.backendAdapter;
  const shareId = share && share.id != null ? String(share.id) : "";

  if (shareId && decryptedCache.has(shareId)) {
    const cached = decryptedCache.get(shareId);
    decryptedCache.delete(shareId);
    decryptedCache.set(shareId, cached);
    return cached;
  }

  function cacheResult(result, cacheable) {
    if (cacheable === false) {
      return result;
    }
    return cacheDecryptedResult(shareId, result);
  }

  function fail(reason, cacheable) {
    return cacheResult({ ok: false, text: "", reason }, cacheable);
  }

  let havePeerKey = false;
  try {
    if (!share || typeof share !== "object" || !myUid) {
      return fail("invalid_format", true);
    }
    if (share.msg_type !== "text") {
      return fail("invalid_format", true);
    }
    if (share.crypto_v !== DIRECT_E2EE_VERSION) {
      return fail("invalid_format", true);
    }
    if (typeof share.ciphertext !== "string" || share.ciphertext.length === 0 ||
      share.ciphertext.length > CIPHERTEXT_MAX_ENCODED_LEN) {
      return fail("invalid_format", true);
    }
    if (typeof share.iv !== "string" || share.iv.length === 0 ||
      share.iv.length > IV_MAX_ENCODED_LEN) {
      return fail("invalid_format", true);
    }
    if (!isValidHexFp(share.sender_key_fp) || !isValidHexFp(share.recipient_key_fp)) {
      return fail("invalid_format", true);
    }
    if (!isE2eeSupported()) {
      return fail("invalid_format", true);
    }

    const fromUid = normalizeUid(share.from_uid);
    const toUid = normalizeUid(share.to_uid);
    if (!fromUid || !toUid) {
      return fail("invalid_format", true);
    }
    const outgoing = fromUid === myUid;
    const peerUid = outgoing ? toUid : fromUid;
    if (!peerUid) {
      return fail("invalid_format", true);
    }
    const expectedMyFp = outgoing ? share.sender_key_fp : share.recipient_key_fp;
    const expectedPeerFp = outgoing ? share.recipient_key_fp : share.sender_key_fp;

    const identity = await ensureIdentityKey(myUid, backendAdapter);
    if (identity.keyFp !== expectedMyFp) {
      return fail("key_mismatch", true);
    }

    let peerResult = await fetchPeerKeyDetailed(peerUid, backendAdapter, false);
    if (peerResult.failed) {
      return fail("peer_fetch_failed", false);
    }
    let peerKey = peerResult.key;
    if (!peerKey || peerKey.keyFp !== expectedPeerFp) {
      peerResult = await fetchPeerKeyDetailed(peerUid, backendAdapter, true);
      if (peerResult.failed) {
        return fail("peer_fetch_failed", false);
      }
      peerKey = peerResult.key;
    }
    if (!peerKey || peerKey.keyFp !== expectedPeerFp) {
      return fail("peer_key_mismatch", false);
    }
    havePeerKey = true;

    const aesKey = await deriveAesKey(identity.privateKey, identity.keyFp, peerKey.publicKeySpki, peerKey.keyFp);
    let iv;
    let ciphertext;
    try {
      iv = base64ToBytes(share.iv, IV_MAX_ENCODED_LEN);
      ciphertext = base64ToBytes(share.ciphertext, CIPHERTEXT_MAX_ENCODED_LEN);
    } catch (error) {
      return fail("invalid_format", true);
    }
    if (iv.length !== AES_GCM_IV_BYTES || ciphertext.length === 0) {
      return fail("invalid_format", true);
    }
    const aad = buildAad(fromUid, toUid, share.sender_key_fp, share.recipient_key_fp);
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      aesKey,
      ciphertext
    );
    const parsed = JSON.parse(textDecoder.decode(plainBuffer));
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1 || typeof parsed.text !== "string") {
      return fail("decrypt_failed", true);
    }
    return cacheResult({ ok: true, text: parsed.text, reason: "" }, true);
  } catch (error) {
    return fail("decrypt_failed", havePeerKey);
  }
}

function getCachedDecrypted(shareId) {
  const id = shareId == null ? "" : String(shareId);
  if (!id) {
    return null;
  }
  const result = decryptedCache.get(id);
  if (!result) {
    return null;
  }
  decryptedCache.delete(id);
  decryptedCache.set(id, result);
  return result;
}

function primeDecryptedCache(shareId, text) {
  const id = shareId == null ? "" : String(shareId);
  if (!id || typeof text !== "string") {
    return;
  }
  cacheDecryptedResult(id, { ok: true, text, reason: "" });
}

function resetE2eeSessionCaches() {
  peerKeyCache.clear();
  derivedKeyCache.clear();
  decryptedCache.clear();
  publishedIdentities.clear();
  publishPromises.clear();
  identityPromises.clear();
}

export {
  isE2eeSupported,
  ensureIdentityKey,
  fetchPeerKey,
  encryptTextMessage,
  decryptTextMessage,
  getCachedDecrypted,
  primeDecryptedCache,
  resetE2eeSessionCaches
};
