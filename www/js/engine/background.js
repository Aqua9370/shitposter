// Background rendering and online photo loading/cache.
import { WIDTH, HEIGHT, BG_MODES } from "../config.js";
import { state } from "../state.js";
import { createRandInt, xmur3 } from "./prng.js";
import { drawCaption, layoutCaption } from "./text.js";

  function renderStandardImage(ctx, seedString) {
    const randInt = createRandInt(seedString, 0x53544e44);
    const base_r = randInt(20, 200);
    const base_g = randInt(20, 200);
    const base_b = randInt(20, 200);
    const image = ctx.createImageData(WIDTH, HEIGHT);
    const pixels = image.data;
    let offset = 0;

    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const r = (base_r + Math.floor((x * randInt(1, 5)) / 10)) % 256;
        const g = (base_g + Math.floor((y * randInt(1, 5)) / 10)) % 256;
        const b = (base_b + Math.floor(((x + y) * randInt(1, 3)) / 15)) % 256;

        pixels[offset] = r;
        pixels[offset + 1] = g;
        pixels[offset + 2] = b;
        pixels[offset + 3] = 255;
        offset += 4;
      }
    }
    return image;
  }

  const COLLAGE_EMOJI = Object.freeze(["🤡", "🗿", "💀", "🔥", "👁️", "🐸", "🍌", "💥", "🧠", "🛸", "🧀", "👾"]);

  function collageColor(randInt) {
    return "rgb(" + randInt(0, 255) + ", " + randInt(0, 255) + ", " + randInt(0, 255) + ")";
  }

  function drawCollage(ctx, seedString) {
    const randInt = createRandInt(seedString, 0x434f4c4c);
    const direction = randInt(0, 3);
    let x0 = 0;
    let y0 = 0;
    let x1 = WIDTH;
    let y1 = HEIGHT;

    if (direction === 1) {
      x0 = WIDTH;
      x1 = 0;
    } else if (direction === 2) {
      y0 = HEIGHT;
      y1 = 0;
    } else if (direction === 3) {
      x0 = WIDTH;
      y0 = HEIGHT;
      x1 = 0;
      y1 = 0;
    }

    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, collageColor(randInt));
    gradient.addColorStop(1, collageColor(randInt));

    ctx.save();
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.restore();

    const shapeCount = randInt(6, 12);
    for (let i = 0; i < shapeCount; i += 1) {
      const kind = randInt(0, 3);
      const color = collageColor(randInt);
      const alpha = randInt(15, 78) / 100;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;

      if (kind === 0) {
        const radius = randInt(30, 150);
        ctx.beginPath();
        ctx.arc(randInt(0, WIDTH), randInt(0, HEIGHT), radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (kind === 1) {
        const width = randInt(50, 320);
        const height = randInt(40, 260);
        ctx.fillRect(randInt(0, WIDTH - width), randInt(0, HEIGHT - height), width, height);
      } else if (kind === 2) {
        const cx = randInt(0, WIDTH);
        const cy = randInt(0, HEIGHT);
        const radius = randInt(50, 180);
        ctx.beginPath();
        ctx.moveTo(cx, cy - radius);
        ctx.lineTo(cx + radius, cy + radius);
        ctx.lineTo(cx - radius, cy + radius);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.lineWidth = randInt(4, 22);
        ctx.beginPath();
        ctx.moveTo(randInt(0, WIDTH), randInt(0, HEIGHT));
        ctx.lineTo(randInt(0, WIDTH), randInt(0, HEIGHT));
        ctx.stroke();
      }
      ctx.restore();
    }

    const emojiCount = randInt(1, 3);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < emojiCount; i += 1) {
      const size = randInt(120, 220);
      const emoji = COLLAGE_EMOJI[randInt(0, COLLAGE_EMOJI.length - 1)];
      const half = Math.floor(size / 2);
      ctx.font = size + "px serif";
      ctx.fillStyle = "#ffffff";
      ctx.fillText(emoji, randInt(half, WIDTH - half), randInt(half, HEIGHT - half));
    }
    ctx.restore();
  }

  function shortHashFor(seedString) {
    const next = xmur3("photo|" + String(seedString));
    let hash = "";
    while (hash.length < 12) {
      hash += next().toString(16).padStart(8, "0");
    }
    return hash.slice(0, 12);
  }

  const PHOTO_SEEN_LIMIT = 1500;
  const PHOTO_SEED_LIMIT = 500;
  const PHOTO_PREFIX_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const PHOTO_PREFIX_LOWER = "abcdefghijklmnopqrstuvwxyz0123456789";
  const LEGACY_PHOTO_PREFIX_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const LEGACY_PHOTO_PREFIX_FALLBACK = "Aaa";
  const WIKIMEDIA_API_URL = "https://commons.wikimedia.org/w/api.php";

  const photoSeenUrls = new Set();
  const photoSeenOrder = [];
  const photoBySeed = new Map();

  function photoCacheKey(seedString, options) {
    const opts = options && typeof options === "object" ? options : {};
    return (opts.legacyWikimedia ? "legacy:" : "new:") +
      (opts.skipSeenDedup ? "fixed:" : "dedup:") +
      String(seedString);
  }

  function rememberPhotoUrl(cacheKey, url, trackSeen) {
    if (!url) {
      return;
    }
    const key = String(cacheKey);
    if (trackSeen !== false && !photoSeenUrls.has(url)) {
      photoSeenUrls.add(url);
      photoSeenOrder.push(url);
      while (photoSeenOrder.length > PHOTO_SEEN_LIMIT) {
        photoSeenUrls.delete(photoSeenOrder.shift());
      }
    }
    photoBySeed.delete(key);
    photoBySeed.set(key, url);
    while (photoBySeed.size > PHOTO_SEED_LIMIT) {
      const oldest = photoBySeed.keys().next();
      if (oldest.done) {
        break;
      }
      photoBySeed.delete(oldest.value);
    }
  }

  function photoSourceFor(seedString) {
    const next = xmur3("photo-source|" + String(seedString));
    return next() % 5 < 4 ? "wikimedia" : "picsum";
  }

  function photoPrefixFor(seedString, salt, legacy) {
    const randInt = createRandInt(seedString, salt);
    if (legacy) {
      const length = randInt(0, 1) === 1 ? 4 : 3;
      let prefix = "";
      for (let i = 0; i < length; i += 1) {
        prefix += LEGACY_PHOTO_PREFIX_CHARS.charAt(randInt(0, LEGACY_PHOTO_PREFIX_CHARS.length - 1));
      }
      return prefix;
    }
    let prefix = PHOTO_PREFIX_UPPER.charAt(randInt(0, PHOTO_PREFIX_UPPER.length - 1));
    const tailLength = randInt(0, 1) === 1 ? 2 : 1;
    for (let i = 0; i < tailLength; i += 1) {
      prefix += PHOTO_PREFIX_LOWER.charAt(randInt(0, PHOTO_PREFIX_LOWER.length - 1));
    }
    return prefix;
  }

  function picsumPhotoUrl(seedString) {
    return "https://picsum.photos/seed/" + shortHashFor(seedString) + "/600/600";
  }

  async function fetchWikimediaCandidates(prefix, timeoutMs, limit) {
    if (!(timeoutMs > 0)) {
      return [];
    }
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = 0;
    if (controller) {
      timer = window.setTimeout(() => {
        try {
          controller.abort();
        } catch (error) {
        }
      }, timeoutMs);
    }

    try {
      const parsedLimit = Number(limit);
      const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : 30;
      const url = WIKIMEDIA_API_URL +
        "?action=query&generator=allimages" +
        "&gaifrom=" + encodeURIComponent(prefix) +
        "&gailimit=" + safeLimit +
        "&prop=imageinfo" +
        "&iiprop=" + encodeURIComponent("url|mime|size") +
        "&iiurlwidth=600" +
        "&format=json&origin=*";
      const response = await fetch(url, {
        mode: "cors",
        cache: "no-store",
        signal: controller ? controller.signal : undefined
      });
      if (!response || !response.ok) {
        return [];
      }
      const payload = await response.json();
      const pages = payload && payload.query && payload.query.pages;
      if (!pages || typeof pages !== "object") {
        return [];
      }
      const candidates = [];
      Object.keys(pages).forEach((pageId) => {
        const page = pages[pageId];
        const info = page && Array.isArray(page.imageinfo) ? page.imageinfo[0] : null;
        if (!info || typeof info !== "object") {
          return;
        }
        const mime = String(info.mime || "").toLowerCase();
        if (mime !== "image/jpeg" && mime !== "image/png") {
          return;
        }
        const width = Number(info.width);
        if (!Number.isFinite(width) || width < 300) {
          return;
        }
        const raw = String(info.thumburl || info.url || "");
        const thumbUrl = raw.split("?")[0];
        if (!/^https:\/\//i.test(thumbUrl)) {
          return;
        }
        try {
          const parsedUrl = new URL(thumbUrl);
          const host = String(parsedUrl.hostname || "").toLowerCase();
          if (host !== "upload.wikimedia.org" &&
            host !== "commons.wikimedia.org" &&
            !host.endsWith(".wikimedia.org")) {
            return;
          }
        } catch (error) {
          return;
        }
        candidates.push(thumbUrl);
      });
      return candidates;
    } catch (error) {
      return [];
    } finally {
      if (timer) {
        window.clearTimeout(timer);
      }
    }
  }

  async function wikimediaPhotoUrl(seedString, timeoutMs, options) {
    if (!(timeoutMs > 0)) {
      return null;
    }
    const opts = options && typeof options === "object" ? options : {};
    const legacy = Boolean(opts.legacyWikimedia);
    const skipSeen = Boolean(opts.skipSeenDedup);
    const cacheKey = photoCacheKey(seedString, opts);
    const cached = photoBySeed.get(cacheKey);
    if (cached) {
      return cached;
    }

    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const deadline = now() + timeoutMs;
    const prefixes = legacy
      ? [photoPrefixFor(seedString, 0x57494b31, true), LEGACY_PHOTO_PREFIX_FALLBACK]
      : [
        photoPrefixFor(seedString, 0x57494b31, false),
        photoPrefixFor(seedString, 0x57494b32, false),
        photoPrefixFor(seedString, 0x57494b33, false)
      ];
    const limit = legacy ? 12 : 30;

    for (let attempt = 0; attempt < prefixes.length; attempt += 1) {
      const left = Math.floor(deadline - now());
      if (left <= 0) {
        break;
      }
      const candidates = await fetchWikimediaCandidates(prefixes[attempt], Math.min(left, 2000), limit);
      if (candidates.length === 0) {
        continue;
      }
      const randInt = createRandInt(seedString, 0x50484f54 + attempt);
      const start = randInt(0, candidates.length - 1);
      for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[(start + i) % candidates.length];
        if (skipSeen || !photoSeenUrls.has(candidate)) {
          rememberPhotoUrl(cacheKey, candidate, !skipSeen);
          return candidate;
        }
      }
    }
    return null;
  }

  function drawPhotoCover(ctx, image) {
    const width = image.naturalWidth || image.width || 0;
    const height = image.naturalHeight || image.height || 0;
    if (!width || !height) {
      return;
    }
    const scale = Math.max(WIDTH / width, HEIGHT / height);
    const drawWidth = width * scale;
    const drawHeight = height * scale;
    ctx.save();
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.drawImage(image, (WIDTH - drawWidth) / 2, (HEIGHT - drawHeight) / 2, drawWidth, drawHeight);
    ctx.restore();
  }

  function loadOnlineImage(url, timeoutMs) {
    return new Promise((resolve) => {
      if (!url || !(timeoutMs > 0)) {
        resolve(null);
        return;
      }
      const image = new Image();
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          image.onload = null;
          image.onerror = null;
          resolve(null);
        }
      }, timeoutMs);

      image.crossOrigin = "anonymous";
      image.decoding = "async";
      image.onload = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(image);
        }
      };
      image.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      };

      try {
        image.src = url;
      } catch (error) {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      }
    });
  }

  function cancelOnlinePhoto(canvas) {
    canvas.__onlineSeq = (canvas.__onlineSeq || 0) + 1;
    if (canvas.__onlineTimer) {
      window.clearTimeout(canvas.__onlineTimer);
      canvas.__onlineTimer = 0;
    }
    return canvas.__onlineSeq;
  }

  function startOnlinePhoto(canvas, seedString, key, captions, seq, visibility, options) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      return;
    }
    const opts = options && typeof options === "object" ? options : {};
    const legacyWikimedia = Boolean(opts.legacyWikimedia);
    const skipSeenDedup = Boolean(opts.skipSeenDedup);
    const photoOptions = { legacyWikimedia, skipSeenDedup };
    const photoCache = photoCacheKey(seedString, photoOptions);
    const showTop = !visibility || visibility.top !== false;
    const showBottom = !visibility || visibility.bottom !== false;
    const longText = Boolean(visibility && visibility.longText);
    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const deadline = now() + 4000;
    let done = false;

    const isCurrent = () => canvas.__onlineSeq === seq &&
      canvas.dataset.pendingKey === key &&
      canvas.dataset.renderKey === key;
    const remaining = () => Math.max(0, Math.floor(deadline - now()));
    const clearTimer = () => {
      if (canvas.__onlineTimer) {
        window.clearTimeout(canvas.__onlineTimer);
        canvas.__onlineTimer = 0;
      }
    };

    canvas.__onlineTimer = window.setTimeout(() => {
      done = true;
      canvas.__onlineTimer = 0;
    }, 4000);

    const run = async () => {
      try {
        let image = null;
        let imageUrl = "";

        const cached = photoBySeed.get(photoCache);
        if (cached) {
          image = await loadOnlineImage(cached, remaining());
          if (image) {
            imageUrl = cached;
            rememberPhotoUrl(photoCache, cached, !skipSeenDedup);
          } else {
            photoBySeed.delete(photoCache);
          }
        }

        if (!image && !done && isCurrent()) {
          const source = photoSourceFor(seedString);

          const tryWikimedia = async () => {
            const url = await wikimediaPhotoUrl(seedString, Math.min(remaining(), 2200), photoOptions);
            if (!url || done || !isCurrent()) {
              return null;
            }
            rememberPhotoUrl(photoCache, url, !skipSeenDedup);
            const loaded = await loadOnlineImage(url, remaining());
            return loaded ? { image: loaded, url } : null;
          };

          const tryPicsum = async () => {
            const url = picsumPhotoUrl(seedString);
            if (!url || done || !isCurrent()) {
              return null;
            }
            rememberPhotoUrl(photoCache, url, !skipSeenDedup);
            const loaded = await loadOnlineImage(url, remaining());
            return loaded ? { image: loaded, url } : null;
          };

          let result = null;
          if (source === "wikimedia") {
            result = await tryWikimedia();
            if (!result && !done && isCurrent()) {
              result = await tryPicsum();
            }
          } else {
            result = await tryPicsum();
            if (!result && !done && isCurrent()) {
              result = await tryWikimedia();
            }
          }

          if (result) {
            image = result.image;
            imageUrl = result.url;
          }
        }

        if (done || !isCurrent() || !image) {
          return;
        }

        done = true;
        clearTimer();
        drawPhotoCover(ctx, image);
        ctx.globalAlpha = 1;
        ctx.filter = "none";
        if (showTop) {
          drawCaption(ctx, layoutCaption(ctx, captions.top, { longText }), "top");
        }
        if (showBottom) {
          drawCaption(ctx, layoutCaption(ctx, captions.bottom, { longText }), "bottom");
        }
        if (imageUrl) {
          canvas.dataset.photoUrl = imageUrl;
        }
      } catch (error) {
      } finally {
        clearTimer();
      }
    };

    run();
  }

  function drawBackground(ctx, seedString, bgOverride) {
    const bg = bgOverride && BG_MODES.has(bgOverride) ? bgOverride : state.backgroundMode;
    if (bg === "collage" || bg === "online") {
      drawCollage(ctx, seedString);
      return;
    }
    ctx.putImageData(renderStandardImage(ctx, seedString), 0, 0);
  }

export {
  renderStandardImage,
  COLLAGE_EMOJI,
  collageColor,
  drawCollage,
  drawPhotoCover,
  loadOnlineImage,
  cancelOnlinePhoto,
  startOnlinePhoto,
  drawBackground
};
