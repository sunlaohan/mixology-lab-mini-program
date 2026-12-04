const assert = require('node:assert/strict');
const test = require('node:test');
const nav = require('../miniprogram/utils/nav');
const store = require('../miniprogram/utils/store');

const definitions = {};
for (const path of ['recipe', 'social', 'account', 'library', 'editor', 'profile']) {
  globalThis.Page = definition => { definitions[path] = definition; };
  require(`../miniprogram/pages/${path}/index`);
}

function page(path, methods = {}) {
  const definition = definitions[path];
  return {
    ...definition,
    ...methods,
    data: { ...definition.data },
    setData(patch) { Object.assign(this.data, patch); }
  };
}

function setup(t) {
  const state = { loggedIn: false };
  const data = { loginAction: null, restoringAccount: false };
  const locations = [];
  const pages = [];
  t.mock.method(store, 'read', () => state);
  globalThis.getApp = () => ({ globalData: data });
  globalThis.getCurrentPages = () => pages;
  globalThis.wx = {
    navigateTo({ url }) { locations.push(url); },
    navigateBack({ success }) { pages.pop(); success(); },
    redirectTo({ url, success }) { locations.push(url); success?.(); },
    getWindowInfo: () => ({ statusBarHeight: 44, windowHeight: 800, windowWidth: 390 }),
    getMenuButtonBoundingClientRect: () => ({ height: 32, top: 50, left: 290 })
  };
  return { state, data, locations, pages };
}

test('访客点击配方或评论先进入登录，登录后的回调保留目标和回复参数', async t => {
  const { state, data, locations, pages } = setup(t);
  for (const { open, target } of [
    { open: () => nav.recipe('citrus'), target: '/pages/recipe/index?id=citrus' },
    { open: () => nav.recipeComments('citrus', 'comment-1'), target: '/pages/recipe/index?id=citrus&comments=1&reply=comment-1' }
  ]) {
    state.loggedIn = false;
    open();
    assert.equal(locations.at(-1), '/pages/account/index?mode=login');
    const login = page('account');
    pages.push({}, login);
    state.loggedIn = true;
    await login.finishSignIn();
    assert.equal(locations.at(-1), target);
    assert.equal(data.loginAction, null);
    open();
    assert.equal(locations.at(-1), target);
  }
});

test('我的页面的设置与隐私和帮助与反馈要求登录，并在登录后打开所选页面', async t => {
  const { state, data, locations, pages } = setup(t);
  const profile = page('profile');
  for (const mode of ['settings', 'help']) {
    const entry = { currentTarget: { dataset: { path: 'account', mode } } };
    const target = `/pages/account/index?mode=${mode}`;

    state.loggedIn = false;
    profile.open(entry);
    assert.equal(locations.at(-1), '/pages/account/index?mode=login');

    const login = page('account');
    pages.splice(0, pages.length, profile, login);
    state.loggedIn = true;
    await login.finishSignIn();
    assert.equal(locations.at(-1), target);
    assert.equal(data.loginAction, null);

    const before = locations.length;
    profile.open(entry);
    assert.deepEqual(locations.slice(before), [target]);
  }
});

test('直接进入配方或评论时等待会话恢复，未登录时保留目标供登录后打开', async t => {
  const { state, data, locations, pages } = setup(t);
  let loads = 0;
  for (const [options, target] of [
    [{ id: 'citrus' }, '/pages/recipe/index?id=citrus'],
    [{ id: 'citrus', comments: '1', reply: 'comment-1' }, '/pages/recipe/index?id=citrus&comments=1&reply=comment-1']
  ]) {
    state.loggedIn = false;
    data.restoringAccount = true;
    const content = page('recipe', { loadRecipe() { loads++; } });
    const priorNavigations = locations.length;
    const priorLoads = loads;
    content.onLoad(options);
    content.onShow();
    assert.equal(content.data.allowed, false);
    assert.equal(locations.length, priorNavigations);
    assert.equal(loads, priorLoads);

    data.restoringAccount = false;
    content.onShow();
    content.onShow();
    assert.equal(locations.length, priorNavigations + 1);
    const loginUrl = new URL(locations.at(-1), 'https://mini.test');
    const destination = nav.loginDestination(loginUrl.searchParams.get('next'));
    assert.equal(destination, target);
    assert.equal(loads, priorLoads);

    const login = page('account', { destinationAfterLogin: destination });
    pages[0] = login;
    state.loggedIn = true;
    await login.finishSignIn();
    assert.equal(locations.at(-1), target);
    content.onShow();
    assert.equal(content.data.allowed, true);
    assert.equal(loads, priorLoads + 1);
  }
});

test('旧评论页链接跳转到配方详情并保留回复参数', t => {
  const { locations } = setup(t);
  page('social').onLoad({ mode: 'comments', id: 'citrus', reply: 'comment-1' });
  assert.deepEqual(locations, ['/pages/recipe/index?id=citrus&comments=1&reply=comment-1']);
});

test('我的配方进入管理详情，删除需确认，编辑打开已发布配方修订', async t => {
  const { state, locations, pages } = setup(t);
  state.loggedIn = true;
  const entry = { currentTarget: { dataset: { id: 'grapefruit' } } };
  const library = page('library', { route: 'pages/library/index' });
  library.onLoad({ mode: 'manage' });
  library.open(entry);
  assert.equal(locations.at(-1), '/pages/recipe/index?id=grapefruit&mode=manage');
  nav.recipe('grapefruit');
  assert.equal(locations.at(-1), '/pages/recipe/index?id=grapefruit');

  const content = page('recipe', {
    refresh(recipe) { this.setData({ recipe }); }
  });
  pages.push(library, content);
  t.mock.method(store, 'fetchRecipe', async (id, options) => {
    assert.equal(id, 'grapefruit');
    assert.equal(options.manage, true);
    return { id, canManage: true };
  });
  content.onLoad({ id: 'grapefruit', mode: 'manage' });
  await content.loadRecipe();
  content.editManagedRecipe();
  assert.equal(locations.at(-1), '/pages/editor/index?recipeId=grapefruit');

  const editor = page('editor');
  pages.push(editor);
  wx.navigateBack = ({ delta }) => { pages.splice(-delta); };
  editor.manage();
  assert.deepEqual(pages, [library]);
  pages.push(content);

  let modal;
  let deleted = 0;
  wx.showModal = options => { modal = options; };
  wx.navigateBack = () => pages.pop();
  t.mock.method(store, 'accountId', () => 'owner');
  t.mock.method(store, 'removeRecipe', async id => {
    assert.equal(id, 'grapefruit');
    deleted++;
    return true;
  });
  content.deleteManagedRecipe();
  assert.equal(modal.title, '删除这份配方？');
  await modal.success({ confirm: false });
  assert.equal(deleted, 0);
  await modal.success({ confirm: true });
  assert.equal(deleted, 1);
  assert.equal(pages.at(-1), library);
});
