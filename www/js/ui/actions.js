// Late-bound UI actions owned by main.js.
// Features call these at runtime, which keeps their imports one-directional
// (features never import main.js, so no cyclic module graph is created).
export const uiActions = {
  closeFilters() {},
  openDialog() {},
  closeDialog() {},
  refreshInboxBadge() {},
  syncCommunityLike() {}
};
