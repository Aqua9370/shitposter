// Double-tap like gesture with a floating heart animation.
const TAP_WINDOW_MS = 300;
const TAP_MOVE_TOLERANCE = 15;
const TAP_MOVE_SQUARED = TAP_MOVE_TOLERANCE * TAP_MOVE_TOLERANCE;
const HEART_REMOVE_MS = 900;

function spawnTapHeart(x, y) {
  const heart = document.createElement("span");
  heart.className = "tap-heart";
  heart.textContent = "♥";
  heart.setAttribute("aria-hidden", "true");
  heart.style.left = x + "px";
  heart.style.top = y + "px";
  document.body.appendChild(heart);

  let removed = false;
  const remove = () => {
    if (removed) {
      return;
    }
    removed = true;
    heart.remove();
  };
  heart.addEventListener("animationend", remove, { once: true });
  window.setTimeout(remove, HEART_REMOVE_MS);
}

function attachDoubleTapLike(container, options) {
  const opts = options && typeof options === "object" ? options : {};
  const isBlocked = typeof opts.isBlocked === "function" ? opts.isBlocked : () => false;
  const canReact = typeof opts.canReact === "function" ? opts.canReact : () => true;
  const onDoubleTap = typeof opts.onDoubleTap === "function" ? opts.onDoubleTap : () => {};
  let down = null;
  let pending = null;

  function reset() {
    down = null;
    pending = null;
  }

  function handlePointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) {
      down = null;
      return;
    }
    if (isBlocked(event.target)) {
      reset();
      return;
    }
    down = {
      x: event.clientX,
      y: event.clientY,
      time: typeof performance !== "undefined" ? performance.now() : Date.now(),
      pointerId: event.pointerId
    };
  }

  function handlePointerUp(event) {
    if (!down || event.pointerId !== down.pointerId) {
      return;
    }
    const start = down;
    down = null;
    if (isBlocked(event.target)) {
      pending = null;
      return;
    }
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (dx * dx + dy * dy > TAP_MOVE_SQUARED) {
      pending = null;
      return;
    }

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (pending) {
      const gapX = event.clientX - pending.x;
      const gapY = event.clientY - pending.y;
      if (now - pending.time <= TAP_WINDOW_MS && gapX * gapX + gapY * gapY <= TAP_MOVE_SQUARED) {
        pending = null;
        if (canReact(event.target)) {
          spawnTapHeart(event.clientX, event.clientY);
          onDoubleTap(event.clientX, event.clientY, event);
        }
        return;
      }
    }

    pending = { x: event.clientX, y: event.clientY, time: now };
  }

  container.addEventListener("pointerdown", handlePointerDown, { passive: true });
  container.addEventListener("pointerup", handlePointerUp, { passive: true });
  container.addEventListener("pointercancel", reset, { passive: true });

  return reset;
}

export { attachDoubleTapLike, spawnTapHeart };
