const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const catalog = require('../../utils/catalog');
const store = require('../../utils/store');
const cloud = require('../../utils/cloud');
const messageView = require('../../utils/message-view');
const { navigationFrame } = require('../../utils/layout');
const { withLoading, clearLoading } = require('../../utils/loading');

const titles = { author: '创作者主页', comments: '交流与心得', chat: '对话', 'chat-settings': '对话设置', notice: '通知详情', notices: '系统公告' };
const loadingTitles = { author: '正在加载主页', comments: '正在加载心得', chat: '正在加载对话', 'chat-settings': '正在加载对话设置', notice: '正在加载通知', notices: '正在加载通知' };

Page({
  data: { allowed: false, mode: '', title: '', id: '', input: '', items: [], author: null, recipe: null, notice: null, submitting: false, noticeItems: [], noticeTab: 'activity', hasNoticeItems: false, hasMessages: false },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    const { viewport, top, height } = navigationFrame();
    this.initialReply = options.reply;
    this.setData({ allowed: true, mode: options.mode, id: options.id, title: titles[options.mode] || '调酒实验室',
      noticeGroup: options.group, paneHeight: viewport - top - height });
  },
  onShow() {
    if (!this.data.allowed) return;
    if (this.loaded) this.refresh();
    else this.loadContent();
    if (this.data.mode === 'chat') this.timer = setInterval(() => this.refresh(), 8000);
  },
  onHide() { this.stop(); },
  onUnload() { this.stop(); },
  stop() { clearLoading(this); clearInterval(this.timer); },
  async loadContent() {
    if (this.refreshing) return;
    this.setData({ loadingContent: true });
    try {
      await withLoading(loadingTitles[this.data.mode] || '正在加载', () => this.refresh(), { mask: false });
    } finally { this.setData({ loadingContent: false }); }
  },
  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      const { mode, id } = this.data;
      const state = store.read();
      if (mode === 'author') {
        const self = id === 'me';
        if (id === 'official') {
          this.setData({ author: catalog.authorFor(id, state.profile), items: store.recipes().filter(item => item.author === id).map(item => catalog.decorate(item, state.profile)) });
        } else {
          const result = await cloud.call('author', { id: self ? store.accountId() : id });
          this.setData({ author: self ? { ...result.creator, id: 'me' } : result.creator, followed: state.follows.includes(id), items: result.recipes.map(item => catalog.decorate(item, state.profile)), selfFollowing: state.follows.length });
        }
      }
      if (mode === 'comments') {
        const [recipe, { items }] = await Promise.all([store.fetchRecipe(id), cloud.call('comments', { id })]);
        const roots = items.filter(item => !item.reply).map(item => ({ ...item, replies: items.filter(reply => reply.reply?.id === item.id) }));
        const target = items.find(item => item.id === this.initialReply);
        const parent = target && roots.find(item => item.id === (target.reply?.id || target.id) && item.status === 'approved');
        this.initialReply = '';
        this.setData({ recipe, items: roots, ...(parent ? { replyTo: { id: parent.id, name: parent.name }, focus: true } : {}) });
      }
      if (mode === 'notices') {
        await store.refreshNotices();
        this.readNoticeList();
      }
      if (mode === 'notice') {
        let notice = state.loggedIn ? store.notices().find(item => item.id === id) : null;
        if (notice?.messageType === 'system-message') {
          const result = await cloud.call('systemNoticeDetail', { id });
          notice = { ...notice, ...result.notice };
        }
        if (notice && !state.noticesRead.includes(id)) store.toggle('noticesRead', id);
        const recipe = notice?.recipeId ? await store.fetchRecipe(notice.recipeId) : null;
        this.setData({ notice, recipe });
      }
      if ((mode === 'chat' || mode === 'chat-settings') && state.loggedIn) {
        const result = await cloud.call('chat', { id });
        const items = messageView.visibleMessages(id, result.items);
        this.setData({ author: result.creator, isAvailable: true, items, hasMessages: items.length > 0, firstMessageTime: items[0]?.time || '',
          selfAvatar: state.profile.avatar, selfInitial: state.profile.name?.[0], muted: state.mutedThreads.includes(id),
          ...(mode === 'chat' ? { title: result.creator.name } : {}) });
        const reads = store.read().chatReads;
        if (mode === 'chat' && result.seenThrough > (reads[id] || 0)) store.write({ chatReads: { ...reads, [id]: result.seenThrough } });
      }
      this.loaded = true;
      this.setData({ loadError: false });
    } catch (error) {
      if (!this.loaded || this.data.loadingContent) showError(error.message || '暂时无法加载内容，请重试', this);
      this.setData({ loadError: true });
    } finally { this.refreshing = false; }
  },
  follow() {
    nav.requireLogin(async () => {
      try {
        await withLoading('正在更新关注', async () => {
          await store.relation('follow', this.data.id);
          await this.refresh();
        });
      }
      catch (error) { showError(error.message || '操作失败', this); }
    });
  },
  profileEdit() { nav.go('account', { mode: 'profile' }); },
  readNoticeList() {
    const state = store.read();
    const group = this.data.noticeGroup === 'system' ? 'system' : this.data.noticeTab;
    const notices = messageView.noticeGroups(store.notices(), state.noticesRead)[group] || [];
    const { likes } = messageView.preferences();
    this.setData({ hasNoticeItems: notices.length > 0, noticeItems: notices.map(item => ({
      ...item, recipe: item.recipeId ? store.recipeById(item.recipeId) : null,
      followed: state.follows.includes(item.authorId), liked: likes.includes(item.id)
    })) });
  },
  noticeTab(event) { this.setData({ noticeTab: event.currentTarget.dataset.tab }); this.readNoticeList(); },
  openNotice(event) { nav.go('social', { mode: 'notice', id: event.currentTarget.dataset.id }); },
  noticeAuthor(event) { nav.go('social', { mode: 'author', id: event.currentTarget.dataset.id }); },
  noticeReply(event) {
    const { recipe, id, comment } = event.currentTarget.dataset;
    if (!store.read().noticesRead.includes(id)) store.toggle('noticesRead', id);
    nav.go('social', { mode: 'comments', id: recipe, ...(comment ? { reply: comment } : {}) });
  },
  async noticeLike(event) {
    const { id, comment } = event.currentTarget.dataset;
    if (comment) {
      const enabled = !messageView.preferences().likes.includes(id);
      try { await cloud.call('commentReaction', { id: comment, enabled }); }
      catch (error) {
        if (error.message !== '未知的云端操作') return showError(error.message || '操作失败', this);
      }
    }
    messageView.toggleReaction(id);
    if (!store.read().noticesRead.includes(id)) store.toggle('noticesRead', id);
    this.readNoticeList();
  },
  async noticeFollow(event) {
    const { author, id } = event.currentTarget.dataset;
    if (!store.read().noticesRead.includes(id)) store.toggle('noticesRead', id);
    if (store.read().follows.includes(author)) return nav.go('social', { mode: 'chat', id: author });
    try {
      await withLoading('正在回关', () => store.relation('follow', author));
      this.readNoticeList();
    }
    catch (error) { showError(error.message || '回关失败', this); }
  },
  authorLink() { nav.go('social', { mode: 'author', id: this.data.id }); },
  chat() { nav.requireLogin(() => nav.go('social', { mode: 'chat', id: this.data.id })); },
  chatSettings() { nav.go('social', { mode: 'chat-settings', id: this.data.id }); },
  notifyTarget() {
    const { notice, recipe } = this.data;
    if (notice.authorId && !store.read().blocks.includes(notice.authorId)) return nav.go('social', { mode: 'author', id: notice.authorId });
    if (notice.category === '社区互动' && recipe) return nav.go('social', { mode: 'comments', id: recipe.id });
    if (recipe) return nav.recipe(recipe.id);
    if (notice.category === '系统' && !notice.messageType) return nav.go('library', { mode: 'manage', tab: 'drafts' });
    showError('目标内容暂不可访问', this);
  },
  open(event) { nav.recipe(event.currentTarget.dataset.id); },
  input(event) { this.setData({ input: event.detail.value }); },
  reply(event) {
    const { id, name } = event.currentTarget.dataset;
    nav.requireLogin(() => this.setData({ replyTo: { id, name }, focus: true }));
  },
  clearReply() { this.setData({ replyTo: null, focus: false }); },
  openMessageMenu(event) {
    const item = this.data.items.find(entry => entry.id === event.currentTarget.dataset.id);
    if (!item) return;
    const { windowWidth, windowHeight, statusBarHeight } = wx.getWindowInfo();
    const point = event.changedTouches?.[0] || event.touches?.[0] || event.detail;
    const halfMenu = Math.round(windowWidth * .27);
    const left = Math.max(halfMenu + 8, Math.min(windowWidth - halfMenu - 8, point?.clientX || windowWidth / 2));
    const top = Math.max((statusBarHeight || 20) + 55, Math.min(windowHeight - 100, (point?.clientY || windowHeight * .48) - 70));
    this.setData({ selectedMessage: item, messageMenuLeft: left, messageMenuTop: top });
  },
  closeMessageMenu() { this.setData({ selectedMessage: null }); },
  copyMessage() {
    const item = this.data.selectedMessage;
    if (!item) return;
    wx.setClipboardData({ data: item.text || '' });
    this.closeMessageMenu();
  },
  replyMessage() {
    const item = this.data.selectedMessage;
    if (!item) return;
    this.setData({ replyTo: { id: item.id, name: item.own ? '我' : this.data.author.name, text: item.text }, focus: true });
    this.closeMessageMenu();
  },
  deleteMessage() {
    if (this.data.selectedMessage) this.setData({ removingMessage: this.data.selectedMessage, selectedMessage: null });
  },
  cancelMessageDelete() { this.setData({ removingMessage: null }); },
  confirmMessageDelete() {
    const id = this.data.removingMessage?.id;
    if (!id) return;
    messageView.removeMessage(this.data.id, id);
    const items = this.data.items.filter(item => item.id !== id);
    this.setData({ items, hasMessages: items.length > 0, firstMessageTime: items[0]?.time || '', removingMessage: null });
  },
  onShareAppMessage() {
    const message = this.data.selectedMessage;
    this.closeMessageMenu();
    return message?.recipeId
      ? { title: store.recipeById(message.recipeId)?.name || '调酒实验室配方', path: '/pages/recipe/index?id=' + encodeURIComponent(message.recipeId) }
      : { title: message?.text?.slice(0, 44) || '调酒实验室', path: '/pages/home/index' };
  },
  submit() {
    const text = this.data.input.trim();
    if (this.data.submitting) return;
    if (!text) return showError(this.data.mode === 'chat' ? '请输入消息内容' : '请填写制作心得', this);
    nav.requireLogin(async () => {
      if (this.data.submitting) return;
      const { mode, id, replyTo } = this.data;
      this.setData({ submitting: true });
      const requestId = this.pendingMessage?.text === text ? this.pendingMessage.id : store.id();
      this.pendingMessage = { text, id: requestId };
      try {
        const { result, previous } = await withLoading(mode === 'chat' ? '正在发送消息' : '正在提交心得', async () => {
          const result = await cloud.call(mode === 'chat' ? 'send' : 'submitComment', { id, text, replyId: replyTo?.id || '', requestId });
          if (mode === 'chat') messageView.rememberReply(result.id, replyTo);
          const previous = new Set(this.data.items.map(item => item.id));
          this.pendingMessage = null;
          this.setData({ input: '', replyTo: null, focus: false });
          await this.refresh();
          return { result, previous };
        });
        if (mode === 'chat') {
          if (!result.id && replyTo) {
            const sent = this.data.items.find(item => item.own && item.text === text && !previous.has(item.id));
            if (sent) {
              messageView.rememberReply(sent.id, replyTo);
              this.setData({ items: this.data.items.map(item => item.id === sent.id ? { ...item, reply: replyTo } : item) });
            }
          }
          wx.pageScrollTo({ selector: '#chat-end', duration: 150 });
        }
        else wx.showToast({ title: '评论已提交审核', icon: 'none' });
      } catch (error) { showError(error.message || '发送失败，请重试', this); }
      finally { this.setData({ submitting: false }); }
    });
  },
  remove(event) {
    const { id } = event.currentTarget.dataset;
    wx.showModal({ title: '移除这条评论？', success: async result => {
      if (!result.confirm) return;
      try {
        await withLoading('正在移除心得', async () => {
          await cloud.call('removeComment', { id });
          await this.refresh();
        });
      }
      catch (error) { showError('暂时无法移除', this); }
    } });
  },
  mute() { store.toggle('mutedThreads', this.data.id); this.refresh(); },
  report() { nav.go('account', { mode: 'report', target: this.data.author.name }); },
  block() {
    wx.showModal({
      title: `拉黑${this.data.author.name}？`,
      content: '隐藏这位创作者的配方和对话，可以在设置中解除。',
      confirmText: '拉黑',
      success: async result => {
        if (!result.confirm) return;
        store.toggle('blocks', this.data.id);
        try {
          await withLoading('正在更新设置', () => store.flushCloud());
          wx.switchTab({ url: '/pages/messages/index' });
        }
        catch (error) { showError('设置待同步，请稍后重试', this); }
      }
    });
  }
});
