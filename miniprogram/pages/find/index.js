const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');

const groups = [
  { key: 'base', title: '主基酒', values: catalog.BASES },
  { key: 'taste', title: '口味', values: catalog.TASTES },
  { key: 'level', title: '难度', values: catalog.LEVELS },
  { key: 'time', title: '预计用时', values: catalog.TIMES }
];

Page({
  data: { allowed: false, mode: 'search', scope: '全部', query: '', groups: [], items: [], suggestions: ['柠檬', '金酒', '气泡'] },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    this.filters = store.clone(getApp().globalData.discoverFilters);
    this.setData({ allowed: true, mode: options.mode || 'search', scope: options.scope || '全部' });
    this.updateGroups();
  },
  onShow() {
    if (!this.data.allowed || this.data.mode !== 'search') return;
    this.search(this.data.query);
    if (this.data.scope === 'community') store.refreshCatalog().then(() => this.search(this.data.query)).catch(() => {});
  },
  search(query) {
    const state = store.read();
    const context = store.recipes().filter(item => this.data.scope === 'community' ? item.author !== 'official' : this.data.scope === '我的' ? item.author === 'me' : item.featured);
    const items = catalog.searchRecipes(context, query, this.data.scope === 'community' ? {} : this.filters)
      .map(item => catalog.decorate(item, state.profile));
    this.setData({ query, items });
  },
  input(event) { this.search(event.detail.value); },
  suggested(event) { this.search(event.currentTarget.dataset.value); },
  clearSearch() {
    this.filters = {};
    if (this.data.scope !== 'community') getApp().globalData.discoverFilters = {};
    this.search('');
  },
  updateGroups() {
    this.setData({ groups: groups.map(group => ({ ...group, options: group.values.map(value => ({ value, active: (this.filters[group.key] || []).includes(value) })) })) });
  },
  toggle(event) {
    const { group, value } = event.currentTarget.dataset;
    const values = this.filters[group] || [];
    this.filters[group] = values.includes(value) ? values.filter(item => item !== value) : [...values, value];
    this.updateGroups();
  },
  reset() { this.filters = {}; this.updateGroups(); },
  apply() { getApp().globalData.discoverFilters = this.filters; wx.navigateBack(); }
});
