const { themedPage } = require('../../utils/theme');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');
const discovery = require('../../utils/discovery');
const { navigationFrame } = require('../../utils/layout');

themedPage({
  data: {
    allowed: false, scope: '全部', scopes: ['全部', '热门', '我的', '收藏夹', '点赞'],
    items: [], recommendations: discovery.recommendations, activeSlide: 0,
    pageVisible: false, bannerInView: false, filterOpen: false, scrolled: false,
    filterGroups: [], progress: null, hasFilters: false, navHeight: 92, loadingRecipes: true
  },
  onLoad() {
    const { top, height } = navigationFrame();
    this.setData({ navHeight: top + height });
  },
  onShow() {
    nav.showTab(this, 'home');
    this.getTabBar()?.setData({ hidden: this.data.filterOpen });
    this.setData({ pageVisible: true });
    this.refresh();
    this.loadRecipes();
  },
  onReady() {
    if (!this.data.allowed) return;
    this.bannerObserver = this.createIntersectionObserver({ thresholds: [.45] });
    this.bannerObserver.relativeToViewport().observe('.recommendations', ({ intersectionRatio }) => {
      const bannerInView = intersectionRatio >= .45;
      if (bannerInView !== this.data.bannerInView) this.setData({ bannerInView });
    });
  },
  onHide() { this.setData({ pageVisible: false }); },
  onUnload() { this.bannerObserver?.disconnect(); },
  onPageScroll({ scrollTop }) {
    const scrolled = scrollTop > 0;
    if (scrolled !== this.data.scrolled) this.setData({ scrolled });
  },
  async loadRecipes(force = false) {
    await Promise.allSettled([store.refreshMyRecipes(), store.refreshCatalog(force)]);
    this.refresh();
    if (this.data.loadingRecipes) this.setData({ loadingRecipes: false });
  },
  async onPullDownRefresh() {
    try { await this.loadRecipes(true); }
    finally { wx.stopPullDownRefresh(); }
  },
  refresh() {
    const state = store.read();
    const filters = getApp().globalData.discoverFilters;
    const scope = state.loggedIn || this.data.scope === '热门' ? this.data.scope : '全部';
    const recipes = store.recipes();
    const recommendations = discovery.recommendations.filter(item => recipes.some(recipe => recipe.id === item.recipeId));
    const base = recipes.filter(recipe => {
      if (scope === '我的') return recipe.author === 'me';
      if (scope === '收藏夹') return state.favorites.includes(recipe.id);
      if (scope === '点赞') return state.likes.includes(recipe.id);
      return true;
    });
    const items = catalog.searchRecipes(base, '', filters);
    if (scope === '热门') items.sort((a, b) => (b.likeCount || b.popularity || 0) - (a.likeCount || a.popularity || 0));
    if (scope === '全部') items.sort((a, b) => Number(!!b.discovery) - Number(!!a.discovery));
    const progress = store.session();
    this.setData({
      allowed: true, scope, recommendations, activeSlide: Math.min(this.data.activeSlide, Math.max(0, recommendations.length - 1)),
      items: items.map(item => ({ ...catalog.decorate(item, state.profile), saved: state.favorites.includes(item.id) })),
      progress: progress && !progress.trial ? progress : null,
      hasFilters: Object.values(filters).some(values => values.length)
    });
  },
  setScope(event) {
    const { scope } = event.currentTarget.dataset;
    const select = () => { this.setData({ scope }); this.refresh(); };
    if (['我的', '收藏夹', '点赞'].includes(scope)) nav.requireLogin(select);
    else select();
  },
  favorite(event) {
    const { id } = event.detail;
    nav.requireLogin(() => { store.toggle('favorites', id); this.refresh(); });
  },
  search() { nav.go('find', { scope: this.data.scope }); },
  browseBanner(event) { nav.recipe(event.currentTarget.dataset.id); },
  slideChanged(event) { this.setData({ activeSlide: event.detail.current }); },
  resume() { nav.go('make', { mode: 'steps', source: 'home' }); },
  create() { nav.requireLogin(() => nav.go('editor')); },
  openFilters() {
    this.pendingFilters = store.clone(getApp().globalData.discoverFilters);
    this.updateFilters();
    this.setData({ filterOpen: true });
    this.getTabBar()?.setData({ hidden: true });
  },
  closeFilters() {
    this.setData({ filterOpen: false });
  },
  filtersDismissed() {
    if (!this.data.filterOpen) this.getTabBar()?.setData({ hidden: false });
  },
  updateFilters() {
    this.setData({ filterGroups: discovery.filters.map(group => ({
      ...group, options: group.options.map(value => ({ value, label: group.key === 'time' ? value.replace(/ /g, '') : value,
        selected: (this.pendingFilters[group.key] || []).includes(value) }))
    })) });
  },
  chooseFilter(event) {
    const { group, value } = event.currentTarget.dataset;
    const chosen = this.pendingFilters[group] || [];
    this.pendingFilters[group] = chosen.includes(value) ? chosen.filter(item => item !== value) : [...chosen, value];
    this.updateFilters();
  },
  resetFilters() { this.pendingFilters = {}; this.updateFilters(); },
  applyFilters() {
    getApp().globalData.discoverFilters = this.pendingFilters;
    this.closeFilters();
    this.refresh();
  },
  clear() { getApp().globalData.discoverFilters = {}; this.refresh(); }
});
