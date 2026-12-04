const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { createCommunity } = require('../cloudfunctions/mixologyAccount/community');
const { createAdministration } = require('../cloudfunctions/mixologyAccount/administration');
const builtInRecipes = require('../cloudfunctions/mixologyAccount/built-in-recipes.json');
const catalog = require('../miniprogram/utils/catalog');
const { noticeGroups } = require('../miniprogram/utils/message-view');

const authorId = 'a'.repeat(64);
const readerId = 'b'.repeat(64);
const reviewerId = 'c'.repeat(64);

function fixture(systemAccount = reviewerId) {
  const state = new Map();
  const matches = (item, filter) => filter.any ? filter.any.some(part => matches(item, part)) :
    Object.entries(filter).every(([key, value]) => {
      const field = key.split('.').reduce((current, name) => current?.[name], item);
      if (value?.operation === 'lt') return field < value.value;
      if (value?.operation === 'in') return value.values.includes(field);
      return field === value;
    });
  function collection(name) {
    if (!state.has(name)) state.set(name, new Map());
    const documents = state.get(name);
    return {
      where(filter) {
        let limit = Infinity;
        const sorts = [];
        let offset = 0;
        const result = () => {
          const values = [...documents.values()].filter(item => matches(item, filter));
          values.sort((a, b) => {
            for (const { key, order } of sorts) {
              if (a[key] !== b[key]) return (a[key] > b[key] ? 1 : -1) * (order === 'asc' ? 1 : -1);
            }
            return 0;
          });
          return structuredClone(values.slice(offset, offset + limit));
        };
        return {
          limit(count) { limit = count; return this; },
          orderBy(key, order) { sorts.push({ key, order }); return this; },
          skip(count) { offset = count; return this; },
          async get() { return { data: result() }; },
          async count() { return { total: result().length }; },
          async update({ data }) {
            for (const item of result()) documents.set(item._id, { ...item, ...structuredClone(data) });
          }
        };
      },
      doc(id) {
        return {
          async get() { return { data: structuredClone(documents.get(id)) }; },
          async set({ data }) { documents.set(id, { _id: id, ...structuredClone(data) }); },
          async update({ data }) { documents.set(id, { ...documents.get(id), ...structuredClone(data) }); }
        };
      },
      async add({ data }) {
        if (documents.has(data._id)) throw new Error('duplicate document');
        documents.set(data._id, structuredClone(data));
      }
    };
  }
  let pending = Promise.resolve();
  const db = {
    collection,
    command: { lt: value => ({ operation: 'lt', value }), in: values => ({ operation: 'in', values }), or: (...any) => ({ any }) },
    serverDate: () => Date.now(),
    runTransaction(callback) {
      const result = pending.then(() => callback({ collection }));
      pending = result.catch(() => {});
      return result;
    }
  };
  const cloud = { getTempFileURL: async ({ fileList }) => ({
    fileList: fileList.map(({ fileID }) => ({ fileID, status: 0, tempFileURL: 'https://media.example.test/' + fileID.split('/').pop() }))
  }) };
  const options = { db, cloud, systemAccount, accountData: item => ({ state: item?.state || {} }),
    validFile: (value, owner) => !value || value.includes('/private/' + owner + '/') };
  const administration = createAdministration(options);
  const call = createCommunity({ ...options, administration });
  const account = (id, data) => collection('mixology_accounts').doc(id).set({ data: { state: data } });
  const request = (id, action, payload = {}, authenticated = true) => administration.accepts(action)
    ? administration.handle({ action, ...payload }, id) : call({ action, ...payload }, id, authenticated);
  return { db, cloud, request, account };
}

function cloudService({ db, cloud }, systemAccount) {
  const filename = require.resolve('../cloudfunctions/mixologyAccount/index');
  const load = createRequire(filename);
  let openid;
  const warnings = [];
  const sdk = { ...cloud, init() {}, database: () => db, getWXContext: () => ({ APPID: 'wx7195d55d5fb1bb17', OPENID: openid }) };
  const context = { exports: {}, Buffer, console: { error: console.error, warn: message => warnings.push(message) },
    require(name) {
      if (name === 'wx-server-sdk') return sdk;
      if (name === './system-account' && systemAccount) return systemAccount;
      return load(name);
    } };
  runInNewContext(readFileSync(filename, 'utf8'), context, { filename });
  return {
    call(caller, action, fields = {}) {
      openid = caller;
      return context.exports.main({ action, ...fields });
    },
    warnings
  };
}

