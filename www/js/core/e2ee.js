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

function base64ToBytes(value) {
  const binary = atob(String(value == null ? "" : value));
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
  if (typeof record.publicKeySpki !== "string" || record.publicKeySpki.length === 0) {
    return false;
  }
  if (!isValidHexFp(record.keyFp)) {
    return false;
  }
  try {
    const spkiBytes = base64ToBytes(record.publicKeySpki);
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
  let record = null;
  try {
    record = await idbGet("identity:" + uid);
  } catch (error) {
    record = null;
  }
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
  const id = String(uid == null ? "" : uid).trim();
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
    if (backendAdapter && typeof backendAdapter.upsertUserKey === "function") {
      await publishIdentityOnce(id, record, backendAdapter).catch(() => {});
    }
    return {
      publicKeySpki: record.publicKeySpki,
      keyFp: record.keyFp,
      algo: record.algo || IDENTITY_ALGO,
      privateKey: record.privateKey
    };
  });
}

async function validatePeerKeyRow(row) {
  if (!row || typeof row !== "object") {
    return null;
  }
  const publicKeySpki = typeof row.public_key_spki === "string" ? row.public_key_spki : "";
  const keyFp = row.key_fp;
  if (!publicKeySpki || !isValidHexFp(keyFp)) {
    return null;
  }
  if (row.algo != null && String(row.algo) !== "" && String(row.algo) !== IDENTITY_ALGO) {
    return null;
  }
  try {
    const spkiBytes = base64ToBytes(publicKeySpki);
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

async function fetchPeerKey(peerUid, backendAdapter, forceRefresh) {
  const peer = String(peerUid == null ? "" : peerUid).trim();
  if (!peer || !backendAdapter || typeof backendAdapter.fetchUserKey !== "function") {
    return null;
  }
  const now = Date.now();
  const cached = peerKeyCache.get(peer);
  if (!forceRefresh && cached && now - cached.fetchedAt < PEER_KEY_TTL_MS) {
    return { publicKeySpki: cached.publicKeySpki, keyFp: cached.keyFp };
  }
  try {
    const row = await backendAdapter.fetchUserKey(peer);
    const valid = await validatePeerKeyRow(row);
    if (!valid) {
      peerKeyCache.delete(peer);
      return null;
    }
    peerKeyCache.set(peer, {
      publicKeySpki: valid.publicKeySpki,
      keyFp: valid.keyFp,
      fetchedAt: Date.now()
    });
    return { publicKeySpki: valid.publicKeySpki, keyFp: valid.keyFp };
  } catch (error) {
    return null;
  }
}

async function deriveAesKey(myPrivateKey, myFp, peerPublicKeySpki, peerFp) {
  const cacheKey = myFp + "|" + peerFp;
  const cached = derivedKeyCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const subtle = globalThis.crypto.subtle;
  const peerBytes = base64ToBytes(peerPublicKeySpki);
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
    "BABEL-DM-V1|" + fromUid + "|" + toUid + "|" + senderKeyFp + "|" + recipientKeyFp
  );
}

async function encryptTextMessage(params) {
  const source = params && typeof params === "object" ? params : {};
  const fromUid = String(source.fromUid == null ? "" : source.fromUid).trim();
  const toUid = String(source.toUid == null ? "" : source.toUid).trim();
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

async function decryptTextMessage(params) {
  const source = params && typeof params === "object" ? params : {};
  const share = source.share;
  const myUid = String(source.myUid == null ? "" : source.myUid).trim();
  const backendAdapter = source.backendAdapter;
  const shareId = share && share.id != null ? String(share.id) : "";

  if (shareId && decryptedCache.has(shareId)) {
    return decryptedCache.get(shareId);
  }

  function cacheResult(result) {
    if (shareId) {
      decryptedCache.set(shareId, result);
    }
    return result;
  }

  function fail(reason) {
    return cacheResult({ ok: false, text: "", reason });
  }

  try {
    if (!share || typeof share !== "object" || !myUid) {
      return fail("decrypt_failed");
    }
    if (share.msg_type !== "text") {
      return fail("decrypt_failed");
    }
    if (share.crypto_v !== DIRECT_E2EE_VERSION) {
      return fail("decrypt_failed");
    }
    if (typeof share.ciphertext !== "string" || share.ciphertext.length === 0) {
      return fail("decrypt_failed");
    }
    if (typeof share.iv !== "string" || share.iv.length === 0) {
      return fail("decrypt_failed");
    }
    if (!isValidHexFp(share.sender_key_fp) || !isValidHexFp(share.recipient_key_fp)) {
      return fail("decrypt_failed");
    }
    if (!isE2eeSupported()) {
      return fail("decrypt_failed");
    }

    const outgoing = share.from_uid === myUid;
    const peerUid = outgoing ? share.to_uid : share.from_uid;
    if (!peerUid) {
      return fail("decrypt_failed");
    }
    const expectedMyFp = outgoing ? share.sender_key_fp : share.recipient_key_fp;
    const expectedPeerFp = outgoing ? share.recipient_key_fp : share.sender_key_fp;

    const identity = await ensureIdentityKey(myUid, backendAdapter);
    if (identity.keyFp !== expectedMyFp) {
      return fail("key_mismatch");
    }

    let peerKey = await fetchPeerKey(peerUid, backendAdapter, false);
    if (!peerKey || peerKey.keyFp !== expectedPeerFp) {
      peerKey = await fetchPeerKey(peerUid, backendAdapter, true);
    }
    if (!peerKey || peerKey.keyFp !== expectedPeerFp) {
      return fail("peer_key_mismatch");
    }

    const aesKey = await deriveAesKey(identity.privateKey, identity.keyFp, peerKey.publicKeySpki, peerKey.keyFp);
    const iv = base64ToBytes(share.iv);
    const ciphertext = base64ToBytes(share.ciphertext);
    const aad = buildAad(share.from_uid, share.to_uid, share.sender_key_fp, share.recipient_key_fp);
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      aesKey,
      ciphertext
    );
    const parsed = JSON.parse(textDecoder.decode(plainBuffer));
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1 || typeof parsed.text !== "string") {
      return fail("decrypt_failed");
    }
    return cacheResult({ ok: true, text: parsed.text, reason: "" });
  } catch (error) {
    return fail("decrypt_failed");
  }
}

function getCachedDecrypted(shareId) {
  const id = shareId == null ? "" : String(shareId);
  if (!id) {
    return null;
  }
  return decryptedCache.get(id) || null;
}

function primeDecryptedCache(shareId, text) {
  const id = shareId == null ? "" : String(shareId);
  if (!id || typeof text !== "string") {
    return;
  }
  decryptedCache.set(id, { ok: true, text, reason: "" });
}

export {
  isE2eeSupported,
  ensureIdentityKey,
  fetchPeerKey,
  encryptTextMessage,
  decryptTextMessage,
  getCachedDecrypted,
  primeDecryptedCache
};
