const cloud = require('./utils/cloud');
const store = require('./utils/store');

App({
  globalData: {
    discoverFilters: {},
    pendingPath: '',
    loginAction: null
  },
  onLaunch() {
    cloud.init();
    if (cloud.enabled) {
      store.restoreCloud().then(restored => {
        if (!restored) return;
        const pages = getCurrentPages();
        const current = pages[pages.length - 1];
        if (current && ['home', 'community', 'messages', 'profile', 'recipe', 'library'].some(page => current.route === `pages/${page}/index`)) {
          current.onShow();
        }
      }).catch(() => {});
      wx.onNetworkStatusChange(status => { if (status.isConnected) store.flushCloud().catch(() => {}); });
    }
  },
  onShow() { store.flushCloud().catch(() => {}); },
  onHide() { store.flushCloud().catch(() => {}); }
});