function draft(override = {}) {
  return {
    id: 'fixture-draft', name: '测试柑橘苏打', intro: '用于验证发布流程的无酒精配方。',
    cover: 'cloud://fixture/private/' + authorId + '/cover.jpg', authorized: true,
    base: '无基酒', tastes: ['清爽', '气泡'], level: '新手', time: 5, active: 2, tools: ['高球杯'],
    ingredients: [{ id: 'soda', name: '苏打水', quantity: 100, unit: 'mL' }],
    steps: [{ id: 'pour', title: '倒入苏打', description: '把苏打水倒入高球杯混合。', uses: [{ id: 'soda', quantity: 100 }] }],
    ...override
  };
}

async function members(f) {
  for (const id of [authorId, readerId, reviewerId]) {
    const result = await f.request(id, 'register');
    assert.equal(result.ok, true);
    assert.equal(result.moderator, id === reviewerId);
    await f.account(id, { profile: { name: '测试账号 ' + id[0] } });
  }
}

test('配方评论按提交时间倒序分页，同一毫秒、新评论和不可见评论都不会打乱翻页', async () => {
  const f = fixture();
  await members(f);
  const comments = f.db.collection('mixology_content');
  const commentKey = id => createHash('sha256').update('comment:' + id).digest('hex');
  const add = async (id, updated, status, owner = readerId, reply = null) => {
    const _id = commentKey(id);
    await comments.doc(_id).set({ data: { kind: 'comment', id, owner, target: 'citrus', text: id, updated, status, version: 'V1', reply } });
    return { _id, id, updated };
  };
  for (let index = 0; index < 34; index++) await add('rejected-' + index, 2000 - index, 'rejected');
  const visible = [];
  for (let index = 0; index < 26; index++) {
    const reply = index === 0 ? { id: 'visible-25', name: '测试账号 b', owner: readerId } : null;
    visible.push(await add('visible-' + index, 1000 - Math.floor(index / 5), index === 25 ? 'pending' : 'approved', readerId, reply));
  }
  await add('removed', 5000, 'removed', authorId);
  visible.sort((a, b) => b.updated - a.updated || (a._id < b._id ? 1 : -1));
  const received = [];
  let before;
  for (const [index, expected] of [4, 10, 10, 2].entries()) {
    const page = await f.request(authorId, 'comments', { id: 'citrus', limit: index ? 10 : 4, before, reply: index ? undefined : 'visible-0' });
    assert.equal(page.items.length, expected);
    if (!index) {
      assert.equal(page.replyTarget.id, 'visible-25');
      await add('newer', 7000, 'approved');
      assert.equal((await f.request(reviewerId, 'review', { id: 'visible-25', kind: 'comment', approve: true })).ok, false);
      const legacy = await f.request(authorId, 'comments', { id: 'citrus' });
      assert.equal(legacy.items.find(item => item.id === 'visible-25').status, 'approved');
    }
    received.push(...page.items.map(item => item.id));
    before = page.nextCursor;
  }
  assert.deepEqual(received, visible.map(item => item.id));
  assert.equal(before, null);
  assert.equal((await f.request(authorId, 'comments', { id: 'citrus', limit: 11 })).ok, false);
});

test('草稿审核、旧版本可读、真实上架及下架', async () => {
  const f = fixture();
  await members(f);
  assert.equal((await f.request(authorId, 'submitRecipe', { draft: draft({ cover: 'cloud://fixture/private/' + readerId + '/cover.jpg' }) })).ok, false);
  const pending = await f.request(authorId, 'submitRecipe', { draft: draft() });
  assert.equal(pending.status, 'pending');
  const { id } = pending;
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe, null);
  assert.equal((await f.request(readerId, 'ownerRecipe', { id })).ok, false);
  assert.equal((await f.request(readerId, 'review', { id, kind: 'recipe', approve: true })).ok, false);
  const queue = await f.request(reviewerId, 'reviewQueue');
  assert.equal(queue.entries[0].title, '测试柑橘苏打');
  assert.equal(queue.entries[0].own, false);
  await f.db.collection('mixology_content').doc('author-grant').set({ data: {
    kind: 'moderator', owner: authorId, enabled: true
  } });
  assert.equal((await f.request(authorId, 'reviewQueue')).ok, false);
  assert.equal((await f.request(authorId, 'review', { id, kind: 'recipe', approve: true })).ok, false);
  assert.equal((await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: true })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.version, 'V1');
  assert.equal((await f.request(readerId, 'listPublished')).recipes.length, 1);
  assert.equal((await f.request(authorId, 'myRecipes')).published[0].author, 'me');
  assert.equal((await f.request(authorId, 'submitRecipe', { draft: draft({ recipeId: id, intro: '修订版本' }) })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.version, 'V1');
  assert.equal((await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: false, reason: '请补充步骤图' })).ok, true);
  assert.equal((await f.request(authorId, 'recipeStatus', { id })).reason, '请补充步骤图');
  const notices = await f.db.collection('mixology_notifications').where({ recipient: authorId }).get();
  assert.equal(notices.data.filter(notice => notice.recipeId === id).length, 2);
  assert.equal((await f.request(authorId, 'hideRecipe', { id })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe, null);
  assert.equal((await f.request(authorId, 'myRecipes')).published[0].visibility, 'hidden');
});

