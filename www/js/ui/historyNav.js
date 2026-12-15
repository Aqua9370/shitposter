// Browser history layers for overlays and mobile chat screens.
// Keeps the browser Back button on the site while a layer is open.
let suppressPopUntil = 0;

function pushHistoryLayer(type) {
  try {
    history.pushState({ babelLayer: String(type || "layer") }, "", location.href);
    return true;
  } catch (error) {
    return false;
  }
}

function popHistoryLayer() {
  suppressPopUntil = Date.now() + 700;
  try {
    history.back();
  } catch (error) {
    suppressPopUntil = 0;
  }
}

function consumeSuppressedPop() {
  if (Date.now() < suppressPopUntil) {
    suppressPopUntil = 0;
    return true;
  }
  return false;
}

export { pushHistoryLayer, popHistoryLayer, consumeSuppressedPop };
