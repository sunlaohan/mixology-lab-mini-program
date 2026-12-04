const { themedPage } = require('../../utils/theme');
const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');
const cloud = require('../../utils/cloud');
const { withLoading, clearLoading } = require('../../utils/loading');

const titles = { favorites: '我的收藏', records: '制作记录', record: '制作记录详情', manage: '我的配方', review: '内容审核' };
const tabs = [{ id: 'public', name: '已发布' }, { id: 'drafts', name: '草稿与审核' }, { id: 'hidden', name: '已下架' }];

themedPage({
  data: { allowed: false, items: [], hiddenFavorites: [], tabs, tab: 'public', mode: '', record: null },
  onLoad(options) {
    const mode = titles[options.mode] ? options.mode : 'manage';
    this.setData({ allowed: true, mode, title: titles[mode], tab: options.tab || 'public', id: options.id || '' });
  },
  onShow() {
    if (!this.data.allowed) return;
    this.refresh();
    if (this.data.mode === 'record' && this.data.loggedIn && !this.data.record) showError('这条记录暂时无法查看', this);
    if (this.data.mode === 'review') this.showQueue();
    if (this.data.mode === 'manage') this.loadRecipes();
  },
  onHide() { clearLoading(this); },
  onUnload() { clearLoading(this); },
  async loadRecipes() {
    const account = store.accountId();
    if (!account || this.recipeRequest?.account === account) return;
    const request = { account };
    this.recipeRequest = request;
    this.setData({ loadingRecipes: true, recipesLoadError: false });
    try {
      await store.refreshMyRecipes();
      if (this.recipeRequest === request && store.accountId() === account) this.refresh();
    } catch (error) {
      if (this.recipeRequest === request && store.accountId() === account) {
        this.setData({ recipesLoadError: true });
        showError('暂时无法刷新配方', this);
      }
    } finally {
      if (this.recipeRequest === request) {
        this.recipeRequest = null;
        this.setData({ loadingRecipes: false });
      }
    }
  },
  refresh() {
    const state = store.read();
    if (!state.loggedIn) return this.setData({ loggedIn: false, restoringAccount: getApp().globalData.restoringAccount,
      items: [], hiddenFavorites: [], record: null });
    const { mode, tab, id } = this.data;
    let items = [];
    let hiddenFavorites = [];
    let record = null;
    if (mode === 'favorites') {
      items = state.favorites.map(store.recipeById).filter(Boolean);
      hiddenFavorites = state.favorites.filter(favorite => !items.some(item => item.id === favorite));
    }
    if (mode === 'records' || mode === 'record') {
      items = state.records.map(item => ({
        ...item, recipe: catalog.decorate(item.recipe, state.profile), date: nav.dateLabel(item.completed)
      }));
      record = items.find(item => item.id === id) || null;
    }
    if (mode === 'manage') {
      items = tab === 'drafts' ? state.drafts.filter(item => item.status !== 'pending' || !['approved', 'removed'].includes(store.cloudStatus(item.recipeId)?.status))
        : state.published.filter(item => tab === 'hidden' ? item.visibility === 'hidden' : item.visibility !== 'hidden');
      items = items.map(item => {
        const status = item.status === 'pending' ? store.cloudStatus(item.recipeId)?.status || item.status : item.status;
        return { ...catalog.decorate(item, state.profile), pending: status === 'pending', rejected: status === 'rejected' };
      });
    }
    this.setData({ loggedIn: true, restoringAccount: false, items, hiddenFavorites, record,
      canRedo: record ? !!store.recipeById(record.recipe.id) : false });
  },
  login() { nav.requireLogin(() => this.onShow()); },
  async showQueue() {
    if (this.data.loadingQueue) return;
    this.setData({ loadingQueue: true });
    try { await this.loadQueue(); }
    finally { this.setData({ loadingQueue: false }); }
  },
  async loadQueue() {
    if (!store.isSystemAdmin()) {
      this.setData({ reviewError: true, queue: [] });
      showError('当前账号没有审核权限', this);
      return;
    }
    try {
      const result = await cloud.call('reviewQueue');
      this.setData({ reviewError: false, queue: result.entries.filter(item => item.kind === 'recipe') });
    } catch (error) {
      this.setData({ reviewError: true });
      showError(error.message || '暂时无法加载审核队列', this);
    }
  },
  reviewDecision(event) {
    const { id, kind, approve, version, confirmOwn } = event.currentTarget.dataset;
    wx.showModal({
      title: approve ? (kind === 'recipe' ? '审核通过并发布？' : '通过这项审核？') : '退回这项内容？',
      editable: !approve,
      ...(approve ? { content: confirmOwn ? '确认官方配方内容无误后，将公开发布这个版本。' : '审核通过后，内容将公开显示。' } : { placeholderText: '填写退回原因' }),
      success: async result => {
        if (!result.confirm || this.reviewing) return;
        this.reviewing = true;
        try {
          await withLoading('正在提交审核结果', async () => {
            await cloud.call('review', { id, kind, approve, version, confirmOwn, reason: result.content || '' });
            await this.loadQueue();
            if (approve && kind === 'recipe') await Promise.allSettled([store.refreshMyRecipes(), store.refreshCatalog(true)]);
          });
        } catch (error) { showError(error.message || '审核操作失败', this); }
        finally { this.reviewing = false; }
      }
    });
  },
  select(event) { this.setData({ tab: event.currentTarget.dataset.tab }); this.refresh(); },
  removeFavorite(event) {
    store.toggle('favorites', event.currentTarget.dataset.id);
    this.refresh();
  },
  record(event) { nav.go('library', { mode: 'record', id: event.currentTarget.dataset.id }); },
  redo() { nav.recipe(this.data.record.recipe.id); },
  discover() { wx.switchTab({ url: '/pages/home/index' }); },
  create() { nav.go('editor'); },
  open(event) {
    const { id } = event.currentTarget.dataset;
    if (this.data.tab === 'drafts') nav.go('editor', { id });
    else nav.go('recipe', { id, mode: 'manage' });
  },
  actions(event) {
    const { id } = event.currentTarget.dataset;
    if (this.data.tab === 'drafts') {
      const draft = store.read().drafts.find(item => item.id === id);
      const status = draft?.status === 'pending' ? store.cloudStatus(draft.recipeId)?.status || draft.status : draft?.status;
      if (draft && status !== 'pending') this.confirmDelete(id, 'drafts', '删除这份草稿？');
      return;
    }
    const hidden = this.data.tab === 'hidden';
    wx.showActionSheet({
      itemList: hidden ? ['编辑并申请发布', '删除配方'] : ['编辑配方', '下架配方', '删除配方'],
      success: result => {
        if (result.tapIndex === 0) return nav.go('editor', { recipeId: id });
        if (hidden || result.tapIndex === 2) return this.confirmDelete(id, 'published', '删除这份配方？');
        wx.showModal({
          title: '下架这份配方？', content: '下架后将从公共列表移除。你仍可编辑并重新提交。',
          confirmText: '下架',
          success: async answer => {
            if (!answer.confirm || this.updatingRecipe) return;
            this.updatingRecipe = true;
            try {
              await withLoading('正在下架配方', async () => {
                await cloud.call('hideRecipe', { id });
                await store.refreshMyRecipes();
                await store.refreshCatalog(true);
              });
              this.refresh();
            } catch (error) { showError(error.message || '下架失败', this); }
            finally { this.updatingRecipe = false; }
          }
        });
      }
    });
  },
  confirmDelete(id, key, title) {
    wx.showModal({
      title, content: '删除后，这条内容会从你的列表中移除。',
      confirmText: '删除',
      success: async result => {
        if (!result.confirm || this.updatingRecipe) return;
        if (key === 'published') {
          this.updatingRecipe = true;
          try { await withLoading('正在删除配方', () => store.removeRecipe(id)); }
          catch (error) { showError(error.message || '删除失败', this); return; }
          finally { this.updatingRecipe = false; }
        } else {
          store.write({ [key]: store.read()[key].filter(item => item.id !== id) });
        }
        if (key === 'records') wx.navigateBack();
        else this.refresh();
      }
    });
  },
  removeRecord() { this.confirmDelete(this.data.id, 'records', '删除这条制作记录？'); }
});