test('真实评论、回复、点赞与用户关系', async () => {
  const f = fixture();
  await members(f);
  const id = (await f.request(authorId, 'submitRecipe', { draft: draft() })).id;
  await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: true });
  const payload = { id, text: '口感不错', requestId: 'reader-1' };
  assert.equal((await f.request(readerId, 'submitComment', payload, false)).ok, false);
  const [comment, duplicate] = await Promise.all([
    f.request(readerId, 'submitComment', payload), f.request(readerId, 'submitComment', payload)
  ]);
  assert.equal(comment.id, duplicate.id);
  assert.equal((await f.request(authorId, 'comments', { id })).items[0].status, 'approved');
  assert.equal((await f.request(authorId, 'comments', { id }, false)).ok, false);
  assert.equal((await f.request(authorId, 'commentReaction', { id: comment.id, enabled: true })).enabled, true);
  const reply = await f.request(authorId, 'submitComment', { id, text: '谢谢你的反馈', replyId: comment.id, requestId: 'author-1' });
  assert.equal(reply.ok, true);
  assert.equal((await f.request(readerId, 'comments', { id })).items.find(item => item.id === reply.id).reply.id, comment.id);
  const notices = f.db.collection('mixology_notifications');
  assert.equal((await notices.where({ recipient: authorId, commentId: comment.id }).count()).total, 1);
  assert.equal((await notices.where({ recipient: readerId, commentId: reply.id }).count()).total, 1);
  assert.deepEqual((await f.request(reviewerId, 'reviewQueue')).entries, []);
  const like = await f.request(readerId, 'relation', { id, kind: 'like', enabled: true });
  assert.equal(like.likeCount, 1);
  assert.equal((await f.request(readerId, 'relation', { id, kind: 'like', enabled: true })).likeCount, 1);
  assert.equal((await f.request(readerId, 'relation', { id: authorId, kind: 'follow', enabled: true })).ok, true);
  assert.equal((await f.request(readerId, 'author', { id: authorId })).creator.followers, 1);
  assert.equal((await f.request(authorId, 'removeComment', { id: comment.id })).ok, false);
});

test('删除自己的回复保留原评论，删除原评论清除所有人的回复及评论数', async () => {
  const f = fixture();
  await members(f);
  await f.request(reviewerId, 'seedBuiltInRecipes');
  const { call } = cloudService(f);
  const caller = 'comment-parent-owner';
  const { accountId, session } = await call(caller, 'accountWechat');
  const commentNotices = async () => Array.from((await call(caller, 'notices', { session })).notices)
    .filter(item => item.commentId).map(item => item.commentId);
  const id = 'citrus';
  const root = await f.request(accountId, 'submitComment', { id, text: '制作心得', requestId: 'root' });
  const reply = replyId => ({ id, replyId, text: '试过了' });
  const first = await f.request(authorId, 'submitComment', { ...reply(root.id), requestId: 'first' });
  const second = await f.request(reviewerId, 'submitComment', { ...reply(root.id), requestId: 'second' });
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.commentCount, 3);
  assert.deepEqual(new Set(await commentNotices()), new Set([first.id, second.id]));

  assert.equal((await f.request(authorId, 'removeComment', { id: root.id })).ok, false);
  assert.equal((await f.request(accountId, 'removeComment', { id: root.id }, false)).ok, false);
  assert.equal((await f.request(authorId, 'removeComment', { id: first.id })).ok, true);
  const remaining = await f.request(readerId, 'comments', { id });
  assert.deepEqual(new Set(remaining.items.map(item => item.id)), new Set([root.id, second.id]));
  assert.deepEqual(await commentNotices(), [second.id]);

  assert.equal((await f.request(accountId, 'removeComment', { id: root.id })).ok, true);
  assert.equal((await f.request(accountId, 'removeComment', { id: root.id })).ok, true);
  const cleared = await f.request(reviewerId, 'comments', { id, limit: 4, reply: second.id });
  assert.deepEqual(cleared.items, []);
  assert.equal(cleared.replyTarget, null);
  assert.deepEqual(await commentNotices(), []);
  assert.equal((await f.request(reviewerId, 'getRecipe', { id })).recipe.commentCount, 0);
  const { data } = await f.db.collection('mixology_content').where({ kind: 'comment', target: id }).get();
  assert.ok(data.every(item => item.status === 'removed' && item.text === ''));
  assert.equal((await f.request(authorId, 'submitComment', { ...reply(root.id), requestId: 'after-delete' })).ok, false);
  assert.equal((await f.request(authorId, 'commentReaction', { id: second.id, enabled: true })).ok, false);
});

