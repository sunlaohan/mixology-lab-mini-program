const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');
const cloud = require('../../utils/cloud');

const titles = { favorites: '我的收藏', records: '制作记录', record: '制作过程记录', manage: '配方管理', review: '内容审核' };
const tabs = [{ id: 'public', name: '已发布' }, { id: 'drafts', name: '草稿与审核' }, { id: 'hidden', name: '已下架' }];

Page({
  data: { allowed: false, items: [], hiddenFavorites: [], tabs, tab: 'public', mode: '', record: null },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    const mode = titles[options.mode] ? options.mode : 'manage';
    this.setData({ allowed: true, mode, title: titles[mode], tab: options.tab || 'public', id: options.id || '' });
  },
  onShow() {
    if (!this.data.allowed) return;
    this.refresh();
    if (this.data.mode === 'review') this.loadQueue();
    if (this.data.mode === 'manage') store.refreshMyRecipes().then(() => this.refresh()).catch(() => {});
  },
  refresh() {
    const state = store.read();
    if (!state.loggedIn) return this.setData({ loggedIn: false, items: [], hiddenFavorites: [], record: null });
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
    this.setData({ loggedIn: true, items, hiddenFavorites, record, canRedo: record ? !!store.recipeById(record.recipe.id) : false });
  },
  login() { nav.requireLogin(() => this.onShow()); },
  async loadQueue() {
    if (!store.isModerator()) { this.setData({ reviewError: '当前账号没有审核权限', queue: [] }); return; }
    try {
      const result = await cloud.call('reviewQueue');
      this.setData({ reviewError: '', queue: result.entries });
    } catch (error) { this.setData({ reviewError: error.message || '暂时无法加载审核队列' }); }
  },
  reviewDecision(event) {
    const { id, kind, approve } = event.currentTarget.dataset;
    wx.showModal({
      title: approve ? '通过这项审核？' : '退回这项内容？',
      editable: !approve,
      ...(approve ? { content: '审核通过后，内容将公开显示。' } : { placeholderText: '填写退回原因' }),
      success: async result => {
        if (!result.confirm || this.reviewing) return;
        this.reviewing = true;
        try {
          await cloud.call('review', { id, kind, approve, reason: result.content || '' });
          await this.loadQueue();
        } catch (error) { wx.showToast({ title: error.message || '审核操作失败', icon: 'none' }); }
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
    else if (this.data.tab === 'hidden') nav.go('editor', { recipeId: id });
    else nav.recipe(id);
  },
  actions(event) {
    const { id } = event.currentTarget.dataset;
    if (this.data.tab === 'drafts') {
      const draft = store.read().drafts.find(item => item.id === id);
      if (draft?.status !== 'pending') this.confirmDelete(id, 'drafts', '删除这份草稿？');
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
            if (!answer.confirm) return;
            try {
              await cloud.call('hideRecipe', { id });
              await store.refreshMyRecipes();
              await store.refreshCatalog(true);
              this.refresh();
            } catch (error) { wx.showToast({ title: error.message || '下架失败', icon: 'none' }); }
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
        if (!result.confirm) return;
        const state = store.read();
        const update = { [key]: state[key].filter(item => item.id !== id) };
        if (key === 'published') {
          try { await cloud.call('hideRecipe', { id, remove: true }); }
          catch (error) { wx.showToast({ title: error.message || '删除失败', icon: 'none' }); return; }
          update.drafts = state.drafts.filter(item => item.recipeId !== id);
          store.refreshCatalog(true).catch(() => {});
        }
        store.write(update);
        if (key === 'records') wx.navigateBack();
        else this.refresh();
      }
    });
  },
  removeRecord() { this.confirmDelete(this.data.id, 'records', '删除这条制作记录？'); }
});
