const assert = require('node:assert/strict');
const test = require('node:test');
const store = require('../miniprogram/utils/store');

let definition;
globalThis.Page = page => { definition = page; };
require('../miniprogram/pages/messages/index');

test('恢复账号与消息加载重叠时，共用请求并及时收起骨架', async t => {
  t.mock.method(store, 'accountId', () => '');
  const app = { globalData: { restoringAccount: true } };
  globalThis.getApp = () => app;
  let finish;
  const page = {
    ...definition,
    data: { ...definition.data },
    setData(patch) { Object.assign(this.data, patch); },
    reload() { return new Promise(resolve => { finish = resolve; }); }
  };

  const first = page.loadMessages();
  assert.equal(page.data.restoringAccount, true);
  assert.equal(page.data.loadingMessages, true);
  app.globalData.restoringAccount = false;
  assert.equal(page.loadMessages(), first);
  assert.equal(page.data.restoringAccount, false);

  finish();
  await first;
  assert.equal(page.data.loadingMessages, false);
  assert.equal(page.messageLoad, null);
});