test('两账号私信真实存储、幂等、权限和未读', async () => {
  const f = fixture();
  await members(f);
  const message = { id: readerId, text: '试做后反馈给我', requestId: 'send-1' };
  const sent = await f.request(authorId, 'send', message);
  assert.equal(sent.ok, true);
  assert.equal((await f.request(authorId, 'send', message)).id, sent.id);
  const received = await f.request(readerId, 'chat', { id: authorId });
  assert.equal(received.items.length, 1);
  assert.equal(received.items[0].text, message.text);
  assert.equal(received.items[0].own, false);
  assert.equal((await f.request(readerId, 'threads')).items[0].unread, 1);
  const reply = { id: authorId, text: '我今晚试做', replyId: sent.id, requestId: 'reply-1' };
  assert.equal((await f.request(readerId, 'send', reply)).ok, true);
  assert.equal((await f.request(reviewerId, 'send', reply)).ok, false);
  assert.equal((await f.request(authorId, 'chat', { id: readerId })).items.find(item => item.reply)?.reply.text, message.text);
  await f.account(readerId, { profile: { name: '测试读者' }, privacy: '仅我关注的人', follows: [], chatReads: { [authorId]: received.seenThrough } });
  assert.equal((await f.request(readerId, 'threads')).items[0].unread, 0);
  assert.equal((await f.request(authorId, 'send', { ...message, requestId: 'send-2' })).ok, false);
  await f.account(readerId, { profile: { name: '测试读者' }, blocks: [authorId] });
  assert.equal((await f.request(readerId, 'listBlocks')).profiles[0].id, authorId);
  assert.equal((await f.request(authorId, 'chat', { id: readerId })).ok, false);
  assert.equal((await f.request(reviewerId, 'chat', { id: readerId })).items.length, 0);
});

test('只有初始化账号具有管理权限，旧授权记录和编辑管理员接口均不再生效', async () => {
  const f = fixture(authorId);
  await f.db.collection('mixology_content').doc('previous-admin-grant').set({ data: {
    kind: 'moderator', owner: reviewerId, enabled: true
  } });
  assert.deepEqual(await f.request(authorId, 'register'), { ok: true, moderator: true, systemAdmin: true });
  assert.deepEqual(await f.request(reviewerId, 'register'), { ok: true, moderator: false, systemAdmin: false });
  assert.equal((await f.request(authorId, 'reviewQueue')).ok, true);
  assert.equal((await f.request(reviewerId, 'reviewQueue')).ok, false);
  assert.equal((await f.request(reviewerId, 'listSystemMessages')).ok, false);
  for (const action of ['listModerators', 'findModeratorCandidate', 'setModerator']) {
    assert.equal(await f.request(authorId, action, { id: reviewerId, enabled: true }), null);
    assert.equal(await f.request(reviewerId, action, { id: authorId, enabled: false }), null);
  }
});

