const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');

Page({
  data: { allowed: false, scope: '全部', sort: '热门', items: [], banner: null, progress: null, hasFilters: false },
  onShow() {
    if (!nav.showTab(this, 'home')) return;
    this.refresh();
    store.refreshMyRecipes().then(() => this.refresh()).catch(() => {});
  },
  onPullDownRefresh() {
    this.refresh();
    wx.stopPullDownRefresh();
  },
  refresh() {
    const state = store.read();
    const filters = getApp().globalData.discoverFilters;
    const scope = state.loggedIn ? this.data.scope : '全部';
    const sort = state.loggedIn ? this.data.sort : '热门';
    const items = catalog.searchRecipes(store.recipes().filter(item => scope === '我的' ? item.author === 'me' : item.featured), '', filters);
    const completed = {};
    state.records.forEach(record => {
      const current = completed[record.recipe.id] || { count: 0, last: 0 };
      completed[record.recipe.id] = { count: current.count + 1, last: Math.max(current.last, record.completed) };
    });
    const rank = {
      '热门': (a, b) => b.popularity - a.popularity || b.newest - a.newest,
      '最新': (a, b) => b.newest - a.newest,
      '我的常做': (a, b) => (completed[b.id]?.count || 0) - (completed[a.id]?.count || 0) || (completed[b.id]?.last || 0) - (completed[a.id]?.last || 0) || b.newest - a.newest
    };
    const progress = store.session();
    this.setData({
      allowed: true, scope, sort, items: items.sort(rank[sort]).map(item => catalog.decorate(item, state.profile)),
      banner: store.recipeById('citrus'), progress: progress && !progress.trial ? progress : null,
      hasFilters: Object.values(filters).some(values => values.length)
    });
  },
  setScope(event) {
    const { value } = event.currentTarget.dataset;
    const apply = () => { this.setData({ scope: value }); this.refresh(); };
    if (value === '我的') nav.requireLogin(apply);
    else apply();
  },
  setSort(event) {
    const { value } = event.currentTarget.dataset;
    const apply = () => { this.setData({ sort: value }); this.refresh(); };
    if (value === '我的常做') nav.requireLogin(apply);
    else apply();
  },
  search() { nav.go('find', { scope: this.data.scope }); },
  filter() { nav.go('find', { mode: 'filter' }); },
  openBanner() { nav.recipe(this.data.banner.id); },
  resume() { nav.go('make', { mode: 'steps', source: 'home' }); },
  clear() { getApp().globalData.discoverFilters = {}; this.refresh(); },
  create() { nav.requireLogin(() => nav.go('editor')); }
});
