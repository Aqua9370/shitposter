// Deterministic PRNG and seed helpers. Mathematics is intentionally unchanged.
function prngCryptoProvider() {
  try {
    if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
      return crypto;
    }
  } catch (error) {
  }
  return null;
}

  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i += 1) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function next() {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return h >>> 0;
    };
  }

  function hashSeed(seedString, salt) {
    return xmur3(String(salt >>> 0) + "|" + String(seedString))();
  }

  function mulberry32(seed) {
    let value = seed >>> 0;
    return function random() {
      value = (value + 0x6d2b79f5) >>> 0;
      let t = value;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createRandInt(seedString, salt) {
    const random = mulberry32(hashSeed(seedString, salt));
    return function randInt(a, b) {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      return lo + Math.floor(random() * (hi - lo + 1));
    };
  }

  /* ============ SEED ============ */

  function canonicalSeed(value) {
    const raw = String(value == null ? "" : value).trim();
    if (!/^\d+$/.test(raw)) {
      return null;
    }
    try {
      return BigInt(raw).toString();
    } catch (error) {
      return null;
    }
  }

  function makeRandomSeed() {
    try {
      const buffer = new Uint32Array(2);
      crypto.getRandomValues(buffer);
      return ((BigInt(buffer[0]) << 32n) | BigInt(buffer[1])).toString();
    } catch (error) {
      return (BigInt(Date.now()) * 1000003n + BigInt(Math.floor(Math.random() * 1000000000))).toString();
    }
  }

  function randomFeedSeed(avoid) {
    const avoidValue = avoid == null ? "" : String(avoid);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const provider = prngCryptoProvider();
      let seed = "";
      if (provider) {
        try {
          const meta = new Uint8Array(2);
          provider.getRandomValues(meta);
          const length = 18 + (meta[0] % 7);
          const digits = new Uint8Array(length);
          provider.getRandomValues(digits);
          seed = String(1 + (digits[0] % 9));
          for (let i = 1; i < length; i += 1) {
            seed += String(digits[i] % 10);
          }
        } catch (error) {
          seed = "";
        }
      }
      if (!seed) {
        let value = BigInt(Date.now()) * 1000000000000n + BigInt(Math.floor(Math.random() * 1000000));
        seed = value.toString();
        while (seed.length < 18) {
          seed += String(Math.floor(Math.random() * 10));
        }
        if (seed.length > 24) {
          seed = seed.slice(0, 24);
        }
      }
      if (seed !== avoidValue) {
        return seed;
      }
    }
    const fallback = (BigInt(Date.now()) * 1000003n + BigInt(Math.floor(Math.random() * 1000000000))).toString();
    return fallback === avoidValue ? fallback + "7" : fallback;
  }

  function shortSeed(seed) {
    if (seed.length <= 26) {
      return seed;
    }
    return seed.slice(0, 11) + "…" + seed.slice(-11);
  }

export {
  xmur3,
  hashSeed,
  mulberry32,
  createRandInt,
  canonicalSeed,
  makeRandomSeed,
  randomFeedSeed,
  shortSeed
};
