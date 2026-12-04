const { themedPage } = require('../../utils/theme');
const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const media = require('../../utils/media');
const { withLoading, clearLoading } = require('../../utils/loading');

const displayProfile = profile => ({ ...profile, initial: Array.from(profile.name)[0] });

themedPage({
  data: {
    allowed: false, loggedIn: false, signingOut: false, profile: {}, counts: '', avatarBusy: false,
    nicknamePanelOpen: false, nicknameDraft: '', nicknameError: '', keyboardHeight: 0
  },
  onShow() { this.refreshProfile(); },
  onHide() { this.closeNickname(); clearLoading(this); },
  onUnload() { clearLoading(this); },
  refreshProfile() {
    nav.showTab(this, 'profile');
    const state = store.read();
    this.setData({
      allowed: true, loggedIn: state.loggedIn, systemAdmin: store.isSystemAdmin(), profile: displayProfile(state.profile),
      restoringAccount: getApp().globalData.restoringAccount,
      counts: `${state.published.filter(item => item.visibility !== 'hidden').length} 份配方 · ${state.follows.length} 位关注`
    });
    if (state.loggedIn) store.refreshSystemAdmin().then(systemAdmin => {
      this.setData({ systemAdmin, profile: displayProfile(store.read().profile) });
    }).catch(() => {});
  },
  login() { nav.requireLogin(() => {}); },
  async changeAvatar() {
    const account = store.accountId();
    if (!account || this.data.avatarBusy || this.data.signingOut) return;
    this.setData({ avatarBusy: true });
    try {
      const avatar = await media.chooseImage(undefined, { sizeType: ['compressed'] });
      if (avatar && store.accountId() === account && this.saveProfilePatch({ avatar })) {
        await store.flushCloud().catch(() => showError('头像已保存在本机，暂时无法同步到云端', this));
      }
    } finally {
      this.setData({ avatarBusy: false });
    }
  },
  openNickname() {
    const account = store.accountId();
    if (!account || this.data.signingOut || store.isSystemAdmin()) return;
    this.nicknameAccount = account;
    this.setData({ nicknamePanelOpen: true, nicknameDraft: store.read().profile.name, nicknameError: '' });
    this.getTabBar()?.setData({ hidden: true });
  },
  closeNickname() {
    if (!this.data.nicknamePanelOpen) return;
    this.nicknameAccount = '';
    this.setData({ nicknamePanelOpen: false, nicknameDraft: '', nicknameError: '', keyboardHeight: 0 });
    this.getTabBar()?.setData({ hidden: false });
    wx.hideKeyboard();
  },
  stopScroll() {},
  updateNickname(event) { this.setData({ nicknameDraft: event.detail.value, nicknameError: '' }); },
  updateKeyboardHeight(event) {
    if (this.data.nicknamePanelOpen) this.setData({ keyboardHeight: event.detail.height });
  },
  saveNickname() {
    if (!this.data.nicknamePanelOpen || store.accountId() !== this.nicknameAccount || store.isSystemAdmin()) return;
    const name = this.data.nicknameDraft.trim();
    if (name.length < 2 || name.length > 20) {
      this.setData({ nicknameError: '昵称需为 2–20 个字符' });
      return;
    }
    if (name !== store.read().profile.name && !this.saveProfilePatch({ name })) return;
    this.closeNickname();
  },
  saveProfilePatch(changes) {
    const profile = { ...store.read().profile, ...changes };
    try { this.setData({ profile: displayProfile(store.write({ profile }).profile) }); }
    catch { return false; }
    return true;
  },
  async signOut() {
    if (this.data.signingOut) return;
    this.setData({ signingOut: true });
    try {
      const confirmed = await new Promise(resolve => wx.showModal({
        title: '退出登录？', content: '未同步的数据会保留在本机，下次登录同一账号后继续同步。',
        confirmText: '退出',
        success: result => resolve(result.confirm),
        fail: () => resolve(false)
      }));
      if (!confirmed) return;
      await withLoading('正在退出登录', () => store.disconnectCloud());
    } catch (error) {
      if (store.read().loggedIn) {
        showError('暂时无法退出登录，请重试', this);
        return;
      }
    } finally {
      this.setData({ signingOut: false });
    }
    getApp().globalData.loginAction = null;
    const pages = getCurrentPages();
    if (pages[pages.length - 1]?.route === 'pages/profile/index') this.refreshProfile();
    else wx.switchTab({ url: '/pages/profile/index' });
  },
  author() { nav.requireLogin(() => nav.go('social', { mode: 'author', id: 'me' })); },
  openFeedback() { nav.requireLogin(() => this.selectComponent('#feedback-panel')?.open()); },
  feedbackOpened() { this.getTabBar()?.setData({ hidden: true }); },
  feedbackDismissed() {
    if (!this.data.nicknamePanelOpen) this.getTabBar()?.setData({ hidden: false });
  },
  open(event) {
    const { path, mode } = event.currentTarget.dataset;
    nav.requireLogin(() => nav.go(path, { mode }));
  }
});
