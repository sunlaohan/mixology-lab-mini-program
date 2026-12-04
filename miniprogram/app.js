const cloud = require('./utils/cloud');
const store = require('./utils/store');

App({
  globalData: {
    discoverFilters: {},
    loginAction: null,
    restoringAccount: false
  },
  onLaunch() {
    cloud.init();
    if (cloud.enabled) {
      this.globalData.restoringAccount = true;
      const finishRestore = restored => {
        this.globalData.restoringAccount = false;
        const pages = getCurrentPages();
        const current = pages[pages.length - 1];
        const refreshPages = ['messages', 'profile', 'recipe', 'library'];
        if (restored) refreshPages.push('home', 'community');
        const accountSecurity = current?.route === 'pages/account/index' && current.data.mode === 'security';
        if (accountSecurity || (current && refreshPages.some(page => current.route === `pages/${page}/index`))) current.onShow();
      };
      store.restoreCloud().then(finishRestore, () => finishRestore(false)).catch(() => {});
      wx.onNetworkStatusChange(status => { if (status.isConnected) store.flushCloud().catch(() => {}); });
    }
  },
  onShow() { store.flushCloud().catch(() => {}); },
  onHide() { store.flushCloud().catch(() => {}); }
});
