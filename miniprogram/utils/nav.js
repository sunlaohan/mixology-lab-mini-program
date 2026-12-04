const store = require('./store');

function pageUrl(path, params = {}) {
  const query = Object.keys(params).map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`).join('&');
  return `/pages/${path}/index${query ? '?' + query : ''}`;
}

function go(path, params = {}) {
  if (path === 'social' && params.mode === 'comments') return recipeComments(params.id, params.reply);
  const open = () => wx.navigateTo({ url: pageUrl(path, params) });
  const protectedRoute = path === 'recipe';
  return protectedRoute && !getApp().globalData.restoringAccount ? requireLogin(open) : open();
}

function protectPage(page, path, options) {
  if (store.read().loggedIn) return true;
  if (page.data.allowed) page.setData({ allowed: false });
  const data = getApp().globalData;
  if (data.restoringAccount || page.redirectingForLogin) return false;
  page.redirectingForLogin = true;
  data.loginAction = null;
  const url = pageUrl('account', { mode: 'login', next: pageUrl(path, options) });
  wx.redirectTo({ url, fail: () => wx.reLaunch({ url, fail: () => { page.redirectingForLogin = false; } }) });
  return false;
}

function loginDestination(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = value.startsWith('/') ? value : decodeURIComponent(value);
    return /^\/pages\/(recipe|social)\/index\?/.test(url) ? url : '';
  } catch (error) {
    return '';
  }
}

function showTab(page, selected) {
  const tab = page.getTabBar && page.getTabBar();
  if (tab) tab.setData({ selected, unread: store.unread(), themeStyle: page.data.theme?.style || '' });
}

function requireLogin(action) {
  if (store.read().loggedIn) {
    return action();
  }
  getApp().globalData.loginAction = action;
  return go('account', { mode: 'login' });
}

function recipe(id) {
  go('recipe', { id });
}

function recipeComments(id, reply, replace = false) {
  const params = { id, comments: '1', ...(reply ? { reply } : {}) };
  if (replace) return wx.redirectTo({ url: pageUrl('recipe', params) });
  return go('recipe', params);
}

function dateLabel(timestamp) {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

module.exports = { go, showTab, requireLogin, protectPage, loginDestination, recipe, recipeComments, dateLabel };
