const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { createCommunity } = require('../cloudfunctions/mixologyAccount/community');

const authorId = 'a'.repeat(64);
const readerId = 'b'.repeat(64);
const reviewerId = 'c'.repeat(64);
const previousReviewer = process.env.MIXOLOGY_MODERATORS;
process.env.MIXOLOGY_MODERATORS = reviewerId;
after(() => {
  if (previousReviewer === undefined) delete process.env.MIXOLOGY_MODERATORS;
  else process.env.MIXOLOGY_MODERATORS = previousReviewer;
});

function fixture() {
  const state = new Map();
  function collection(name) {
    if (!state.has(name)) state.set(name, new Map());
    const documents = state.get(name);
    return {
      where(filter) {
        let limit = Infinity;
        let sort;
        const result = () => {
          const values = [...documents.values()].filter(item => Object.entries(filter).every(([key, value]) => item[key] === value));
          if (sort) values.sort((a, b) => b[sort] - a[sort]);
          return structuredClone(values.slice(0, limit));
        };
        return {
          limit(count) { limit = count; return this; },
          orderBy(key) { sort = key; return this; },
          async get() { return { data: result() }; },
          async count() { return { total: result().length }; }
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
  const db = { collection, runTransaction: callback => callback({ collection }) };
  const cloud = { getTempFileURL: async ({ fileList }) => ({
    fileList: fileList.map(({ fileID }) => ({ fileID, status: 0, tempFileURL: 'https://media.example.test/approved-image' }))
  }) };
  const call = createCommunity({ db, cloud, accountData: item => ({ state: item?.state || {} }), validFile: (value, owner) => !value || value.includes('/private/' + owner + '/') });
  const account = (id, data) => collection('mixology_accounts').doc(id).set({ data: { state: data } });
  const request = (id, action, payload = {}) => call({ action, ...payload }, id);
  return { db, request, account };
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
    assert.equal((await f.request(id, 'register')).ok, true);
    await f.account(id, { profile: { name: '测试账号 ' + id[0] } });
  }
}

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
  assert.equal((await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: true })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.version, 'V1');
  assert.equal((await f.request(readerId, 'listPublished')).recipes.length, 1);
  assert.equal((await f.request(authorId, 'myRecipes')).published[0].author, 'me');
  assert.equal((await f.request(authorId, 'submitRecipe', { draft: draft({ recipeId: id, intro: '修订版本' }) })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe.version, 'V1');
  assert.equal((await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: false, reason: '请补充步骤图' })).ok, true);
  assert.equal((await f.request(authorId, 'recipeStatus', { id })).reason, '请补充步骤图');
  const notices = await f.db.collection('mixology_notifications').where({ recipient: authorId }).get();
  assert.equal(notices.data.length, 2);
  assert.equal((await f.request(authorId, 'hideRecipe', { id })).ok, true);
  assert.equal((await f.request(readerId, 'getRecipe', { id })).recipe, null);
  assert.equal((await f.request(authorId, 'myRecipes')).published[0].visibility, 'hidden');
});

test('真实评论、回复、点赞与用户关系', async () => {
  const f = fixture();
  await members(f);
  const id = (await f.request(authorId, 'submitRecipe', { draft: draft() })).id;
  await f.request(reviewerId, 'review', { id, kind: 'recipe', approve: true });
  const comment = await f.request(readerId, 'submitComment', { id, text: '口感不错', requestId: 'reader-1' });
  assert.equal((await f.request(authorId, 'comments', { id })).items.length, 0);
  assert.equal((await f.request(readerId, 'comments', { id })).items[0].status, 'pending');
  await f.request(reviewerId, 'review', { id: comment.id, kind: 'comment', approve: true });
  const reply = await f.request(authorId, 'submitComment', { id, text: '谢谢你的反馈', replyId: comment.id, requestId: 'author-1' });
  assert.equal(reply.ok, true);
  await f.request(reviewerId, 'review', { id: reply.id, kind: 'comment', approve: true });
  assert.equal((await f.request(readerId, 'comments', { id })).items.find(item => item.id === reply.id).reply.id, comment.id);
  const like = await f.request(readerId, 'relation', { id, kind: 'like', enabled: true });
  assert.equal(like.likeCount, 1);
  assert.equal((await f.request(readerId, 'relation', { id, kind: 'like', enabled: true })).likeCount, 1);
  assert.equal((await f.request(readerId, 'relation', { id: authorId, kind: 'follow', enabled: true })).ok, true);
  assert.equal((await f.request(readerId, 'author', { id: authorId })).creator.followers, 1);
  assert.equal((await f.request(authorId, 'removeComment', { id: comment.id })).ok, false);
});

test('两账号私信真实存储、幂等、权限和未读', async () => {
  const f = fixture();
  await members(f);
  const message = { id: readerId, text: '试做后反馈给我', requestId: 'send-1' };
  assert.equal((await f.request(authorId, 'send', message)).ok, true);
  assert.equal((await f.request(authorId, 'send', message)).ok, true);
  const received = await f.request(readerId, 'chat', { id: authorId });
  assert.equal(received.items.length, 1);
  assert.equal(received.items[0].text, message.text);
  assert.equal(received.items[0].own, false);
  assert.equal((await f.request(readerId, 'threads')).items[0].unread, 1);
  await f.account(readerId, { profile: { name: '测试读者' }, privacy: '仅我关注的人', follows: [], chatReads: { [authorId]: received.seenThrough } });
  assert.equal((await f.request(readerId, 'threads')).items[0].unread, 0);
  assert.equal((await f.request(authorId, 'send', { ...message, requestId: 'send-2' })).ok, false);
  await f.account(readerId, { profile: { name: '测试读者' }, blocks: [authorId] });
  assert.equal((await f.request(authorId, 'chat', { id: readerId })).ok, false);
  assert.equal((await f.request(reviewerId, 'chat', { id: readerId })).items.length, 0);
});
