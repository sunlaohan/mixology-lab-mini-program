const assert = require('node:assert/strict');
const test = require('node:test');

const themePath = require.resolve('../miniprogram/utils/theme');
const key = 'mixology:appearance';

function loadTheme(storage) {
  globalThis.wx = {
    getStorageSync: name => storage.get(name),
    setStorageSync: (name, value) => storage.set(name, value)
  };
  delete require.cache[themePath];
  return require(themePath);
}

function createPage(themedPage, definition = {}) {
  let page;
  globalThis.Page = config => {
    page = {
      ...config,
      data: { ...config.data },
      setData(patch) { Object.assign(this.data, patch); }
    };
  };
  themedPage(definition);
  return page;
}

test('主题切换立即应用，返回已打开页面或重启小程序后会使用已保存的主题', () => {
  const storage = new Map([[key, 'unknown']]);
  const { themedPage, selectTheme } = loadTheme(storage);
  const home = createPage(themedPage, {
    onLoad(options) { this.setData({ options }); },
    onShow() { this.setData({ shownTheme: this.data.theme.mode }); }
  });
  home.onLoad({ initial: true });
  home.onShow();
  assert.deepEqual(home.data.options, { initial: true });
  assert.equal(home.data.shownTheme, 'dark');

  const settings = createPage(themedPage);
  selectTheme(settings, 'light');
  assert.equal(settings.data.theme.mode, 'light');
  assert.equal(settings.data.theme.front, '#000000');
  assert.equal(storage.get(key), 'light');
  home.onShow();
  assert.equal(home.data.shownTheme, 'light');

  const restarted = loadTheme(storage);
  const firstPage = createPage(restarted.themedPage);
  firstPage.onLoad();
  assert.equal(firstPage.data.theme.mode, 'light');
  restarted.selectTheme(firstPage, 'dark');
  assert.equal(firstPage.data.theme.front, '#ffffff');
  assert.equal(storage.get(key), 'dark');
});

test('主题保存失败时继续显示原有主题', () => {
  const storage = new Map([[key, 'dark']]);
  const { themedPage, selectTheme } = loadTheme(storage);
  const settings = createPage(themedPage);
  wx.setStorageSync = () => { throw new Error('storage unavailable'); };
  assert.throws(() => selectTheme(settings, 'light'), /storage unavailable/);
  settings.onShow();
  assert.equal(settings.data.theme.mode, 'dark');
  assert.equal(storage.get(key), 'dark');
});
