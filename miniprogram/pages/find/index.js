const { themedPage } = require('../../utils/theme');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');

const historyKey = 'mixology:recipe-search-history';
const suggested = ['莫吉托', '威士忌酸', '金汤力', '尼格罗尼', '玛格丽特', '椰林飘香', '古典鸡尾酒', '干马天尼', '长岛冰茶', '代基里', '热托蒂', '盘尼西林', '教父'];

themedPage({
  data: {
    allowed: false, scope: '全部', query: '', items: [], suggested, history: [], shownHistory: [],
    expanded: true, editing: false, loadingResults: true
  },
  onLoad(options) {
    this.setData({ allowed: true, scope: options.scope || '全部' });
    this.readHistory();
  },
  onShow() {
    if (!this.data.allowed) return;
    this.search(this.data.query);
    store.refreshCatalog().then(() => this.search(this.data.query)).catch(() => {}).finally(() => {
      if (this.data.loadingResults) this.setData({ loadingResults: false });
    });
  },
  readHistory() {
    const saved = wx.getStorageSync(historyKey);
    const history = Array.isArray(saved) ? saved : [];
    this.setData({ history, shownHistory: this.data.expanded ? history : history.slice(0, 5), editing: history.length ? this.data.editing : false });
  },
  search(query) {
    const state = store.read();
    const { scope } = this.data;
    const entries = store.recipes().filter(item => {
      if (scope === '我的') return item.author === 'me';
      if (scope === '收藏夹') return state.favorites.includes(item.id);
      if (scope === '点赞') return state.likes.includes(item.id);
      return true;
    });
    const filters = scope === 'community' ? {} : getApp().globalData.discoverFilters;
    const items = catalog.searchRecipes(entries, query, filters);
    if (scope === '热门') items.sort((a, b) => (b.likeCount || b.popularity || 0) - (a.likeCount || a.popularity || 0));
    this.setData({ query, items: items.map(item => catalog.decorate(item, state.profile)) });
  },
  input(event) { this.search(event.detail.value); },
  confirm(event) { this.remember(event.detail.value); },
  pick(event) {
    const value = event.currentTarget.dataset.value;
    if (this.data.editing && event.currentTarget.dataset.history) {
      wx.setStorageSync(historyKey, this.data.history.filter(query => query !== value));
      this.readHistory();
      return;
    }
    this.remember(value);
  },
  remember(query) {
    const cleaned = query.trim();
    if (!cleaned) return;
    wx.setStorageSync(historyKey, [cleaned, ...this.data.history.filter(item => item.toLowerCase() !== cleaned.toLowerCase())].slice(0, 12));
    this.setData({ editing: false });
    this.readHistory();
    this.search(cleaned);
  },
  clearSearch() { this.search(''); },
  expand() { this.setData({ expanded: !this.data.expanded }); this.readHistory(); },
  editHistory() { this.setData({ editing: !this.data.editing, expanded: true }); this.readHistory(); },
  clearHistory() { wx.removeStorageSync(historyKey); this.readHistory(); }
});
