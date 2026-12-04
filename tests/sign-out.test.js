const assert = require('node:assert/strict');
const { test } = require('node:test');
const cloud = require('../miniprogram/utils/cloud');

const preference = `omm-local-v1:remember-cloud:${cloud.envId}`;
const cacheKey = id => `omm-local-v1:cloud:${cloud.envId}:${id}`;

function setup(t, callbacks = {}) {
  const filename = require.resolve('../miniprogram/utils/store');
  delete require.cache[filename];
  const store = require(filename);
  const storage = new Map();
  const transcripts = [];
  const dialogs = [];
  globalThis.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    showModal: options => dialogs.push(options)
  };
  t.mock.method(cloud, 'call', async (action, data, options) => {
    transcripts.push({ action, data, session: options?.session });
    if (action === 'register') return { systemAdmin: false };
    if (action === 'snapshot') return { accountId: options.session.split('-')[0], state: {}, versions: {}, notices: [] };
    if (callbacks[action]) return callbacks[action](data, options);
    assert.fail('未知测试调用 ' + action);
  });
  return { store, storage, transcripts, dialogs };
}

test('同步完成后撤销当前会话并清理缓存，连续退出只进行一次', async t => {
  const { store, storage, transcripts } = setup(t, {
    sync: () => ({ conflicts: [], versions: { favorites: 1 } }),
    accountSignOut: () => ({ ok: true })
  });
  await store.connectCloud('owner-session');
  store.write({ favorites: ['citrus'] });
  const pending = store.disconnectCloud();
  assert.equal(store.disconnectCloud(), pending);
  await pending;
  assert.deepEqual(transcripts.map(request => request.action), ['register', 'snapshot', 'sync', 'accountSignOut']);
  assert.equal(transcripts.at(-1).session, 'owner-session');
  assert.equal(storage.has(cacheKey('owner')), false);
  assert.equal(storage.has(preference), false);
  assert.equal(store.read().loggedIn, false);
});

test('同步和撤销失败仍退出本机，待同步内容只在同一账号下恢复', async t => {
  let offline = true;
  const { store, storage } = setup(t, {
    sync: ({ changes }) => {
      if (offline) throw new Error('网络暂不可用');
      assert.deepEqual(changes.favorites.value, ['citrus']);
      return { conflicts: [], versions: { favorites: 1 } };
    },
    accountSignOut: () => {
      if (offline) throw new Error('无法连接云端');
      return { ok: true };
    }
  });
  await store.connectCloud('owner-offline');
  store.write({ favorites: ['citrus'] });
  await store.disconnectCloud();
  assert.equal(store.read().loggedIn, false);
  assert.deepEqual(store.read().favorites, []);
  assert.equal(storage.has(preference), false);
  assert.deepEqual(storage.get(cacheKey('owner')).state.favorites, ['citrus']);
  assert.ok(storage.get(cacheKey('owner')).dirty.favorites);

  offline = false;
  await store.connectCloud('other-online');
  assert.deepEqual(store.read().favorites, []);
  await store.disconnectCloud();

  await store.connectCloud('owner-online');
  assert.deepEqual(store.read().favorites, ['citrus']);
  await store.flushCloud();
  assert.deepEqual(storage.get(cacheKey('owner')).dirty, {});
});

test('退出时遇到同步冲突保留本机修改，重新登录后继续处理', async t => {
  const { store, storage, dialogs } = setup(t, {
    sync: () => ({ conflicts: ['favorites'], state: { favorites: ['fizz'] }, versions: { favorites: 2 } }),
    accountSignOut: () => ({ ok: true })
  });
  await store.connectCloud('owner-first');
  store.write({ favorites: ['citrus'] });
  await store.disconnectCloud();
  assert.equal(store.read().loggedIn, false);
  assert.equal(dialogs.length, 0);
  assert.ok(storage.get(cacheKey('owner')).dirty.favorites);

  await store.connectCloud('owner-second');
  await store.flushCloud();
  assert.equal(dialogs.length, 1);
  assert.deepEqual(store.read().favorites, ['citrus']);
});
