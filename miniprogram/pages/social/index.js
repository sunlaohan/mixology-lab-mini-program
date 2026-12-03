const nav = require('../../utils/nav');
const catalog = require('../../utils/catalog');
const store = require('../../utils/store');
const cloud = require('../../utils/cloud');

const titles = { author: '创作者主页', comments: '交流与心得', chat: '对话', 'chat-settings': '对话设置', notice: '通知详情' };

Page({
  data: { allowed: false, mode: '', title: '', id: '', input: '', items: [], author: null, recipe: null, notice: null, submitting: false },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    this.setData({ allowed: true, mode: options.mode, id: options.id, title: titles[options.mode] || '调酒实验室' });
  },
  onShow() {
    if (!this.data.allowed) return;
    this.refresh();
    if (this.data.mode === 'chat') this.timer = setInterval(() => this.refresh(), 8000);
  },
  onHide() { this.stop(); },
  onUnload() { this.stop(); },
  stop() { clearInterval(this.timer); },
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
        this.setData({ recipe, items: roots });
      }
      if (mode === 'notice') {
        const notice = state.loggedIn ? store.notices().find(item => item.id === id) : null;
        if (notice && !state.noticesRead.includes(id)) store.toggle('noticesRead', id);
        const recipe = notice?.recipeId ? await store.fetchRecipe(notice.recipeId) : null;
        this.setData({ notice, recipe });
      }
      if ((mode === 'chat' || mode === 'chat-settings') && state.loggedIn) {
        const result = await cloud.call('chat', { id });
        this.setData({ author: result.creator, isAvailable: true, items: result.items, muted: state.mutedThreads.includes(id),
          ...(mode === 'chat' ? { title: `与${result.creator.name}的对话` } : {}) });
        const reads = store.read().chatReads;
        if (mode === 'chat' && result.seenThrough > (reads[id] || 0)) store.write({ chatReads: { ...reads, [id]: result.seenThrough } });
      }
      this.setData({ loadError: '' });
    } catch (error) {
      this.setData({ loadError: error.message || '内容暂时没有加载出来' });
    } finally { this.refreshing = false; }
  },
  follow() {
    nav.requireLogin(async () => {
      try { await store.relation('follow', this.data.id); await this.refresh(); }
      catch (error) { wx.showToast({ title: error.message || '操作失败', icon: 'none' }); }
    });
  },
  profileEdit() { nav.go('account', { mode: 'profile' }); },
  authorLink() { nav.go('social', { mode: 'author', id: this.data.id }); },
  chat() { nav.requireLogin(() => nav.go('social', { mode: 'chat', id: this.data.id })); },
  chatSettings() { nav.go('social', { mode: 'chat-settings', id: this.data.id }); },
  notifyTarget() {
    const { notice, recipe } = this.data;
    if (notice.authorId && !store.read().blocks.includes(notice.authorId)) return nav.go('social', { mode: 'author', id: notice.authorId });
    if (notice.category === '社区互动' && recipe) return nav.go('social', { mode: 'comments', id: recipe.id });
    if (recipe) return nav.recipe(recipe.id);
    if (notice.category === '系统') return nav.go('library', { mode: 'manage', tab: 'drafts' });
    wx.showToast({ title: '目标内容暂不可访问', icon: 'none' });
  },
  open(event) { nav.recipe(event.currentTarget.dataset.id); },
  input(event) { this.setData({ input: event.detail.value }); },
  reply(event) {
    const { id, name } = event.currentTarget.dataset;
    nav.requireLogin(() => this.setData({ replyTo: { id, name }, focus: true }));
  },
  clearReply() { this.setData({ replyTo: null, focus: false }); },
  submit() {
    const text = this.data.input.trim();
    if (!text || this.data.submitting) return;
    nav.requireLogin(async () => {
      const { mode, id, replyTo } = this.data;
      this.setData({ submitting: true });
      const requestId = this.pendingMessage?.text === text ? this.pendingMessage.id : store.id();
      this.pendingMessage = { text, id: requestId };
      try {
        await cloud.call(mode === 'chat' ? 'send' : 'submitComment', { id, text, replyId: replyTo?.id || '', requestId });
        this.pendingMessage = null;
        this.setData({ input: '', replyTo: null, focus: false });
        await this.refresh();
        if (mode === 'chat') wx.pageScrollTo({ selector: '#chat-end', duration: 150 });
        else wx.showToast({ title: '评论已提交审核', icon: 'none' });
      } catch (error) { wx.showToast({ title: error.message || '发送失败，请重试', icon: 'none' }); }
      finally { this.setData({ submitting: false }); }
    });
  },
  remove(event) {
    const { id } = event.currentTarget.dataset;
    wx.showModal({ title: '移除这条评论？', success: async result => {
      if (!result.confirm) return;
      try { await cloud.call('removeComment', { id }); await this.refresh(); }
      catch (error) { wx.showToast({ title: '暂时无法移除', icon: 'none' }); }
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
        try { await store.flushCloud(); wx.switchTab({ url: '/pages/messages/index' }); }
        catch (error) { wx.showToast({ title: '设置待同步，请稍后重试', icon: 'none' }); }
      }
    });
  }
});
