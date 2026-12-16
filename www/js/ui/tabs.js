// Top-level tab switching.
import { state } from "../state.js";
import { dom } from "../dom.js";
import { updateHash } from "../core/hash.js";
import { uiActions } from "./actions.js";

const { app, feed, communityFeed, messagesPage, communityFilters, tabButtons } = dom;

const tabHandlers = {
  onFeed: null,
  onCommunity: null,
  onMessages: null
};

function callTabHandler(name) {
  const handler = tabHandlers[name];
  if (typeof handler === "function") {
    handler();
  }
}

function registerTabHandlers(handlers) {
  const next = handlers && typeof handlers === "object" ? handlers : {};
  tabHandlers.onFeed = typeof next.onFeed === "function" ? next.onFeed : null;
  tabHandlers.onCommunity = typeof next.onCommunity === "function" ? next.onCommunity : null;
  tabHandlers.onMessages = typeof next.onMessages === "function" ? next.onMessages : null;
}

function updateTabUI() {
  tabButtons.forEach((button) => {
    const active = button.dataset.tab === state.activeTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
}

function switchTab(tab, options) {
  const next = tab === "community" ? "community" : (tab === "messages" ? "messages" : "generator");
  const changed = next !== state.activeTab;
  if (state.activeTab === "generator" && next !== "generator") {
    window.clearTimeout(state.settleTimer);
    state.settleTimer = 0;
    state.isTouching = false;
  }
  state.activeTab = next;
  const communityOpen = next === "community";
  const messagesOpen = next === "messages";

  app.classList.toggle("is-community", communityOpen);
  app.classList.toggle("is-messages", messagesOpen);
  feed.hidden = next !== "generator";
  communityFeed.hidden = !communityOpen;
  messagesPage.hidden = !messagesOpen;
  communityFilters.hidden = !communityOpen;
  updateTabUI();
  uiActions.closeFilters();

  if (communityOpen) {
    if (!(options && options.skipLoad)) {
      callTabHandler("onCommunity");
    }
  } else if (messagesOpen) {
    callTabHandler("onMessages");
  } else if (changed) {
    updateHash();
    callTabHandler("onFeed");
  }
}

export { updateTabUI, switchTab, registerTabHandlers };
