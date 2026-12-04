const assert = require('node:assert/strict');
const test = require('node:test');
const cloud = require('../miniprogram/utils/cloud');
const store = require('../miniprogram/utils/store');

test('头像同步后本人资料覆盖旧创作者快照，已过期的配方请求也不会覆盖新头像', async t => {
  const storage = new Map();
  global.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key)
  };
  const avatar = 'cloud://fixture/private/system/new-avatar.jpg';
  const profile = { name: '测试账号', bio: '', avatar };
  const official = { id: 'official', name: '调酒实验室', avatar: '调' };
  const oldCreator = { id: 'system', name: '调酒实验室', avatarImage: '', profileVersion: 1 };
  const cachedRecipe = { id: 'citrus', ownerId: 'system', author: 'me', official: true, visibility: 'published', creator: oldCreator, tastes: [] };
  const otherRecipe = { id: 'other-recipe', ownerId: 'other', author: 'other', creator: { id: 'other', avatarImage: '/new-other.jpg' } };
  let finishOldCatalog;
  let loads = 0;
  t.mock.method(cloud, 'call', async (action, data, options) => {
    switch (action) {
      case 'register': return { systemAdmin: options.session === 'system' };
      case 'snapshot': return { accountId: options.session, state: { profile: { ...profile, avatar: `/saved-${options.session}.jpg` } }, versions: { profile: 1 }, notices: [] };
      case 'myRecipes': return { published: [cachedRecipe], status: [] };
      case 'getRecipe': return { recipe: cachedRecipe };
      case 'sync': return { versions: { profile: 2 }, conflicts: [] };
      case 'listPublished': {
        if (++loads === 1) return new Promise(resolve => { finishOldCatalog = resolve; });
        return { recipes: [cachedRecipe, otherRecipe] };
      }
      default: assert.fail(action);
    }
  });

  await store.connectCloud('system');
  await store.refreshMyRecipes();
  assert.equal(store.withCurrentProfile(official).avatarImage, '/saved-system.jpg');
  assert.equal(store.recipeById('dark-cherry').creator.avatarImage, '/saved-system.jpg');
  const oldCatalog = store.refreshCatalog();
  store.write({ profile });
  await store.flushCloud();
  await store.refreshCatalog();
  finishOldCatalog({ recipes: [cachedRecipe, { ...otherRecipe, creator: { id: 'other', avatarImage: '/old-other.jpg' } }] });
  await oldCatalog;

  assert.equal(store.withCurrentProfile(oldCreator).avatarImage, avatar);
  assert.equal(store.recipes().find(item => item.id === 'citrus').creator.avatarImage, avatar);
  assert.equal((await store.fetchRecipe('citrus')).creator.avatarImage, avatar);
  assert.equal(store.recipes().find(item => item.id === 'other-recipe').creator.avatarImage, '/new-other.jpg');
  const newerCreator = { ...oldCreator, avatarImage: '/newer-device.jpg', profileVersion: 3 };
  assert.equal(store.withCurrentProfile(newerCreator), newerCreator);

  await store.connectCloud('ordinary');
  assert.equal(store.withCurrentProfile(official), official);
  assert.equal(store.withCurrentProfile({ id: 'ordinary', avatarImage: '/stale.jpg' }).avatarImage, '/saved-ordinary.jpg');
  assert.equal(store.withCurrentProfile(newerCreator), newerCreator);
});
