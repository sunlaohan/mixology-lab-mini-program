const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCommunity } = require('../cloudfunctions/mixologyAccount/community');
const { createAdministration } = require('../cloudfunctions/mixologyAccount/administration');
const builtInRecipes = require('../cloudfunctions/mixologyAccount/built-in-recipes.json');
const catalog = require('../miniprogram/utils/catalog');

const authorId = 'a'.repeat(64);
const readerId = 'b'.repeat(64);
const reviewerId = 'c'.repeat(64);

function fixture(systemAccount) {
  const state = new Map();
  function collection(name) {
    if (!state.has(name)) state.set(name, new Map());
    const documents = state.get(name);
    return {
      where(filter) {
        let limit = Infinity;
        let sort;
        let offset = 0;
        let direction = 'desc';
        const result = () => {
          const values = [...documents.values()].filter(item => Object.entries(filter).every(([key, value]) => item[key] === value));
          if (sort) values.sort((a, b) => (a[sort] > b[sort] ? 1 : a[sort] < b[sort] ? -1 : 0) * (direction === 'asc' ? 1 : -1));
          return structuredClone(values.slice(offset, offset + limit));
        };
        return {
          limit(count) { limit = count; return this; },
          orderBy(key, order) { sort = key; direction = order; return this; },
          skip(count) { offset = count; return this; },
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
  const options = { db, cloud, systemAccount, accountData: item => ({ state: item?.state || {} }),
    validFile: (value, owner) => !value || value.includes('/private/' + owner + '/'), findAccount: name => name === 'reader' ? readerId : '' };
  const administration = createAdministration(options);
  const call = createCommunity({ ...options, administration });
  const account = (id, data) => collection('mixology_accounts').doc(id).set({ data: { state: data } });
  const request = (id, action, payload = {}) => administration.accepts(action)
    ? administration.handle({ action, ...payload }, id) : call({ action, ...payload }, id);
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
  await f.db.collection('mixology_content').doc('reviewer-grant').set({ data: {
    kind: 'moderator', owner: reviewerId, enabled: true
  } });
  for (const id of [authorId, readerId, reviewerId]) {
    const result = await f.request(id, 'register');
    assert.equal(result.ok, true);
    assert.equal(result.moderator, id === reviewerId);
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
  assert.equal(queue.entries[0].own, false);
  await f.db.collection('mixology_content').doc('author-grant').set({ data: {
    kind: 'moderator', owner: authorId, enabled: true
  } });
  assert.equal((await f.request(authorId, 'reviewQueue')).entries[0].own, true);
  assert.match((await f.request(authorId, 'review', { id, kind: 'recipe', approve: true })).message, /自己的内容/);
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
  assert.equal((await f.request(authorId, 'commentReaction', { id: comment.id, enabled: true })).ok, false);
  await f.request(reviewerId, 'review', { id: comment.id, kind: 'comment', approve: true });
  assert.equal((await f.request(authorId, 'commentReaction', { id: comment.id, enabled: true })).enabled, true);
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

test('初始化管理员不可移除，普通用户不得修改角色，管理员可增删管理员', async () => {
  const f = fixture(authorId);
  for (const id of [authorId, readerId, reviewerId]) await f.request(id, 'register');
  assert.deepEqual(await f.request(authorId, 'register'), { ok: true, moderator: true, systemAdmin: true });
  assert.equal((await f.request(readerId, 'listModerators')).ok, false);
  assert.equal((await f.request(readerId, 'setModerator', { id: readerId, enabled: true })).ok, false);
  const candidate = await f.request(authorId, 'findModeratorCandidate', { identifier: 'reader' });
  assert.equal(candidate.user.id, readerId);
  await f.request(authorId, 'setModerator', { id: readerId, enabled: true });
  assert.equal((await f.request(readerId, 'setModerator', { id: reviewerId, enabled: true })).ok, true);
  assert.equal((await f.request(readerId, 'setModerator', { id: authorId, enabled: false })).ok, false);
  await f.db.collection('mixology_content').doc('previous-admin-grant').set({ data: { kind: 'moderator', owner: reviewerId, enabled: true } });
  await f.request(readerId, 'setModerator', { id: reviewerId, enabled: false });
  assert.equal((await f.request(reviewerId, 'reviewQueue')).ok, false);
  assert.deepEqual((await f.request(readerId, 'listModerators')).admins.map(item => item.id), [authorId, readerId]);
});

test('内置配方同步幂等，官方发布归系统账号，全量公告随发布一起写入', async () => {
  const f = fixture(authorId);
  assert.deepEqual(builtInRecipes.map(item => item.id), catalog.recipes.map(item => item.id));
  for (const id of [authorId, readerId, reviewerId]) await f.request(id, 'register');
  await f.request(authorId, 'setModerator', { id: reviewerId, enabled: true });
  assert.equal((await f.request(readerId, 'seedBuiltInRecipes')).ok, false);
  assert.equal((await f.request(authorId, 'seedBuiltInRecipes')).inserted, catalog.recipes.length);
  assert.equal((await f.request(authorId, 'seedBuiltInRecipes')).inserted, 0);
  assert.equal((await f.request(readerId, 'getRecipe', { id: 'citrus' })).recipe.creator.name, '调酒实验室');
  const custom = draft({ cover: 'cloud://fixture/private/' + reviewerId + '/cover.jpg', version: 'V1' });
  assert.equal((await f.request(readerId, 'publishOfficialRecipe', { draft: custom, announce: true })).ok, false);
  const initial = await f.request(reviewerId, 'publishOfficialRecipe', { draft: custom, announce: true });
  assert.equal(initial.status, 'approved');
  assert.equal((await f.request(reviewerId, 'publishOfficialRecipe', { draft: custom, announce: true })).id, initial.id);
  const result = await f.request(readerId, 'getRecipe', { id: initial.id });
  assert.equal(result.recipe.ownerId, authorId);
  assert.equal(result.recipe.creator.name, '调酒实验室');
  assert.equal((await f.request(reviewerId, 'myRecipes')).published[0].id, initial.id);
  assert.equal((await f.request(reviewerId, 'ownerRecipe', { id: initial.id })).recipe.cover, custom.cover);
  const updated = await f.request(reviewerId, 'publishOfficialRecipe', {
    draft: { ...custom, id: 'fixture-revision', recipeId: initial.id, name: '更新后的配方', version: 'V2' }, announce: false
  });
  assert.equal(updated.id, initial.id);
  assert.equal((await f.request(readerId, 'getRecipe', { id: initial.id })).recipe.version, 'V2');
  const notices = await f.db.collection('mixology_notifications').where({ recipient: 'all', messageType: 'recipe-release' }).get();
  assert.equal(notices.data.length, 1);
  assert.equal(notices.data[0].recipeId, initial.id);
  assert.equal(notices.data[0].authorName, '调酒实验室');
  const userRecipe = await f.request(readerId, 'submitRecipe', { draft: draft({ cover: 'cloud://fixture/private/' + readerId + '/cover.jpg' }) });
  await f.request(reviewerId, 'review', { id: userRecipe.id, kind: 'recipe', approve: true });
  assert.equal((await f.request(authorId, 'getRecipe', { id: userRecipe.id })).recipe.ownerId, readerId);
  await f.request(authorId, 'setModerator', { id: reviewerId, enabled: false });
  assert.equal((await f.request(reviewerId, 'hideRecipe', { id: initial.id })).ok, false);
});

test('系统消息校验富文本图片，用户读公告时统一显示调酒实验室', async () => {
  const f = fixture(authorId);
  for (const id of [authorId, readerId, reviewerId]) await f.request(id, 'register');
  await f.request(authorId, 'setModerator', { id: reviewerId, enabled: true });
  const image = `cloud://fixture/private/${reviewerId}/cover.jpg`;
  const payload = {
    requestId: 'client-message-01', title: '周末调酒小课', cover: image,
    content: [{ text: '<script>按普通文本展示</script>\n', bold: true, link: 'javascript:ignore' }, { image }]
  };
  assert.equal((await f.request(readerId, 'saveSystemMessage', payload)).ok, false);
  assert.equal((await f.request(reviewerId, 'saveSystemMessage', { ...payload, cover: `cloud://fixture/private/${readerId}/photo.jpg` })).ok, false);
  const { id } = await f.request(reviewerId, 'saveSystemMessage', payload);
  assert.equal((await f.request(reviewerId, 'saveSystemMessage', payload)).id, id);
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
