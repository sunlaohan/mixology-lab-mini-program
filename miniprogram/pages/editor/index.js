const { showError, clearError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');
const draftUtil = require('../../utils/draft');
const media = require('../../utils/media');
const cloud = require('../../utils/cloud');
const { withLoading, clearLoading } = require('../../utils/loading');

const parts = ['基本信息', '材料工具', '制作步骤'];
const titles = ['编辑配方', '编辑材料与工具', '编辑制作步骤'];

Page({
  data: {
    allowed: false, part: 0, title: titles[0], parts, bases: catalog.BASES, tastes: [], levels: catalog.LEVELS, units: draftUtil.units,
    draft: null, review: false, savedLabel: '本机已保存', toolsText: '', stepsView: [], expanded: ''
  },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    this.draftOptions = options;
    this.setData({ allowed: true });
    nav.requireLogin(() => this.loadDraft(options));
  },
  onHide() { clearLoading(this); this.flush(); },
  onUnload() { clearLoading(this); this.flush(); },
  onShow() { if (this.draft?.status === 'pending') this.refreshReview(); },
  retryDraft() { nav.requireLogin(() => this.loadDraft(this.draftOptions)); },
  async loadDraft(options) {
    this.setData({ draftLoadFailed: false });
    const state = store.read();
    const existing = options.id ? state.drafts.find(item => item.id === options.id) : state.drafts.find(item => options.recipeId && item.recipeId === options.recipeId);
    const status = options.recipeId ? store.cloudStatus(options.recipeId)?.status : '';
    if (existing && !(existing.status === 'pending' && (status === 'approved' || status === 'removed'))) this.draft = store.clone(existing);
    else if (options.recipeId) {
      try {
        const { recipe } = await withLoading('正在加载配方', () =>
          cloud.call('ownerRecipe', { id: options.recipeId }), { mask: false });
        this.draft = draftUtil.create(recipe);
        if (existing) this.draft.id = existing.id;
        this.persist();
      } catch (error) {
        this.setData({ draftLoadFailed: true });
        showError(error.message || '暂时无法编辑此配方', this);
        return;
      }
    } else {
      const recipe = null;
      this.draft = draftUtil.create(recipe);
      this.persist();
    }
    const part = Math.min(2, Math.max(0, Number(options.part) || 0));
    this.setData({ expanded: this.draft.steps[0]?.id || '', toolsText: this.draft.tools.join('、') });
    this.renderDraft();
    this.selectPart(part);
    if (this.draft.status === 'pending') this.refreshReview();
  },
  async refreshReview() {
    if (!this.draft?.recipeId) return;
    try {
      const result = await cloud.call('recipeStatus', { id: this.draft.recipeId });
      this.setData({ reviewStatus: result.status, reviewReason: result.reason });
    } catch (error) {
      showError('暂时无法刷新审核状态', this);
    }
  },
  renderDraft() {
    this.setData({
      draft: this.draft, review: this.draft.status === 'pending', stepsView: draftUtil.viewOf(this.draft),
      directPublish: store.isModerator() && (!this.draft.recipeId || this.draft.official),
      tastes: catalog.TASTES.map(value => ({ value, selected: this.draft.tastes.includes(value) }))
    });
  },
  persist() {
    this.draft = store.saveDraft(this.draft);
    this.setData({ savedLabel: '本机已保存' });
    this.dirty = false;
    const saved = this.draft.updated;
    store.flushCloud().then(() => {
      if (!this.dirty && this.draft.updated === saved) this.setData({ savedLabel: '云端已同步' });
    }).catch(() => {
      if (!this.dirty && this.draft.updated === saved) this.setData({ savedLabel: '本机已保存 · 待同步' });
    });
  },
  flush() {
    clearTimeout(this.saveTimer);
    if (this.dirty && this.draft?.status === 'draft') this.persist();
  },
  change(render = true) {
    this.dirty = true;
    clearError(this);
    this.setData({ savedLabel: '正在保存…' });
    if (render) this.renderDraft();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persist(), 2000);
  },
  selectPart(part) {
    this.setData({ part, title: this.draft?.status === 'pending' ? '审核进度' : titles[part] });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  tab(event) { this.selectPart(Number(event.currentTarget.dataset.part)); },
  forward() { this.selectPart(this.data.part + 1); },
  input(event) {
    this.draft[event.currentTarget.dataset.field] = event.detail.value;
    this.setData({ [`draft.${event.currentTarget.dataset.field}`]: event.detail.value });
    this.change(false);
  },
  choose(event) {
    const { field } = event.currentTarget.dataset;
    const source = field === 'base' ? catalog.BASES : catalog.LEVELS;
    this.draft[field] = source[Number(event.detail.value)];
    this.change();
  },
  taste(event) {
    const { value } = event.currentTarget.dataset;
    if (this.draft.tastes.includes(value)) this.draft.tastes = this.draft.tastes.filter(item => item !== value);
    else if (this.draft.tastes.length < 3) this.draft.tastes.push(value);
    else return showError('最多选择 3 种口味', this);
    this.change();
  },
  cover() { media.chooseImage(cover => { this.draft.cover = cover; this.change(); }); },
  tools(event) {
    this.draft.tools = draftUtil.splitTools(event.detail.value);
    this.setData({ toolsText: event.detail.value });
    this.change(false);
  },
  material(event) {
    const { index, field } = event.currentTarget.dataset;
    this.draft.ingredients[index][field] = event.detail.value;
    this.setData({ [`draft.ingredients[${index}].${field}`]: event.detail.value });
    this.change(false);
  },
  unit(event) {
    const { index } = event.currentTarget.dataset;
    this.draft.ingredients[index].unit = draftUtil.units[Number(event.detail.value)];
    this.change();
  },
  addMaterial() {
    if (this.draft.ingredients.length >= 30) return;
    this.draft.ingredients.push(draftUtil.newMaterial());
    this.change();
  },
  removeMaterial(event) {
    const { id } = event.currentTarget.dataset;
    const references = this.draft.steps.filter(step => step.uses.some(use => use.id === id));
    const remove = () => {
      this.draft.ingredients = this.draft.ingredients.filter(item => item.id !== id);
      this.draft.steps.forEach(step => { step.uses = step.uses.filter(use => use.id !== id); });
      this.change();
    };
    if (!references.length) return remove();
    wx.showModal({
      title: '移除这项材料？',
      content: `这项材料用于：${references.map(step => step.title || '未命名步骤').join('、')}。移除后请核对这些步骤。`,
      confirmText: '移除', success: result => { if (result.confirm) remove(); }
    });
  },
  addStep() {
    if (this.draft.steps.length >= 20) return;
    const step = draftUtil.newStep();
    this.draft.steps.push(step);
    this.setData({ expanded: step.id });
    this.change();
  },
  expand(event) {
    const { id } = event.currentTarget.dataset;
    this.setData({ expanded: this.data.expanded === id ? '' : id });
    this.renderDraft();
  },
  stepField(event) {
    const { index, field } = event.currentTarget.dataset;
    this.draft.steps[index][field] = event.detail.value;
    this.setData({ [`stepsView[${index}].${field}`]: event.detail.value });
    this.change(false);
  },
  stepImage(event) {
    const { index } = event.currentTarget.dataset;
    media.chooseImage(image => { this.draft.steps[index].image = image; this.change(); });
  },
  moveStep(event) {
    const { index, direction } = event.currentTarget.dataset;
    const next = index + Number(direction);
    if (next < 0 || next >= this.draft.steps.length) return;
    const [step] = this.draft.steps.splice(index, 1);
    this.draft.steps.splice(next, 0, step);
    this.change();
  },
  removeStep(event) {
    const { id } = event.currentTarget.dataset;
    wx.showModal({
      title: '删除这个制作步骤？', content: '请重新核对剩余步骤引用的材料。',
      confirmText: '删除',
      success: result => {
        if (!result.confirm) return;
        this.draft.steps = this.draft.steps.filter(step => step.id !== id);
        this.change();
      }
    });
  },
  toggleUse(event) {
    const { index, id } = event.currentTarget.dataset;
    const step = this.draft.steps[index];
    const material = this.draft.ingredients.find(item => item.id === id);
    step.uses = step.uses.some(use => use.id === id) ? step.uses.filter(use => use.id !== id)
      : [...step.uses, { id, quantity: material.quantity }];
    this.change();
  },
  useAmount(event) {
    const { index, allocation, id } = event.currentTarget.dataset;
    const value = event.detail.value;
    this.draft.steps[index].uses.find(use => use.id === id).quantity = value;
    this.setData({ [`stepsView[${index}].allocations[${allocation}].stepAmount`]: value });
    this.change(false);
  },
  authorize() {
    this.draft.authorized = !this.draft.authorized;
    this.change();
  },
  check(preview) {
    const error = draftUtil.validate(this.draft, preview);
    if (!error) return true;
    this.selectPart(error.part);
    showError(error.text, this);
    return false;
  },
  preview() {
    if (!this.check(true)) return;
    this.flush();
    nav.go('recipe', { id: this.draft.id, preview: '1' });
  },
  async submit() {
    if (this.data.submitting || this.draft.status !== 'draft' || !this.check(false)) return;
    clearTimeout(this.saveTimer);
    this.setData({ submitting: true });
    try {
      if (this.data.directPublish) {
        await this.publishOfficial();
        return;
      }
      const result = await withLoading('正在提交审核', () => cloud.call('submitRecipe', { draft: this.draft }));
      this.draft.recipeId = result.id;
      this.draft.status = 'pending';
      this.persist();
      this.setData({ reviewStatus: 'pending', reviewReason: '' });
      this.renderDraft();
      this.selectPart(2);
    } catch (error) {
      this.persist();
      showError(error.message || (this.data.directPublish ? '暂时无法发布配方' : '暂时无法提交审核'), this);
    } finally { this.setData({ submitting: false }); }
  },
  async publishOfficial() {
    const choice = await new Promise(resolve => wx.showModal({
      title: '发布官方配方？', content: '配方将以调酒实验室名义发布到社区，并通过系统公告通知所有用户。',
      confirmText: '发布', success: result => resolve(result.confirm), fail: () => resolve(false)
    }));
    if (!choice) {
      if (this.dirty) this.persist();
      return;
    }
    const { id } = await withLoading('正在发布配方', () => cloud.call('publishOfficialRecipe', { draft: this.draft, announce: true }));
    const draftId = this.draft.id;
    this.dirty = false;
    this.draft = null;
    try { store.write({ drafts: store.read().drafts.filter(item => item.id !== draftId) }); }
    catch { showError('配方已发布，本机草稿暂未清除', this); }
    store.refreshCatalog(true).catch(() => {});
    wx.redirectTo({ url: `/pages/recipe/index?id=${encodeURIComponent(id)}` });
  },
  withdraw() {
    if (this.data.withdrawing) return;
    wx.showModal({
      title: '撤回这个审核版本？', content: '撤回后可以继续修改并提交。',
      confirmText: '撤回',
      success: async result => {
        if (!result.confirm || this.data.withdrawing) return;
        this.setData({ withdrawing: true });
        try {
          await withLoading('正在撤回审核', () => cloud.call('withdrawRecipe', { id: this.draft.recipeId }));
          this.reopenDraft();
        } catch (error) { showError(error.message || '撤回失败', this); }
        finally { this.setData({ withdrawing: false }); }
      }
    });
  },
  reopenDraft() {
    this.draft.status = 'draft';
    this.draft.authorized = false;
    this.persist();
    this.renderDraft();
    this.selectPart(2);
  },
  manage() {
    const pages = getCurrentPages();
    const prior = pages[pages.length - 2];
    if (prior?.route === 'pages/library/index') wx.navigateBack();
    else wx.redirectTo({ url: '/pages/library/index?mode=manage&tab=drafts' });
  }
});
