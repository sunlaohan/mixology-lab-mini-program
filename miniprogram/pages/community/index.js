const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');
const { withLoading, clearLoading } = require('../../utils/loading');

Page({
  data: { allowed: false, mode: '推荐', tabs: ['推荐', '最新', '关注'], items: [] },
  onShow() {
    if (!nav.showTab(this, 'community')) return;
    if (this.loaded) this.reload();
    else this.loadFeed();
  },
  onHide() { clearLoading(this); },
  onUnload() { clearLoading(this); },
  async onPullDownRefresh() {
    await this.reload(true);
    wx.stopPullDownRefresh();
  },
  async reload(force = false) {
    this.refresh();
    try {
      await store.refreshCatalog(force);
      this.loaded = true;
      this.setData({ loadError: false });
      this.refresh();
    } catch (error) {
      this.setData({ loadError: true });
      showError('暂时无法加载社区配方，请重试', this);
    }
  },
  async loadFeed(force = false) {
    if (this.data.loadingFeed) return;
    this.setData({ loadingFeed: true });
    try { await withLoading('正在加载社区', () => this.reload(force), { mask: false }); }
    finally { this.setData({ loadingFeed: false }); }
  },
  retry() { return this.loadFeed(true); },
  refresh() {
    const state = store.read();
    const mode = state.loggedIn ? this.data.mode : this.data.mode === '关注' ? '推荐' : this.data.mode;
    const items = store.recipes().filter(recipe => !recipe.builtIn && recipe.author !== 'official' && (mode !== '关注' || state.follows.includes(recipe.author)));
    items.sort(mode === '最新' ? (a, b) => b.newest - a.newest : (a, b) => (b.likeCount || 0) - (a.likeCount || 0) || b.newest - a.newest);
    this.setData({
      allowed: true, mode,
      items: items.map(recipe => ({
        ...catalog.decorate(recipe, state.profile),
        creator: recipe.creator || catalog.authorFor(recipe.author, state.profile),
        liked: state.likes.includes(recipe.id),
        commentTotal: recipe.commentCount || 0
      }))
    });
  },
  select(event) {
    const { mode } = event.currentTarget.dataset;
    const apply = () => { this.setData({ mode }); this.refresh(); };
    if (mode === '关注') nav.requireLogin(apply);
    else apply();
  },
  reset() { this.setData({ mode: '推荐' }); this.refresh(); },
  search() { nav.go('find', { scope: 'community' }); },
  create() { nav.requireLogin(() => nav.go('editor')); },
  open(event) { nav.recipe(event.currentTarget.dataset.id); },
  author(event) { nav.go('social', { mode: 'author', id: event.currentTarget.dataset.id }); },
  comments(event) { nav.go('social', { mode: 'comments', id: event.currentTarget.dataset.id }); },
  like(event) {
    if (event.currentTarget.dataset.author === 'me') {
      showError('这是你的配方', this);
      return;
    }
    const { id } = event.currentTarget.dataset;
    nav.requireLogin(async () => {
      try { await store.relation('like', id); this.refresh(); }
      catch (error) { showError(error.message || '点赞失败', this); }
    });
  }
});
