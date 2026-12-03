const { showError } = require('../../utils/feedback');
const catalog = require('../../utils/catalog');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const { withLoading, clearLoading } = require('../../utils/loading');

Page({
  data: { allowed: false, recipe: null, preview: false, mode: 'detail', servings: 1, materials: [], liked: false, favorite: false },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    this.recipeId = options.id;
    this.setData({ allowed: true, preview: options.preview === '1', mode: options.mode || 'detail' });
  },
  onShow() {
    if (!this.data.allowed) return;
    this.refresh();
    if (!this.data.preview) this.loadRecipe();
    else if (!this.data.recipe) showError('这份草稿暂时无法查看', this);
  },
  onHide() { clearLoading(this); },
  onUnload() { clearLoading(this); },
  async loadRecipe() {
    if (this.fetchingRecipe) return;
    this.fetchingRecipe = true;
    const fetch = () => store.fetchRecipe(this.recipeId);
    const needsContent = !this.data.recipe;
    if (needsContent) this.setData({ loadingRecipe: true, loadError: false });
    try {
      const recipe = needsContent ? await withLoading('正在加载配方', fetch, { mask: false }) : await fetch();
      this.refresh(recipe);
      if (!recipe) showError('这份配方暂时无法查看', this);
    } catch (error) {
      if (needsContent) {
        this.setData({ loadError: true });
        showError('暂时无法加载配方，请重试', this);
      }
    } finally {
      this.fetchingRecipe = false;
      if (needsContent) this.setData({ loadingRecipe: false });
    }
  },
  refresh(reference) {
    const state = store.read();
    const draft = this.data.preview && state.drafts.find(item => item.id === this.recipeId);
    const recipe = this.data.preview ? (draft ? catalog.decorate(draft, state.profile) : null)
      : reference === undefined ? store.recipeById(this.recipeId) : reference;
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
  comments() { nav.go('social', { mode: 'comments', id: this.recipeId }); },
  home() { wx.switchTab({ url: '/pages/home/index' }); },
  open() { nav.recipe(this.recipeId); },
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
  more() {
    const recipe = this.data.recipe;
    if (recipe.author === 'me') {
      nav.requireLogin(() => nav.go('editor', { recipeId: recipe.id }));
      return;
    }
    wx.showActionSheet({
      itemList: ['举报与说明'],
      success: () => nav.requireLogin(() => nav.go('account', { mode: 'report', target: recipe.name }))
    });
  },
  onShareAppMessage() {
    return {
      title: this.data.recipe?.name || '调酒实验室',
      path: this.data.preview || !this.data.recipe ? '/pages/home/index' : `/pages/recipe/index?id=${encodeURIComponent(this.recipeId)}`,
      imageUrl: this.data.preview ? '' : this.data.recipe?.displayCover || ''
    };
  }
});
