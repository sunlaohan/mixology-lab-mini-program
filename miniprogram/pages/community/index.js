const { themedPage } = require('../../utils/theme');
const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');

themedPage({
  data: { allowed: false, mode: '推荐', tabs: ['推荐', '最新', '关注'], items: [] },
  onShow() {
    nav.showTab(this, 'community');
    if (this.loaded) this.reload(true);
    else this.loadFeed(true);
  },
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
    try { await this.reload(force); }
    finally { this.setData({ loadingFeed: false }); }
  },
  retry() { return this.loadFeed(true); },
  refresh() {
    const state = store.read();
    const mode = state.loggedIn ? this.data.mode : this.data.mode === '关注' ? '推荐' : this.data.mode;
    const items = store.recipes().filter(recipe => mode !== '关注' || state.follows.includes(recipe.ownerId || recipe.author));
    items.sort(mode === '最新' ? (a, b) => b.newest - a.newest : (a, b) => (b.likeCount || 0) - (a.likeCount || 0) || b.newest - a.newest);
    this.setData({
      allowed: true, mode,
      items: items.map(recipe => ({
        ...catalog.decorate(recipe, state.profile),
        creator: recipe.creator || catalog.authorFor(recipe.author, state.profile),
        official: recipe.official || recipe.author === 'official',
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
  comments(event) { nav.recipeComments(event.currentTarget.dataset.id); },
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
