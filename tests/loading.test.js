const assert = require('node:assert/strict');
const test = require('node:test');
const { withLoading, clearLoading } = require('../miniprogram/utils/loading');

globalThis.getCurrentPages = () => [];
globalThis.wx = { showLoading() {}, hideLoading() {} };

function pending() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function setup(t) {
  const calls = [];
  const page = {};
  let current = page;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'getCurrentPages', () => [current]);
  t.mock.method(wx, 'showLoading', options => calls.push(['show', options]));
  t.mock.method(wx, 'hideLoading', options => calls.push(['hide', options]));
  return { calls, page, navigate: () => { current = {}; } };
}

test('快速返回时跳过原生提示，慢请求失败后收起提示并保留错误', async t => {
  const { calls } = setup(t);
  assert.equal(await withLoading('正在登录', () => Promise.resolve('ok')), 'ok');
  t.mock.timers.tick(300);
  assert.deepEqual(calls, []);

  const request = pending();
  const result = withLoading('正在创建账号', () => request.promise);
  t.mock.timers.tick(300);
  assert.deepEqual(calls, [['show', { title: '正在创建账号', mask: true }]]);
  request.reject(new Error('网络错误'));
  await assert.rejects(result, /网络错误/);
  assert.deepEqual(calls.at(-1), ['hide', { noConflict: true }]);
});

test('重叠请求共用提示，较早的请求结束时保留仍在进行的提示', async t => {
  const { calls } = setup(t);
  const read = pending();
  const write = pending();
  const reading = withLoading('正在加载消息', () => read.promise, { mask: false });
  t.mock.timers.tick(300);
  const writing = withLoading('正在发送消息', () => write.promise);
  t.mock.timers.tick(300);
  read.resolve();
  await reading;
  assert.deepEqual(calls, [
    ['show', { title: '正在加载消息', mask: false }],
    ['show', { title: '正在发送消息', mask: true }]
  ]);
  write.resolve();
  await writing;
  assert.deepEqual(calls.at(-1), ['hide', { noConflict: true }]);
});

test('离开页面时关闭已显示的提示，并清除该页尚未触发的提示', async t => {
  const { calls, page, navigate } = setup(t);
  const old = pending();
  const shown = withLoading('正在加载配方', () => old.promise, { mask: false });
  t.mock.timers.tick(300);
  const waiting = withLoading('正在加载心得', () => old.promise, { mask: false });
  clearLoading(page);
  navigate();
  const next = pending();
  const active = withLoading('正在登录', () => next.promise);
  t.mock.timers.tick(300);
  old.resolve();
  await Promise.all([shown, waiting]);
  assert.deepEqual(calls, [
    ['show', { title: '正在加载配方', mask: false }],
    ['hide', { noConflict: true }],
    ['show', { title: '正在登录', mask: true }]
  ]);
  next.resolve();
  await active;
});
