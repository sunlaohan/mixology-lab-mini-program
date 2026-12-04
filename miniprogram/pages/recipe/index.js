const { themedPage } = require('../../utils/theme');
const { showError } = require('../../utils/feedback');
const catalog = require('../../utils/catalog');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const { navigationFrame } = require('../../utils/layout');
const { withLoading } = require('../../utils/loading');

themedPage({
  data: { allowed: false, recipe: null, preview: false, mode: 'detail', servings: 1, materials: [], liked: false, favorite: false },
  onLoad(options) {
    this.recipeOptions = options;
    this.recipeId = options.id;
    const preview = options.preview === '1';
    this.commentsScrollPending = !preview && options.mode !== 'share' && (options.comments === '1' || !!options.reply);
    const frame = this.commentsScrollPending ? navigationFrame() : null;
    this.navHeight = frame ? frame.top + frame.height : 0;
    this.setData({ preview, loadingRecipe: !preview, mode: options.mode || 'detail',
      initialReply: options.reply || '', commentsMinHeight: frame ? Math.max(0, frame.viewport - this.navHeight) : 0 });
  },
  onShow() {
    if (!nav.protectPage(this, 'recipe', this.recipeOptions)) return;
    if (!this.data.allowed) this.setData({ allowed: true });
    if (this.data.preview || !this.data.loadingRecipe) this.refresh();
    if (!this.data.preview) this.loadRecipe();
    else if (!this.data.recipe) showError('这份草稿暂时无法查看', this);
  },
  async loadRecipe() {
    if (this.fetchingRecipe) return;
    this.fetchingRecipe = true;
    const needsContent = !this.data.recipe;
    if (needsContent) this.setData({ loadingRecipe: true, loadError: false });
    try {
      const recipe = await store.fetchRecipe(this.recipeId, { manage: this.data.mode === 'manage' });
      this.refresh(recipe);
      if (!recipe) showError('这份配方暂时无法查看', this);
    } catch (error) {
      if (needsContent) {
        this.refresh();
        this.setData({ loadError: !this.data.recipe });
        showError('暂时无法加载配方，请重试', this);
      }
    } finally {
      this.fetchingRecipe = false;
      if (needsContent) this.setData({ loadingRecipe: false }, () => this.scrollToComments());
      else this.scrollToComments();
    }
  },
  scrollToComments() {
    if (!this.commentsScrollPending || !this.data.recipe) return;
    const pages = getCurrentPages();
    if (pages[pages.length - 1] !== this) return;
    this.createSelectorQuery().select('#recipe-comments').boundingClientRect().selectViewport().scrollOffset().exec(([section, viewport]) => {
      const current = getCurrentPages();
      if (!section || !viewport || current[current.length - 1] !== this) return;
      this.commentsScrollPending = false;
      wx.pageScrollTo({ scrollTop: Math.max(0, viewport.scrollTop + section.top - this.navHeight - 8), duration: 250 });
    });
  },
  refresh(reference) {
    const state = store.read();
    const draft = this.data.preview && state.drafts.find(item => item.id === this.recipeId);
    const recipe = this.data.preview ? (draft ? catalog.decorate(draft, state.profile) : null)
      : reference !== undefined ? reference
        : this.data.mode === 'manage' ? this.data.recipe : store.recipeById(this.recipeId);
    const current = store.session();
    this.setData({
      recipe,
      creator: recipe ? recipe.creator || catalog.authorFor(recipe.author, state.profile) : null,
      materials: recipe ? catalog.materialsFor(recipe, this.data.servings) : [],
      liked: state.likes.includes(this.recipeId),
      favorite: state.favorites.includes(this.recipeId),
      canResume: current?.recipe.id === this.recipeId && current.trial === this.data.preview
    });
  },
  servings(event) {
    const servings = Math.max(1, Math.min(4, this.data.servings + Number(event.currentTarget.dataset.change)));
    this.setData({ servings, materials: catalog.materialsFor(this.data.recipe, servings) });
  },
  tapLike() {
    if (this.data.recipe.author === 'me') {
      showError('这是你的配方', this);
      return;
    }
    nav.requireLogin(async () => {
      try { await store.relation('like', this.recipeId); this.refresh(); }
      catch (error) { showError(error.message || '点赞失败', this); }
    });
  },
  tapFavorite() { nav.requireLogin(() => { store.toggle('favorites', this.recipeId); this.refresh(); }); },
  sharePage() { nav.go('recipe', { mode: 'share', id: this.recipeId }); },
  author() { nav.go('social', { mode: 'author', id: this.data.recipe.author }); },
  home() { wx.switchTab({ url: '/pages/home/index' }); },
  open() { nav.recipe(this.recipeId); },
  editManagedRecipe() {
    if (this.data.mode === 'manage' && this.data.recipe?.canManage && !this.data.deletingRecipe) {
      nav.go('editor', { recipeId: this.recipeId });
    }
  },
  deleteManagedRecipe() {
    if (this.data.mode !== 'manage' || !this.data.recipe?.canManage || this.data.deletingRecipe) return;
    const account = store.accountId();
    wx.showModal({
      title: '删除这份配方？',
      content: '删除后，配方将从公开列表和「我的配方」移除，待审核的修订也会取消。',
      confirmText: '删除',
      confirmColor: '#ed9c89',
      success: async result => {
        if (!result.confirm || this.data.deletingRecipe || store.accountId() !== account) return;
        this.setData({ deletingRecipe: true });
        try {
          const removed = await withLoading('正在删除配方', () => store.removeRecipe(this.recipeId));
          if (removed && getCurrentPages().slice(-1)[0] === this) {
            wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/library/index?mode=manage' }) });
          }
        } catch (error) { showError(error.message || '删除失败', this); }
        finally { this.setData({ deletingRecipe: false }); }
      }
    });
  },
  prepare() {
    const current = store.session();
    if (this.data.canResume && current) return nav.go('make', { mode: 'steps' });
    const open = () => nav.go('make', { id: this.recipeId, servings: this.data.servings, trial: this.data.preview ? '1' : '0' });
    if (!current) return open();
    wx.showModal({
      title: '还有一份制作进行中',
      content: `保留「${current.recipe.name}」的制作进度，或放弃后开始新的制作。`,
      confirmText: '继续原制作', cancelText: '放弃并开始',
      success: result => {
        if (result.confirm) nav.go('make', { mode: 'steps' });
        if (result.cancel) { store.saveSession(null); open(); }
      }
    });
  },
  report() {
    const recipe = this.data.recipe;
    if (!recipe || recipe.author === 'me') return;
    wx.showActionSheet({
      itemList: ['举报与说明'],
      success: () => nav.requireLogin(() => nav.go('account', { mode: 'report', target: recipe.name }))
    });
  },
  onShareAppMessage() {
    const shareable = !this.data.preview && this.data.recipe && this.data.recipe.visibility !== 'hidden';
    return {
      title: this.data.recipe?.name || '调酒实验室',
      path: shareable ? `/pages/recipe/index?id=${encodeURIComponent(this.recipeId)}` : '/pages/home/index',
      imageUrl: shareable ? this.data.recipe.displayCover || '' : ''
    };
  }
});
