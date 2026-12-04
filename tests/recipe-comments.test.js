const assert = require('node:assert/strict');
const test = require('node:test');
const cloud = require('../miniprogram/utils/cloud');

let definition;
globalThis.Component = options => { definition = options; };
require('../miniprogram/components/recipe-comments/index');

const fixtures = Array.from({ length: 26 }, (_, index) => ({ id: `comment-${index}`, status: 'approved' }));

function createComments() {
  return {
    ...definition.methods,
    data: { ...definition.data, recipeId: 'citrus' },
    setData(patch) { Object.assign(this.data, patch); }
  };
}

test('首次展示 4 条，每次追加 10 条，最后一批完成后隐藏查看更多', async t => {
  const calls = [];
  t.mock.method(cloud, 'call', async (action, options) => {
    assert.equal(action, 'comments');
    calls.push(options);
    const start = options.before?.offset || 0;
    const end = start + options.limit;
    return { items: fixtures.slice(start, end), nextCursor: end < fixtures.length ? { offset: end } : null };
  });
  const comments = createComments();
  await comments.load();
  assert.deepEqual(comments.data.items, fixtures.slice(0, 4));
  await Promise.all([comments.more(), comments.more()]);
  assert.deepEqual(comments.data.items, fixtures.slice(0, 14));
  assert.equal(comments.data.hasMore, true);
  await comments.more();
  assert.equal(comments.data.items.length, 24);
  await comments.more();
  assert.deepEqual(comments.data.items, fixtures);
  assert.equal(comments.data.hasMore, false);
  await comments.more();
  assert.deepEqual(calls.map(options => options.limit), [4, 10, 10, 10]);
});

test('旧云函数返回的完整列表仍然按 4 条和每次 10 条展开', async t => {
  const call = t.mock.method(cloud, 'call', async () => ({ items: [...fixtures, { id: 'removed', status: 'removed' }] }));
  const comments = createComments();
  await comments.load();
  assert.equal(comments.data.items.length, 4);
  assert.equal(comments.data.hasMore, true);
  await comments.more();
  assert.equal(comments.data.items.length, 14);
  await comments.more();
  await comments.more();
  assert.deepEqual(comments.data.items, fixtures);
  assert.equal(comments.data.hasMore, false);
  assert.equal(call.mock.callCount(), 1);
});

test('长按仅允许删除自己的评论，确认后清除该评论及其回复', async t => {
  let confirm = false;
  const dialogs = [];
  globalThis.wx = { showModal: async options => { dialogs.push(options); return { confirm }; } };
  globalThis.getCurrentPages = () => [];
  const other = { id: 'other', own: false };
  const items = [other, { id: 'root', own: true }, { id: 'reply', own: false, reply: { id: 'root' } }];
  const calls = [];
  const call = t.mock.method(cloud, 'call', async (action, options) => {
    calls.push([action, options.id]);
    if (action === 'comments') return { items: [other], nextCursor: null };
  });
  const comments = createComments();
  comments.active = true;
  comments.setData({ items, replyTo: { id: 'root' } });
  const longPress = id => comments.remove({ currentTarget: { dataset: { id } } });
  await longPress('other');
  assert.equal(dialogs.length, 0);
  await longPress('root');
  assert.equal(dialogs[0].content, '这条评论下的所有回复也会一并删除。');
  assert.equal(call.mock.callCount(), 0);
  assert.deepEqual(comments.data.items, items);
  confirm = true;
  await longPress('root');
  assert.deepEqual(calls, [['removeComment', 'root'], ['comments', 'citrus']]);
  assert.deepEqual(comments.data.items, [other]);
  assert.equal(comments.data.replyTo, null);
});
