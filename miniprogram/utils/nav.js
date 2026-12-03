const store = require('./store');

function go(path, params = {}) {
  const query = Object.keys(params).map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`).join('&');
  wx.navigateTo({ url: `/pages/${path}/index${query ? '?' + query : ''}` });
}

function admit(page, options = page.routeOptions || {}) {
  if (store.read().age === 'adult') return true;
  const query = Object.keys(options).map(key => `${encodeURIComponent(key)}=${encodeURIComponent(options[key])}`).join('&');
  getApp().globalData.pendingPath = `/${page.route}${query ? '?' + query : ''}`;
  wx.reLaunch({ url: '/pages/account/index?mode=age' });
  return false;
}

function showTab(page, selected) {
  if (!admit(page)) return false;
  const tab = page.getTabBar && page.getTabBar();
  if (tab) tab.setData({ selected, unread: store.unread() });
  return true;
}

function requireLogin(action) {
  if (store.read().loggedIn) {
    action();
    return;
  }
  getApp().globalData.loginAction = action;
  go('account', { mode: 'login' });
}

function recipe(id) {
  go('recipe', { id });
}

function dateLabel(timestamp) {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

module.exports = { go, admit, showTab, requireLogin, recipe, dateLabel };