test('官方配方由系统账号提交，单独确认审核通过后才发布和发送全量公告', async () => {
  const f = fixture(authorId);
  assert.deepEqual(builtInRecipes.map(item => item.id), catalog.recipes.map(item => item.id));
  for (const id of [authorId, readerId, reviewerId]) await f.request(id, 'register');
  assert.equal((await f.request(readerId, 'seedBuiltInRecipes')).ok, false);
  assert.equal((await f.request(authorId, 'seedBuiltInRecipes')).inserted, catalog.recipes.length);
  assert.equal((await f.request(authorId, 'seedBuiltInRecipes')).inserted, 0);
  assert.equal((await f.request(readerId, 'getRecipe', { id: 'citrus' })).recipe.creator.name, '调酒实验室');
  const custom = draft({ version: 'V1' });
  assert.equal((await f.request(readerId, 'publishOfficialRecipe', { draft: custom, announce: true })).ok, false);
  assert.equal((await f.request(authorId, 'publishOfficialRecipe', { draft: custom, announce: true })).ok, false);
  const initial = await f.request(authorId, 'submitRecipe', { draft: custom, announce: true });
  assert.equal(initial.status, 'pending');
  assert.equal((await f.request(authorId, 'submitRecipe', { draft: custom, announce: true })).id, initial.id);
  assert.equal((await f.request(readerId, 'getRecipe', { id: initial.id })).recipe, null);
  const broadcasts = () => f.db.collection('mixology_notifications').where({ recipient: 'all', messageType: 'recipe-release' }).get();
  assert.equal((await broadcasts()).data.length, 0);
  const queued = (await f.request(authorId, 'reviewQueue')).entries.find(item => item.id === initial.id);
  assert.equal(queued.own, true);
  assert.equal(queued.canReviewOwn, true);
  const approve = { id: initial.id, kind: 'recipe', approve: true, version: 'V1' };
  assert.equal((await f.request(authorId, 'review', approve)).ok, false);
  assert.equal((await f.request(readerId, 'review', { ...approve, confirmOwn: true })).ok, false);
  assert.equal((await f.request(authorId, 'review', { ...approve, confirmOwn: true })).ok, true);
  const result = await f.request(readerId, 'getRecipe', { id: initial.id });
  assert.equal(result.recipe.ownerId, authorId);
  assert.equal(result.recipe.creator.name, '调酒实验室');
  assert.equal(result.recipe.official, true);
  assert.equal((await f.request(authorId, 'myRecipes')).published.some(item => item.id === initial.id), true);
  assert.equal((await f.request(authorId, 'ownerRecipe', { id: initial.id })).recipe.cover, custom.cover);
  assert.equal((await f.request(reviewerId, 'ownerRecipe', { id: initial.id })).ok, false);
  const updated = await f.request(authorId, 'submitRecipe', {
    draft: { ...custom, id: 'fixture-revision', recipeId: initial.id, name: '更新后的配方', version: 'V2' }, announce: false
  });
  assert.equal(updated.id, initial.id);
  assert.equal((await f.request(readerId, 'getRecipe', { id: initial.id })).recipe.version, 'V1');
  assert.equal((await f.request(authorId, 'review', { ...approve, confirmOwn: true })).ok, false);
  assert.equal((await f.request(authorId, 'review', { ...approve, version: 'V2', confirmOwn: true })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id: initial.id })).recipe.version, 'V2');
  const notices = await broadcasts();
  assert.equal(notices.data.length, 1);
  assert.equal(notices.data[0].recipeId, initial.id);
  assert.equal(notices.data[0].authorName, '调酒实验室');
  const userRecipe = await f.request(readerId, 'submitRecipe', { draft: draft({ cover: 'cloud://fixture/private/' + readerId + '/cover.jpg' }) });
  await f.request(authorId, 'review', { id: userRecipe.id, kind: 'recipe', approve: true });
  const userPublished = (await f.request(authorId, 'getRecipe', { id: userRecipe.id })).recipe;
  assert.equal(userPublished.ownerId, readerId);
  assert.equal(userPublished.official, false);
  assert.equal((await f.request(reviewerId, 'hideRecipe', { id: initial.id })).ok, false);
});

