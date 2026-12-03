const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');
const media = require('../../utils/media');
const cloud = require('../../utils/cloud');

const titles = {
  age: '成年确认', login: '登录调酒实验室', phone: '手机号验证', settings: '设置与隐私',
  privacy: '私信接收设置', security: '账号与安全', help: '帮助与反馈', report: '举报与说明', blocks: '拉黑名单', profile: '编辑资料'
};
const privacyOptions = [
  { name: '所有人', hint: '允许同好从创作者主页发起交流' },
  { name: '仅我关注的人', hint: '只接收你已关注用户的私信' },
  { name: '关闭私信', hint: '保留已有对话，暂时停止新私信' }
];

Page({
  data: {
    mode: 'age', title: '', allowed: false, loggedIn: false, consent: false, ageDenied: false,
    privacyOptions, profile: {}, feedback: '', reasons: ['使用问题', '内容问题', '骚扰或广告', '其他'],
    reason: '使用问题', loggingIn: false, maskedPhone: ''
  },
  onLoad(options) {
    const mode = options.mode || 'settings';
    if (mode !== 'age' && !nav.admit(this, options)) return;
    this.setData({ allowed: true, mode, title: titles[mode], target: options.target || '' });
    this.refresh();
  },
  onShow() {
    if (!this.data.allowed) return;
    this.refresh();
    if (['security', 'phone'].includes(this.data.mode) && store.accountId()) this.loadSecurity();
  },
  onUnload() {
    if (this.data.mode === 'login' || (this.data.mode === 'phone' && getCurrentPages().length <= 1)) {
      if (!store.read().loggedIn) getApp().globalData.loginAction = null;
    }
  },
  refresh() {
    const state = store.read();
    this.setData({
      ageDenied: state.age === 'underage', loggedIn: state.loggedIn, privacy: state.privacy,
      profile: state.profile, blocks: state.blocks.map(id => catalog.authorFor(id, state.profile)), reports: state.reports
    });
  },
  toggleConsent() { this.setData({ consent: !this.data.consent }); },
  allowAge() {
    if (!this.data.consent || this.data.ageDenied) return;
    store.write({ age: 'adult' });
    const data = getApp().globalData;
    const path = data.pendingPath || '/pages/home/index';
    data.pendingPath = '';
    wx.reLaunch({ url: path });
  },
  denyAge() {
    store.write({ age: 'underage' });
    this.setData({ ageDenied: true });
  },
  async signIn() {
    if (this.data.loggingIn) return;
    this.setData({ loggingIn: true });
    try { await store.connectCloud(); }
    catch (error) {
      this.setData({ loggingIn: false });
      wx.showToast({ title: error.message || '登录失败，请重试', icon: 'none' });
      return;
    }
    const data = getApp().globalData;
    const action = data.loginAction;
    data.loginAction = null;
    const pages = getCurrentPages();
    const delta = this.data.mode === 'phone' && pages[pages.length - 2]?.data.mode === 'login' ? 2 : 1;
    if (pages.length <= delta) return wx.switchTab({ url: '/pages/profile/index' });
    wx.navigateBack({ delta, success: () => { if (action) action(); } });
  },
  async loadSecurity() {
    try {
      const result = await cloud.call('security');
      this.setData({ maskedPhone: result.maskedPhone });
    } catch (error) { wx.showToast({ title: '暂时无法获取账号信息', icon: 'none' }); }
  },
  async bindPhone(event) {
    if (!event.detail.code) return;
    try {
      const result = await cloud.call('bindPhone', { code: event.detail.code });
      this.setData({ maskedPhone: result.maskedPhone });
      wx.showToast({ title: '手机号已验证', icon: 'success' });
    } catch (error) { wx.showToast({ title: error.message || '手机号验证失败', icon: 'none' }); }
  },
  open(event) { nav.go('account', { mode: event.currentTarget.dataset.mode }); },
  selectPrivacy(event) {
    const { name } = event.currentTarget.dataset;
    nav.requireLogin(() => {
      store.write({ privacy: name });
      this.refresh();
    });
  },
  restore(event) {
    if (!this.data.loggedIn) return;
    store.toggle('blocks', event.currentTarget.dataset.id);
    this.refresh();
  },
  field(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },
  profileField(event) { this.setData({ ['profile.' + event.currentTarget.dataset.field]: event.detail.value }); },
  avatar() { media.chooseImage(avatar => this.setData({ 'profile.avatar': avatar })); },
  saveProfile() {
    if (!this.data.loggedIn) return;
    const profile = { ...this.data.profile, name: this.data.profile.name.trim(), bio: this.data.profile.bio.trim() };
    if (profile.name.length < 2) return wx.showToast({ title: '昵称至少 2 个字', icon: 'none' });
    store.write({ profile });
    wx.navigateBack();
  },
  reason(event) { this.setData({ reason: event.currentTarget.dataset.reason }); },
  saveReport() {
    const text = this.data.feedback.trim();
    if (!text) return wx.showToast({ title: '请填写遇到的问题', icon: 'none' });
    nav.requireLogin(() => {
      store.write({ reports: [{ id: store.id(), text, reason: this.data.reason, target: this.data.target, created: nav.dateLabel(Date.now()) }, ...store.read().reports] });
      this.setData({ feedback: '' });
      this.refresh();
      wx.showToast({ title: '已记录，将同步到云端', icon: 'none' });
    });
  },
  signOut() {
    wx.showModal({
      title: '退出当前账号？', content: '同步完成后会退出账号并清除本机个人缓存。',
      confirmText: '退出',
      success: async result => {
        if (!result.confirm) return;
        try {
          await store.disconnectCloud();
        } catch (error) {
          wx.showToast({ title: '还有数据待同步，请稍后重试', icon: 'none' });
          return;
        }
        getApp().globalData.loginAction = null;
        wx.switchTab({ url: '/pages/profile/index' });
      }
    });
  }
});
