const { themedPage, selectTheme } = require('../../utils/theme');
const { showError, clearError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const media = require('../../utils/media');
const cloud = require('../../utils/cloud');
const { withLoading, clearLoading } = require('../../utils/loading');
const { reasons, recordReport } = require('../../utils/reports');

const titles = {
  login: '登录', settings: '设置与隐私',
  privacy: '私信接收设置', security: '账号与安全', report: '举报与说明', blocks: '拉黑名单', profile: '编辑资料'
};
const privacyOptions = [
  { name: '所有人', hint: '允许同好从创作者主页发起交流' },
  { name: '仅我关注的人', hint: '只接收你已关注用户的私信' },
  { name: '关闭私信', hint: '保留已有对话，暂时停止新私信' }
];
const authTitles = {
  login: '登录', signup: '创建账号', recover: '找回账号或密码',
  reset: '设置新密码', change: '修改密码', rename: '修改账号', rebind: '换绑微信',
  code: '更新恢复码', saveCode: '保存恢复码'
};
const validUsername = /^(?!\d{11}$)[a-zA-Z0-9_]{3,24}$/;
const phoneUsername = /^(?:1\d{10}|\+[1-9]\d{3,14})$/;
const passwordVerification = ['change', 'rename', 'rebind', 'code'];
const accountInput = ['login', 'signup', 'rename'];
const passwordInput = ['login', 'signup', 'reset', 'change'];
const passwordFields = ['currentPassword', 'password', 'confirmPassword'];
const authActions = {
  login: 'accountLogin', signup: 'accountCreate', recover: 'accountRecover',
  reset: 'accountReset', change: 'accountChangePassword', code: 'accountRotateRecovery',
  rename: 'accountChangeUsername', rebind: 'accountRebindWechat'
};
const authLoading = {
  login: '正在登录', signup: '正在创建账号', recover: '正在找回账号',
  reset: '正在重置密码', change: '正在修改密码', code: '正在更新恢复码', rename: '正在修改账号', rebind: '正在换绑微信'
};

themedPage({
  data: {
    mode: 'settings', title: '', allowed: false, loggedIn: false,
    privacyOptions, profile: {}, feedback: '', reasons, reason: reasons[0],
    loggingIn: false, fillingPhone: false, hasPassword: false, accountName: '', securityReady: false, securityError: false,
    authScreen: 'login', authTitle: '登录', authUsername: '', recoveryMethod: 'wechat',
    recoveryInput: '', recoveryName: '', recoveryCode: '', password: '', currentPassword: '',
    confirmPassword: '', agreed: false, visiblePasswords: {}
  },
  onLoad(options) {
    if (options.mode === 'age') {
      wx.switchTab({ url: '/pages/home/index' });
      return;
    }
    const mode = titles[options.mode] ? options.mode : 'settings';
    this.openFeedbackOnReady = options.mode === 'help';
    this.setData({ allowed: true, mode, title: titles[mode], target: options.target || '' });
    this.refresh();
    if (mode === 'login') {
      this.destinationAfterLogin = nav.loginDestination(options.next);
      this.showAuth(options.screen || 'login', options.from === 'security');
    }
  },
  onReady() { if (this.openFeedbackOnReady) this.openFeedback(); },
  onShow() {
    if (!this.data.allowed) return;
    this.refresh();
    if (this.data.mode === 'security' && store.accountId()) this.loadSecurity();
    if (this.data.mode === 'blocks' && store.accountId()) this.loadBlocks();
  },
  onHide() {
    clearLoading(this);
    if (Object.keys(this.data.visiblePasswords).length) this.setData({ visiblePasswords: {} });
  },
  onUnload() {
    clearLoading(this);
    if (this.data.mode === 'login' && !store.read().loggedIn) getApp().globalData.loginAction = null;
  },
  refresh() {
    const state = store.read();
    this.setData({
      loggedIn: state.loggedIn, restoringAccount: getApp().globalData.restoringAccount, privacy: state.privacy,
      profile: state.profile, systemAdmin: store.isSystemAdmin(), blocks: state.blocks.map(id => this.blockProfiles?.[id] || {
        id, name: '用户 ' + id.slice(0, 5), avatar: '用'
      })
    });
  },
  toggleTheme() {
    try { selectTheme(this, this.data.theme.mode === 'dark' ? 'light' : 'dark'); }
    catch { showError('暂时无法保存外观设置，请重试', this); }
  },
  async loadBlocks() {
    if (this.readingBlocks) return;
    const account = store.accountId();
    this.readingBlocks = true;
    this.setData({ loadingBlocks: !this.blockProfiles });
    try {
      await store.flushCloud();
      const { profiles } = await cloud.call('listBlocks');
      if (account !== store.accountId()) return;
      this.blockProfiles = Object.fromEntries(profiles.map(profile => [profile.id, profile]));
      this.refresh();
    } catch (error) {
      showError(error.message || '暂时无法加载用户资料', this);
    } finally {
      this.readingBlocks = false;
      this.setData({ loadingBlocks: false });
    }
  },
  showAuth(screen, fromSecurity = this.data.fromSecurity) {
    clearError(this);
    const canOpenDirectly = ['login', 'signup', 'recover'].includes(screen) || (store.accountId() && passwordVerification.includes(screen));
    const authScreen = canOpenDirectly ? screen : 'login';
    this.pendingSession = '';
    this.setData({
      authScreen, authTitle: authTitles[authScreen], fromSecurity, verifyCurrentPassword: passwordVerification.includes(authScreen),
      showAccountInput: accountInput.includes(authScreen), showPasswordInput: passwordInput.includes(authScreen),
      authUsername: screen === 'rename' ? '' : this.data.authUsername, password: '', currentPassword: '', visiblePasswords: {},
      confirmPassword: '', recoveryInput: '', recoveryName: '', recoveryCode: '', recoveryMethod: 'wechat',
      agreed: false
    });
  },
  openAuth(event) {
    const { screen } = event.currentTarget.dataset;
    if (this.data.mode !== 'login') return nav.go('account', { mode: 'login', screen, from: 'security' });
    if (!this.data.loggingIn && !this.data.fillingPhone) this.showAuth(screen);
  },
  authField(event) {
    clearError(this);
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },
  togglePasswordVisibility(event) {
    const { field } = event.currentTarget.dataset;
    if (this.data.loggingIn || !passwordFields.includes(field)) return;
    this.setData({ [`visiblePasswords.${field}`]: !this.data.visiblePasswords[field] });
  },
  openWechatBinding() {
    if (this.data.canRecoverWithCurrentWechat) {
      wx.showModal({
        title: '换绑微信', content: '请在要绑定的微信中打开小程序，用当前账号和密码登录，再进入「账号与安全」换绑。',
        showCancel: false
      });
      return;
    }
    nav.go('account', { mode: 'login', screen: 'rebind', from: 'security' });
  },
  async fillWechatPhone(event) {
    if (this.data.loggingIn || this.data.fillingPhone) return;
    const { code } = event.detail || {};
    if (!code) {
      showError('未能获取微信手机号，可以重试或手动输入账号', this);
      return;
    }
    clearError(this);
    this.setData({ fillingPhone: true });
    try {
      const { username } = await withLoading('正在获取手机号', () =>
        cloud.call('accountWechatPhone', { code }, { session: '' }));
      if (typeof username !== 'string' || !phoneUsername.test(username)) {
        throw new Error('未能获取有效手机号，请重新授权');
      }
      this.setData({ authUsername: username });
    } catch (error) {
      const manualInput = this.data.authScreen === 'signup' ? '请手动填写自定义账号' : '请手动输入账号或手机号';
      const authError = error.message === '未知的云端操作'
        ? `快速填写暂不可用，${manualInput}`
        : error.message || '暂时无法获取微信手机号，请重试';
      showError(authError, this);
    } finally {
      this.setData({ fillingPhone: false });
    }
  },
  agreeRegistration() { this.setData({ agreed: !this.data.agreed }); },
  showTerms() {
    wx.showModal({
      title: '调酒实验室使用条款',
      content: '本服务面向年满 18 周岁的用户。请分享有权发布的内容并尊重他人。账号用于保存你的配方、收藏和制作记录。请妥善保管密码与恢复码。',
      showCancel: false
    });
  },
  showPrivacy() {
    if (typeof wx.openPrivacyContract === 'function') wx.openPrivacyContract({
      fail: () => showError('暂时无法打开隐私保护指引，请稍后重试', this)
    });
  },
  chooseRecovery(event) {
    if (this.data.loggingIn) return;
    clearError(this);
    this.setData({ recoveryMethod: event.currentTarget.dataset.method, recoveryInput: '', recoveryName: '' });
  },
  prepareReset() {
    if (!this.data.recoveryName || this.data.loggingIn) return;
    clearError(this);
    this.setData({ authScreen: 'reset', authTitle: authTitles.reset, showPasswordInput: true });
  },
  backToLogin() {
    const name = this.data.recoveryName;
    this.showAuth('login');
    this.setData({ authUsername: name });
  },
  copyRecovery() {
    if (this.data.recoveryCode) wx.setClipboardData({ data: this.data.recoveryCode });
  },
  async submitAuth() {
    if (this.data.loggingIn || this.data.fillingPhone) return;
    const { authScreen, authUsername, password, currentPassword, confirmPassword, agreed,
      recoveryMethod, recoveryInput, recoveryName } = this.data;
    const action = authActions[authScreen];
    if (!action) return;
    const name = authUsername.trim();
    if (accountInput.includes(authScreen) && !validUsername.test(name) && !phoneUsername.test(name)) {
      return showError('请输入手机号，或 3–24 位字母、数字、下划线组成的账号', this);
    }
    if (passwordInput.includes(authScreen) && (password.length < 8 || password.length > 64)) {
      return showError('密码需为 8–64 个字符', this);
    }
    if (['signup', 'reset', 'change'].includes(authScreen) && password !== confirmPassword) {
      return showError('两次密码输入不一致', this);
    }
    if (authScreen === 'signup' && !agreed) {
      return showError('请先阅读并同意使用条款和隐私保护指引', this);
    }
    if (passwordVerification.includes(authScreen) && !currentPassword) {
      return showError('请输入当前密码', this);
    }
    const recovering = ['recover', 'reset'].includes(authScreen);
    if (recovering && recoveryMethod === 'code' && !recoveryInput.trim()) {
      return showError('请输入保存的恢复码', this);
    }
    const params = {};
    if (accountInput.includes(authScreen)) params.username = name;
    if (passwordInput.includes(authScreen)) params.password = password;
    if (authScreen === 'reset') params.username = recoveryName;
    if (authScreen === 'signup') params.agreed = agreed;
    if (recovering) Object.assign(params, { method: recoveryMethod, recoveryCode: recoveryInput });
    if (passwordVerification.includes(authScreen)) params.currentPassword = currentPassword;
    if (authScreen === 'rebind') {
      if (this.confirmingBinding) return;
      this.confirmingBinding = true;
      try {
        const confirmed = await new Promise(resolve => wx.showModal({
          title: '换绑到当前微信？',
          content: '换绑后，原微信将无法快捷登录或找回此账号，其他设备需要重新登录。',
          confirmText: '确认换绑', success: result => resolve(result.confirm), fail: () => resolve(false)
        }));
        if (!confirmed) return;
        params.confirmed = true;
      } finally { this.confirmingBinding = false; }
    }
    await this.runAuth(authLoading[authScreen], async () => {
      if (authScreen !== 'recover' && store.accountId()) await store.flushCloud();
      const result = await cloud.call(action, params);
      if (authScreen === 'recover') {
        this.setData({ recoveryName: result.username });
        return;
      }
      if (result.recoveryCode) {
        this.pendingSession = result.session || '';
        this.setData({
          authScreen: 'saveCode', authTitle: authTitles.saveCode, accountName: result.username,
          recoveryCode: result.recoveryCode, recoveryInput: '', password: '', currentPassword: '', confirmPassword: '', visiblePasswords: {}
        });
        return;
      }
      if (result.session) await store.connectCloud(result.session);
      if (this.data.fromSecurity) wx.showToast({ title: authScreen === 'rebind' ? '换绑成功' : '已保存', icon: 'success' });
      await this.finishSignIn();
    });
  },
  async runAuth(title, task) {
    if (this.data.loggingIn || this.data.fillingPhone) return;
    clearError(this);
    this.setData({ loggingIn: true });
    try { await withLoading(title, task); }
    catch (error) { showError(error.message || '暂时无法完成，请重试', this); }
    finally { this.setData({ loggingIn: false }); }
  },
  continueAfterCode() {
    return this.runAuth('正在登录', async () => {
      if (this.pendingSession) await store.connectCloud(this.pendingSession);
      this.pendingSession = '';
      await this.finishSignIn();
    });
  },
  signIn() {
    return this.runAuth('正在登录', async () => {
      if (store.accountId()) await store.flushCloud();
      const result = await cloud.call('accountWechat');
      await store.connectCloud(result.session);
      await this.finishSignIn();
    });
  },
  async finishSignIn() {
    const pages = getCurrentPages();
    if (pages[pages.length - 1] !== this) return;

    const previous = pages[pages.length - 2];
    const data = getApp().globalData;
    if (this.destinationAfterLogin) {
      data.loginAction = null;
      await new Promise((resolve, reject) => wx.redirectTo({
        url: this.destinationAfterLogin,
        success: resolve,
        fail: () => reject(new Error('已登录，但暂时无法打开页面，请重试'))
      }));
      return;
    }
    const action = data.loginAction;
    const url = '/pages/profile/index';
    const returned = await new Promise((resolve, reject) => {
      const openProfile = () => wx.reLaunch({
        url,
        success: () => resolve(false),
        fail: () => reject(new Error('已登录，但暂时无法打开页面，请重试'))
      });
      if (previous) {
        wx.navigateBack({ success: () => resolve(true), fail: openProfile });
      } else {
        wx.switchTab({ url, success: () => resolve(false), fail: openProfile });
      }
    });
    data.loginAction = null;
    const current = getCurrentPages();
    if (returned && current[current.length - 1] === previous) action?.();
  },
  async loadSecurity() {
    if (this.data.loadingSecurity) return;
    const account = store.accountId();
    this.setData({ loadingSecurity: true, securityError: false });
    try {
      const result = await cloud.call('security');
      if (account !== store.accountId()) return;
      this.setData({ accountName: result.username, hasPassword: result.hasPassword, wechatBindingLabel: result.wechatBindingLabel,
        canRecoverWithCurrentWechat: result.canRecoverWithCurrentWechat, securityReady: true, securityError: false });
    } catch (error) {
      if (account !== store.accountId()) { this.refresh(); return; }
      this.setData({ securityReady: false, securityError: true });
      showError('暂时无法获取账号信息', this);
    } finally { this.setData({ loadingSecurity: false }); }
  },
  open(event) { nav.go('account', { mode: event.currentTarget.dataset.mode }); },
  openFeedback() { this.selectComponent('#feedback-panel')?.open(); },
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
  profileField(event) {
    const { field } = event.currentTarget.dataset;
    if (field === 'name' && store.isSystemAdmin()) return;
    this.setData({ ['profile.' + field]: event.detail.value });
  },
  avatar() { media.chooseImage(avatar => this.setData({ 'profile.avatar': avatar })); },
  async saveProfile() {
    const account = store.accountId();
    if (!account || this.data.savingProfile) return;
    const profile = { ...this.data.profile, name: this.data.profile.name.trim(), bio: this.data.profile.bio.trim() };
    if (profile.name.length < 2) return showError('昵称至少 2 个字', this);
    try { store.write({ profile }); }
    catch { return; }
    this.setData({ savingProfile: true });
    try {
      await store.flushCloud();
      const pages = getCurrentPages();
      if (store.accountId() === account && pages[pages.length - 1] === this) wx.navigateBack();
    } catch {
      showError('资料已保存在本机，暂时无法同步到云端', this);
    } finally { this.setData({ savingProfile: false }); }
  },
  reason(event) { this.setData({ reason: event.currentTarget.dataset.reason }); },
  saveReport() {
    const text = this.data.feedback.trim();
    if (!text) return showError('请填写遇到的问题', this);
    nav.requireLogin(() => {
      try { recordReport({ text, reason: this.data.reason, target: this.data.target }); }
      catch { return; }
      this.setData({ feedback: '' });
      wx.showToast({ title: '已记录，将同步到云端', icon: 'none' });
    });
  }
});