test('内置配方可原位修订，审核前保留旧版本，删除后禁止读取且不会由导入恢复', async () => {
  const f = fixture(authorId);
  await f.request(authorId, 'register');
  await f.request(readerId, 'register');
  await f.request(authorId, 'seedBuiltInRecipes');
  for (const id of ['citrus', 'grapefruit']) {
    assert.equal((await f.request(readerId, 'getRecipe', { id, manage: true })).ok, false);
    assert.equal((await f.request(authorId, 'getRecipe', { id, manage: true })).recipe.canManage, true);
    const { recipe: original } = await f.request(authorId, 'ownerRecipe', { id });
    assert.equal(original.cover, builtInRecipes.find(item => item.id === id).displayCover);
    const revised = { ...original, id: 'next-' + id, recipeId: id, version: 'V2', authorized: true, name: original.name + '修订版' };
    assert.equal((await f.request(readerId, 'submitRecipe', { draft: revised })).ok, false);
    const submitted = await f.request(authorId, 'submitRecipe', { draft: revised });
    assert.equal(submitted.version, 'V2');
    assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.name, original.name);
    assert.equal((await f.request(authorId, 'ownerRecipe', { id })).pending, true);
    assert.equal((await f.request(authorId, 'submitRecipe', { draft: { ...revised, name: '冲突的修订' } })).ok, false);
    assert.equal((await f.request(authorId, 'review', { id, kind: 'recipe', approve: true, version: 'V2', confirmOwn: true })).ok, true);
    const { recipe } = await f.request(readerId, 'getRecipe', { id });
    assert.equal(recipe.name, revised.name);
    assert.equal(recipe.builtIn, true);
    assert.equal(recipe.displayCover, original.cover);
    assert.equal((await f.request(authorId, 'submitRecipe', { draft: revised })).status, 'approved');
  }
  const id = 'grapefruit';
  const { recipe: current } = await f.request(authorId, 'ownerRecipe', { id });
  await f.request(authorId, 'submitRecipe', { draft: { ...current, id: 'pending-delete', recipeId: id, version: 'V3', authorized: true } });
  assert.equal((await f.request(readerId, 'hideRecipe', { id, remove: true })).ok, false);
  assert.equal((await f.request(authorId, 'hideRecipe', { id, remove: true })).ok, true);
  assert.equal((await f.request(authorId, 'review', { id, kind: 'recipe', approve: true, confirmOwn: true })).ok, false);
  assert.equal((await f.request(authorId, 'seedBuiltInRecipes')).inserted, 0);
  assert.deepEqual(await f.request(readerId, 'getRecipe', { id }), { ok: true, recipe: null, unavailable: true });
  const catalog = await f.request(readerId, 'listPublished');
  assert.ok(catalog.unavailableBuiltInIds.includes(id));
  assert.ok(catalog.recipes.every(recipe => recipe.id !== id));
  assert.equal((await f.request(readerId, 'comments', { id })).ok, false);
});

test('系统消息校验富文本图片，用户读公告时统一显示调酒实验室', async () => {
  const f = fixture(authorId);
  for (const id of [authorId, readerId, reviewerId]) await f.request(id, 'register');
  const image = `cloud://fixture/private/${authorId}/cover.jpg`;
  const payload = {
    requestId: 'client-message-01', title: '周末调酒小课', cover: image,
    content: [{ text: '<script>按普通文本展示</script>\n', bold: true, link: 'javascript:ignore' }, { image }]
  };
  assert.equal((await f.request(readerId, 'saveSystemMessage', payload)).ok, false);
  assert.equal((await f.request(authorId, 'saveSystemMessage', { ...payload, cover: `cloud://fixture/private/${readerId}/photo.jpg` })).ok, false);
  const { id } = await f.request(authorId, 'saveSystemMessage', payload);
  assert.equal((await f.request(authorId, 'saveSystemMessage', payload)).id, id);
  const { notice } = await f.request(readerId, 'systemNoticeDetail', { id });
  assert.equal(notice.authorName, '调酒实验室');
  assert.equal(notice.content[0].text, payload.content[0].text);
  assert.equal(notice.content[0].link, undefined);
  assert.match(notice.content[1].image, /^https:/);
  assert.equal((await f.request(readerId, 'editSystemMessage', { id })).ok, false);
  const editor = await f.request(authorId, 'editSystemMessage', { id });
  assert.equal(editor.notice.content[1].image, image);
  const edit = { ...payload, id, version: editor.notice.version, title: '更新后的公告' };
  assert.equal((await f.request(authorId, 'saveSystemMessage', edit)).ok, true);
  assert.equal((await f.request(authorId, 'saveSystemMessage', edit)).ok, false);
  assert.equal((await f.request(readerId, 'systemNoticeDetail', { id })).notice.title, '更新后的公告');
});

