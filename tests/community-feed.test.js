const assert = require('node:assert/strict');
const test = require('node:test');
const catalog = require('../miniprogram/utils/catalog');
const store = require('../miniprogram/utils/store');

function loadPage(path, data) {
  let definition;
  globalThis.Page = page => { definition = page; };
  require(path);
  return {
    ...definition,
    data: { ...definition.data, ...data },
    setData(patch) { Object.assign(this.data, patch); }
  };
}

test('品鉴室用公开的官方配方初始化推荐、最新和搜索结果，云端数据按配方 ID 合并', async () => {
  const ownerId = 'a'.repeat(64);
  const cloudRecipe = {
    ...catalog.recipes[0], ownerId, builtIn: true, official: true, visibility: 'published',
    creator: { id: ownerId, name: '调酒实验室' }, name: '云端柑橘气泡'
  };
  const newRecipe = { ...cloudRecipe, id: 'official-next', builtIn: false, name: '官方测试调饮', newest: 100 };
  globalThis.wx = {
    getStorageSync() { return ''; },
    cloud: {
      async callFunction() { return { result: { ok: true, recipes: [cloudRecipe, newRecipe] } }; }
    }
  };

  const feed = loadPage('../miniprogram/pages/community/index', {});
  feed.refresh();
  assert.equal(feed.data.items.length, catalog.recipes.length);
  assert.ok(feed.data.items.every(item => item.official));

  await store.refreshCatalog(true);
  for (const mode of ['推荐', '最新']) {
    feed.setData({ mode });
    feed.refresh();
    assert.equal(feed.data.items.length, catalog.recipes.length + 1);
    assert.equal(feed.data.items.filter(item => item.id === cloudRecipe.id).length, 1);
    assert.equal(feed.data.items.find(item => item.id === cloudRecipe.id).name, cloudRecipe.name);
    assert.equal(feed.data.items[0].id, newRecipe.id);
  }

  const search = loadPage('../miniprogram/pages/find/index', { scope: 'community' });
  search.search('经典尼格罗尼');
  assert.deepEqual(search.data.items.map(item => item.id), ['negroni']);
});
