const assert = require('node:assert/strict');
const { test } = require('node:test');
const cloud = require('../miniprogram/utils/cloud');
const store = require('../miniprogram/utils/store');

test('主动登录使用自己的会话，自动恢复成功或失败都不会覆盖它', async t => {
  const storage = new Map();
  global.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key)
  };
  const preference = `omm-local-v1:remember-cloud:${cloud.envId}`;
  store.write({ age: 'adult' });

  for (const expired of [false, true]) {
    await t.test(expired ? '自动恢复会话失效' : '自动恢复旧账号', async subtest => {
      const snapshots = [];
      const restored = 'remembered-session';
      const signedIn = 'manual-session';
      let completeRestore;
      const restoreResponse = new Promise(resolve => { completeRestore = resolve; });
      storage.set(preference, restored);
      subtest.mock.method(cloud, 'call', async (action, _, { session }) => {
        if (action === 'register') return { moderator: false };
        assert.equal(action, 'snapshot');
        snapshots.push(session);
        if (session === restored) {
          await restoreResponse;
          if (expired) throw Object.assign(new Error('登录已失效'), { code: 'AUTH_SESSION_EXPIRED' });
        }
        return { accountId: session, state: {}, versions: {}, notices: [] };
      });

      const restoring = store.restoreCloud();
      const restoreResult = expired ? assert.rejects(restoring, { code: 'AUTH_SESSION_EXPIRED' }) : restoring;
      const login = store.connectCloud(signedIn);
      assert.equal(store.connectCloud(signedIn), login);
      completeRestore();
      await Promise.all([restoreResult, login]);
      assert.deepEqual(snapshots, [restored, signedIn]);
      assert.equal(store.accountId(), signedIn);
      assert.equal(storage.get(preference), signedIn);
    });
  }
});