test('系统昵称在读取和写入时固定，公开主页、配方和公告读取当前头像', async () => {
  const root = createHash('sha256').update('wx7195d55d5fb1bb17:fixture-system').digest('hex');
  const f = fixture(root);
  const { call } = cloudService(f, root);
  const rootSession = (await call('fixture-system', 'accountWechat')).session;
  const readerSession = (await call('fixture-reader', 'accountWechat')).session;
  const admin = (action, fields) => call('fixture-system', action, { ...fields, session: rootSession });
  const reader = (action, fields) => call('fixture-reader', action, { ...fields, session: readerSession });
  const path = `cloud://mixology-d8gcwb4r5ca15d011/private/${root}/`;
  const oldAvatar = path + 'old-avatar.jpg';
  const newAvatar = path + 'new-avatar.jpg';
  const profileRef = f.db.collection('mixology_accounts').doc(root);
  await profileRef.set({ data: { fields: { profile: { version: 1, value: { name: '旧昵称', bio: '', avatar: oldAvatar } } } } });
  assert.equal((await admin('snapshot')).state.profile.name, '调酒实验室');
  assert.equal((await admin('seedBuiltInRecipes')).ok, true);
  const before = (await reader('getRecipe', { id: 'citrus' })).recipe.creator;
  assert.equal(before.avatarImage, 'https://media.example.test/old-avatar.jpg');
  const message = await admin('saveSystemMessage', {
    requestId: 'avatar-notice', title: '验证头像', cover: path + 'cover.jpg', content: [{ text: '验证头像同步' }]
  });
  assert.equal(message.ok, true);

  const result = await admin('sync', { changes: { profile: {
    id: 'avatar-change', version: 1, value: { name: '尝试改名', bio: '新的简介', avatar: newAvatar }
  } } });
  assert.equal(result.state.profile.name, '调酒实验室');
  assert.equal(result.state.profile.avatar, newAvatar);
  assert.equal((await profileRef.get()).data.fields.profile.value.name, '调酒实验室');
  const creator = (await reader('author', { id: root })).creator;
  const expectedAvatar = 'https://media.example.test/new-avatar.jpg';
  assert.equal(creator.name, '调酒实验室');
  assert.equal(creator.bio, '新的简介');
  assert.equal(creator.avatarImage, expectedAvatar);
  assert.equal(creator.profileVersion, 2);
  assert.equal((await reader('author', { id: 'official' })).creator.avatarImage, expectedAvatar);
  assert.equal((await reader('getRecipe', { id: 'citrus' })).recipe.creator.avatarImage, expectedAvatar);
  assert.equal((await reader('listPublished')).recipes.find(item => item.id === 'citrus').creator.avatarImage, expectedAvatar);
  const notices = (await reader('notices')).notices;
  assert.equal(notices.find(item => item.id === message.id).avatarImage, expectedAvatar);
  assert.equal(notices.find(item => item.title === '欢迎来到调酒实验室').avatarImage, '/assets/cocktails/citrus-pour.jpg');
});

test('普通创作者换头像后，其他用户从主页、配方详情和品鉴室都读到新头像', async () => {
  const f = fixture();
  await members(f);
  const path = `cloud://fixture/private/${authorId}/`;
  await f.account(authorId, { profile: { name: '普通创作者', avatar: path + 'old-ordinary.jpg' } });
  const { id } = await f.request(authorId, 'submitRecipe', { draft: draft() });
  assert.equal((await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: true })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.creator.avatarImage, 'https://media.example.test/old-ordinary.jpg');

  await f.account(authorId, { profile: { name: '普通创作者', avatar: path + 'new-ordinary.jpg' } });
  const expected = 'https://media.example.test/new-ordinary.jpg';
  assert.equal((await f.request(readerId, 'author', { id: authorId })).creator.avatarImage, expected);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.creator.avatarImage, expected);
  assert.equal((await f.request(readerId, 'listPublished')).recipes.find(item => item.id === id).creator.avatarImage, expected);
});

