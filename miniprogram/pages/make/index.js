const nav = require('../../utils/nav');
const store = require('../../utils/store');
const catalog = require('../../utils/catalog');

const labels = { prep: '制作准备', steps: '分步制作', done: '制作完成' };
const two = value => String(value).padStart(2, '0');

Page({
  data: { allowed: false, mode: 'prep', title: '制作准备', recipe: null, servings: 1, materials: [], toolsReady: false, ready: false },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    this.setData({ allowed: true });
    if (options.mode === 'steps') {
      const current = store.session();
      if (current) this.showSession(current);
      return;
    }
    const trial = options.trial === '1';
    const state = store.read();
    const draft = trial ? state.drafts.find(item => item.id === options.id) : null;
    const recipe = trial ? (draft ? catalog.decorate(draft, state.profile) : null) : store.recipeById(options.id);
    const servings = Math.min(4, Math.max(1, Number(options.servings) || 1));
    this.setData({ recipe, servings, trial, materials: recipe ? catalog.materialsFor(recipe, servings) : [] });
  },
  onShow() {
    if (this.data.mode === 'steps') this.startUpdates();
    if (this.data.mode === 'done') this.updateRecord();
  },
  onHide() { this.stopUpdates(); },
  onUnload() { this.stopUpdates(); },
  setMode(mode) { this.setData({ mode, title: labels[mode] }); wx.pageScrollTo({ scrollTop: 0, duration: 0 }); },
  toggleMaterial(event) {
    const materials = this.data.materials.map(item => item.id === event.currentTarget.dataset.id ? { ...item, checked: !item.checked } : item);
    this.setData({ materials, ready: this.data.toolsReady && materials.every(item => item.checked) });
  },
  toggleTools() {
    const toolsReady = !this.data.toolsReady;
    this.setData({ toolsReady, ready: toolsReady && this.data.materials.every(item => item.checked) });
  },
  begin() {
    if (!this.data.ready) return;
    const existing = store.session();
    if (existing) return this.showSession(existing);
    const { displayCover, creator, ...recipe } = this.data.recipe;
    recipe.steps = recipe.steps.map(({ displayImage, ...step }) => step);
    if (creator) {
      const { avatarImage, ...identity } = creator;
      recipe.creator = identity;
    }
    const current = {
      id: store.id(), recipe: store.clone(recipe), servings: this.data.servings,
      trial: this.data.trial, index: 0, confirmed: [], timers: {}
    };
    store.saveSession(current);
    this.showSession(current);
  },
  showSession(current) {
    this.current = current;
    this.setMode('steps');
    this.renderStep();
    this.startUpdates();
    if (current.recipe.ownerId) store.fetchRecipe(current.recipe.id).then(() => {
      if (this.current?.id === current.id && this.data.mode === 'steps') this.renderStep();
    }).catch(() => {});
  },
  renderStep() {
    const current = this.current;
    const step = current.recipe.steps[current.index];
    const live = current.trial ? null : store.recipeById(current.recipe.id);
    const images = live?.version === current.recipe.version ? live : current.recipe;
    const displayStep = images.steps.find(item => item.id === step.id) || step;
    this.setData({
      recipe: current.recipe, servings: current.servings, step,
      stepPhoto: catalog.stepImageFor(images, displayStep), resultPhoto: catalog.coverFor(images),
      stepNumber: `${two(current.index + 1)} / ${two(current.recipe.steps.length)}`,
      progress: current.recipe.steps.map((item, index) => ({ ...item, done: current.confirmed.includes(item.id), active: index === current.index })),
      usages: catalog.usagesFor(current.recipe, step, current.servings).map(item => `${item.name} ${item.amount}`).join(' · '),
      index: current.index, last: current.index === current.recipe.steps.length - 1
    });
    this.tick();
  },
  startUpdates() {
    if (!this.current || this.interval) return;
    wx.setKeepScreenOn({ keepScreenOn: true });
    this.tick();
    this.interval = setInterval(() => this.tick(), 300);
  },
  stopUpdates() {
    if (!this.interval) return;
    clearInterval(this.interval);
    this.interval = null;
    wx.setKeepScreenOn({ keepScreenOn: false });
  },
  timer() {
    const step = this.current.recipe.steps[this.current.index];
    return this.current.timers[step.id] || { remaining: step.seconds, deadline: 0 };
  },
  remaining(timer) {
    return timer.deadline ? Math.max(0, Math.ceil((timer.deadline - Date.now()) / 1000)) : timer.remaining;
  },
  tick() {
    const timer = this.timer();
    const remaining = this.remaining(timer);
    if (timer.deadline && !remaining) {
      this.updateTimer({ remaining: 0, deadline: 0 });
      wx.vibrateShort({ type: 'light' });
      wx.showToast({ title: '计时结束', icon: 'none' });
      return;
    }
    const digits = `${two(Math.floor(remaining / 60))}:${two(remaining % 60)}`;
    const timerLabel = timer.deadline ? '暂停' : remaining ? (remaining === this.data.step.seconds ? '开始计时' : '继续') : '重新计时';
    if (digits !== this.data.digits || timerLabel !== this.data.timerLabel) this.setData({ digits, timerLabel, timerReset: remaining !== this.data.step.seconds || !!timer.deadline });
  },
  updateTimer(value) {
    this.current.timers[this.data.step.id] = value;
    store.saveSession(this.current);
    this.tick();
  },
  toggleTimer() {
    const timer = this.timer();
    if (timer.deadline) return this.updateTimer({ remaining: this.remaining(timer), deadline: 0 });
    const remaining = timer.remaining || this.data.step.seconds;
    this.updateTimer({ remaining, deadline: Date.now() + remaining * 1000 });
  },
  resetTimer() { this.updateTimer({ remaining: this.data.step.seconds, deadline: 0 }); },
  pauseTimer() {
    const timer = this.timer();
    if (timer.deadline) this.updateTimer({ remaining: this.remaining(timer), deadline: 0 });
  },
  setStep(index) {
    this.pauseTimer();
    this.current.index = index;
    store.saveSession(this.current);
    this.renderStep();
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },
  previous() { if (this.current.index > 0) this.setStep(this.current.index - 1); },
  chooseStep(event) {
    const { index } = event.currentTarget.dataset;
    const reachable = this.current.recipe.steps.slice(0, index).every(step => this.current.confirmed.includes(step.id));
    if (reachable && index !== this.current.index) this.setStep(index);
  },
  next() {
    const current = this.current;
    if (!current || this.data.mode !== 'steps') return;
    const step = current.recipe.steps[current.index];
    if (!current.confirmed.includes(step.id)) current.confirmed.push(step.id);
    if (!this.data.last) return this.setStep(current.index + 1);
    const record = store.complete(current);
    if (!record) return;
    this.stopUpdates();
    this.current = null;
    this.completedId = record.id;
    this.setMode('done');
    this.setData({ record });
  },
  updateRecord() {
    const record = store.read().lastCompletion;
    if (record?.id === this.completedId) this.setData({ record });
  },
  save() {
    nav.requireLogin(() => { store.saveCompletion(this.completedId); this.updateRecord(); });
  },
  comments() { nav.go('social', { mode: 'comments', id: this.data.recipe.id }); },
  home() { wx.switchTab({ url: '/pages/home/index' }); },
  goBack() {
    if (this.data.mode !== 'steps' || !this.current) {
      if (getCurrentPages().length > 1) wx.navigateBack();
      else this.home();
      return;
    }
    wx.showActionSheet({
      itemList: ['保留进度并退出', '放弃这次制作'],
      success: result => {
        if (result.tapIndex === 0) {
          this.pauseTimer();
          wx.navigateBack();
          return;
        }
        wx.showModal({
          title: '放弃这次制作？', content: '这次制作进度将被清除。', confirmText: '放弃',
          success: answer => {
            if (answer.confirm) { store.saveSession(null); wx.navigateBack(); }
          }
        });
      }
    });
  }
});
