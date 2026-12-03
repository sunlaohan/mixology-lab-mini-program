const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const media = require('../../utils/media');
const { withLoading, clearLoading } = require('../../utils/loading');

const displayProfile = profile => ({ ...profile, initial: Array.from(profile.name)[0] });

Page({
  data: {
    allowed: false, loggedIn: false, signingOut: false, profile: {}, counts: '', avatarBusy: false,
    nicknamePanelOpen: false, nicknameDraft: '', nicknameError: '', keyboardHeight: 0
  },
  onShow() { this.refreshProfile(); },
  onHide() { this.closeNickname(); clearLoading(this); },
  onUnload() { clearLoading(this); },
  refreshProfile() {
    if (!nav.showTab(this, 'profile')) return;
    const state = store.read();
    this.setData({
      allowed: true, loggedIn: state.loggedIn, moderator: store.isModerator(), profile: displayProfile(state.profile),
      counts: `${state.published.filter(item => item.visibility !== 'hidden').length} 份配方 · ${state.follows.length} 位关注`
    });
    if (state.loggedIn) store.refreshModerator().then(moderator => this.setData({ moderator })).catch(() => {});
  },
  login() { nav.requireLogin(() => {}); },
  async changeAvatar() {
    const account = store.accountId();
    if (!account || this.data.avatarBusy || this.data.signingOut) return;
    this.setData({ avatarBusy: true });
    try {
      const avatar = await media.chooseImage(undefined, { sizeType: ['compressed'] });
      if (avatar && store.accountId() === account) this.saveProfilePatch({ avatar });
    } finally {
      this.setData({ avatarBusy: false });
    }
  },
  openNickname() {
    const account = store.accountId();
    if (!account || this.data.signingOut) return;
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
    if (!this.data.nicknamePanelOpen || store.accountId() !== this.nicknameAccount) return;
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
    try { store.write({ profile }); }
    catch { return false; }
    this.setData({ profile: displayProfile(profile) });
    return true;
  },
  async signOut() {
    if (this.data.signingOut) return;
    this.setData({ signingOut: true });
    try {
      const confirmed = await new Promise(resolve => wx.showModal({
        title: '退出登录？', content: '同步完成后会退出账号并清除本机个人缓存。',
        confirmText: '退出',
        success: result => resolve(result.confirm),
        fail: () => resolve(false)
      }));
      if (!confirmed) return;
      await withLoading('正在退出登录', () => store.disconnectCloud());
    } catch (error) {
      showError('还有数据待同步，请稍后重试', this);
      return;
    } finally {
      this.setData({ signingOut: false });
    }
    getApp().globalData.loginAction = null;
    const pages = getCurrentPages();
    if (pages[pages.length - 1]?.route === 'pages/profile/index') this.refreshProfile();
    else wx.switchTab({ url: '/pages/profile/index' });
  },
  author() { nav.requireLogin(() => nav.go('social', { mode: 'author', id: 'me' })); },
  open(event) {
    const { path, mode } = event.currentTarget.dataset;
    const open = () => nav.go(path, { mode });
    if (path === 'library' || path === 'admin') nav.requireLogin(open);
    else open();
  }
});