test('系统账号换绑后保留管理员权限和个人数据，原微信不能再取回这些数据', async () => {
  const caller = 'fixture-system-before-binding';
  const root = createHash('sha256').update(`wx7195d55d5fb1bb17:${caller}`).digest('hex');
  const f = fixture(root);
  const { call } = cloudService(f, root);
  const credentials = { username: 'SystemFixture', password: 'Fixture-password-19', agreed: true };
  const created = await call(caller, 'accountCreate', credentials);
  assert.equal(created.ok, true);
  const oldSession = { session: created.session };
  const snapshot = await call(caller, 'snapshot', oldSession);
  const profile = { ...snapshot.state.profile, bio: '绑定切换前已保存' };
  await call(caller, 'sync', { ...oldSession, changes: { profile: { value: profile, version: snapshot.versions.profile, id: 'before-rebind' } } });
  const receiver = 'fixture-system-after-binding';
  const login = await call(receiver, 'accountLogin', credentials);
  const rebind = await call(receiver, 'accountRebindWechat', { session: login.session, currentPassword: credentials.password, confirmed: true });
  assert.equal(rebind.ok, true);
  const quick = await call(receiver, 'accountWechat');
  const newSession = { session: quick.session };
  assert.equal((await call(receiver, 'register', newSession)).systemAdmin, true);
  assert.equal((await call(receiver, 'snapshot', newSession)).state.profile.bio, profile.bio);
  assert.equal((await call(caller, 'security', oldSession)).code, 'AUTH_SESSION_EXPIRED');
  const oldWechat = await call(caller, 'accountWechat');
  assert.equal((await call(caller, 'register', { session: oldWechat.session })).systemAdmin, false);
  assert.notEqual((await call(caller, 'snapshot')).accountId, root);
});

test('新账号注册和首次微信登录各收到一条个人图文欢迎消息', async () => {
  const f = fixture();
  const { call } = cloudService(f);
  const credentials = { username: 'NewMixer_01', password: 'Example-pass-18', agreed: true };
  const created = await call('signup-user', 'accountCreate', credentials);
  assert.equal(created.ok, true);
  const auth = { session: created.session };
  const first = await call('signup-user', 'snapshot', auth);
  const [summary] = noticeGroups(first.notices, []).system;
  assert.equal(summary.unread, true);
  assert.equal(summary.title, '欢迎来到调酒实验室');
  assert.equal(first.notices.length, 1);
  const cover = '/assets/cocktails/citrus-pour.jpg';
  assert.equal(summary.avatarImage, cover);
  assert.ok(readFileSync(require.resolve('../miniprogram' + cover)).length);
  const { notice } = await call('signup-user', 'systemNoticeDetail', { ...auth, id: summary.id });
  assert.equal(notice.coverUrl, cover);
  assert.equal(notice.authorName, '调酒实验室');
  assert.match(notice.content.map(part => part.text).join(''), /品鉴室/);

  const signedIn = await call('signup-user', 'accountLogin', credentials);
  const viaWechat = await call('signup-user', 'accountWechat');
  for (const session of [signedIn.session, viaWechat.session]) {
    await call('signup-user', 'register', { session });
    const { notices } = await call('signup-user', 'notices', { session });
    assert.equal(notices.length, 1);
    assert.equal(notices[0].id, summary.id);
    assert.equal(notices[0].createdAt, summary.createdAt);
  }

  const quick = await Promise.all([call('quick-new', 'accountWechat'), call('quick-new', 'accountWechat')]);
  const other = { session: quick[0].session };
  const quickNotices = (await call('quick-new', 'notices', other)).notices;
  assert.equal(quickNotices.length, 1);
  assert.notEqual(quickNotices[0].id, summary.id);
  assert.equal((await call('quick-new', 'systemNoticeDetail', { ...other, id: summary.id })).ok, false);
  assert.equal((await call('unknown-user', 'accountCreate', { ...credentials, agreed: false })).ok, false);
  assert.equal((await call('unknown-user', 'notices')).notices.length, 0);
  await call('existing-user', 'register');
  const existing = await call('existing-user', 'accountWechat');
  assert.equal((await call('existing-user', 'notices', { session: existing.session })).notices.length, 0);
});

test('首次投递临时失败时，账号仍可登录并在连接时补发一次', async t => {
  const f = fixture();
  const original = f.db.runTransaction;
  const transaction = t.mock.method(f.db, 'runTransaction', async () => { throw new Error('temporary database failure'); });
  const { call, warnings } = cloudService(f);
  const login = await call('retry-user', 'accountWechat');
  assert.equal(login.ok, true);
  assert.equal(warnings.length, 1);
  transaction.mock.restore();
  assert.equal(f.db.runTransaction, original);
  const auth = { session: login.session };
  assert.equal((await call('retry-user', 'notices', auth)).notices.length, 0);
  await Promise.all([call('retry-user', 'register', auth), call('retry-user', 'register', auth)]);
  const { notices } = await call('retry-user', 'snapshot', auth);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, '欢迎来到调酒实验室');
});
