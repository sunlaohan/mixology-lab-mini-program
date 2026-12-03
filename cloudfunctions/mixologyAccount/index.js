const { createHash } = require('node:crypto');
const cloud = require('wx-server-sdk');
const { createCommunity } = require('./community');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const accounts = db.collection('mixology_accounts');
const notifications = db.collection('mixology_notifications');
const arrayLimits = {
  likes: 1000, favorites: 1000, follows: 1000, blocks: 1000, noticesRead: 1000,
  threadRead: 100, mutedThreads: 100, drafts: 60, records: 500, reports: 150, comments: 500
};
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const text = (value, size) => typeof value === 'string' && value.length <= size;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => text(value, 80) && idPattern.test(value);

function validFile(value, accountId) {
  return !value || (text(value, 350) && value.startsWith('cloud://') && value.includes(`/private/${accountId}/`));
}

function validRecipe(recipe, accountId, draft) {
  return object(recipe) && validId(recipe.id) && text(recipe.name, 30) && text(recipe.intro, 200) &&
    validFile(recipe.cover, accountId) && Array.isArray(recipe.ingredients) && recipe.ingredients.length <= 30 &&
    Array.isArray(recipe.tools) && recipe.tools.length <= 10 && recipe.tools.every(value => text(value, 30)) &&
    Array.isArray(recipe.tastes) && recipe.tastes.length <= 3 &&
    Array.isArray(recipe.steps) && recipe.steps.length <= 20 &&
    recipe.ingredients.every(item => object(item) && validId(item.id) && text(item.name, 30)) &&
    recipe.steps.every(step => object(step) && validId(step.id) && text(step.title, 50) && text(step.description, 500) &&
      Array.isArray(step.uses) && step.uses.length <= 30 && validFile(step.image, accountId)) &&
    (!draft || (recipe.author === 'me' && ['draft', 'pending'].includes(recipe.status)));
}

function validArray(key, list, accountId) {
  if (!Array.isArray(list) || list.length > arrayLimits[key]) return false;
  if (key === 'drafts') return list.every(item => validRecipe(item, accountId, true));
  if (key === 'records') return list.every(item => object(item) && validId(item.id) &&
    [1, 2, 3, 4].includes(item.servings) && item.saved === true && !item.trial &&
    Number.isFinite(item.completed) && validRecipe(item.recipe, accountId, false));
  if (key === 'reports') return list.every(item => object(item) && validId(item.id) && text(item.text, 500) && text(item.reason, 30) && text(item.target, 100));
  if (key === 'comments') return list.every(item => object(item) && validId(item.id) && validId(item.recipeId) &&
    text(item.text, 500) && text(item.name, 20) && item.status === 'pending');
  return list.every(validId);
}

function validValue(key, value, accountId) {
  if (Object.prototype.hasOwnProperty.call(arrayLimits, key)) return validArray(key, value, accountId);
  if (key === 'profile') return object(value) && text(value.name, 20) && value.name.trim().length >= 2 &&
    text(value.bio, 100) && validFile(value.avatar, accountId);
  if (key === 'privacy') return ['所有人', '仅我关注的人', '关闭私信'].includes(value);
  if (key === 'chatReads') return object(value) && Object.keys(value).length <= 500 &&
    Object.entries(value).every(([id, time]) => /^[a-f0-9]{64}$/.test(id) &&
      Number.isSafeInteger(time) && time >= 0 && time <= Date.now());
  if (key === 'outbox') return object(value) && Object.keys(value).length <= 50 && Object.entries(value).every(([id, messages]) =>
    validId(id) && Array.isArray(messages) && messages.length <= 200 && messages.every(message => object(message) &&
      validId(message.id) && message.own === true && message.local === true && text(message.text, 500)));
  return false;
}

function validChanges(changes, accountId) {
  if (!object(changes) || Object.keys(changes).length > 16) return false;
  if (Buffer.byteLength(JSON.stringify(changes)) > 480000) return false;
  return Object.entries(changes).every(([key, change]) => object(change) && validId(change.id) &&
    Number.isSafeInteger(change.version) && change.version >= 0 && validValue(key, change.value, accountId));
}

function accountData(doc) {
  const fields = doc?.fields || {};
  const state = {};
  const versions = {};
  Object.entries(fields).forEach(([key, field]) => {
    state[key] = field.value;
    versions[key] = field.version;
  });
  return { state, versions };
}

async function listNotices(accountId) {
  const { data } = await notifications.where({ recipient: accountId }).orderBy('createdAt', 'desc').limit(100).get();
  return data.map(item => ({
    id: item._id, category: item.category, title: item.title, summary: item.summary,
    body: item.body, time: item.time, icon: item.icon, recipeId: item.recipeId, authorId: item.authorId
  }));
}

async function snapshot(accountId) {
  const [result, notices] = await Promise.all([
    accounts.where({ _id: accountId }).limit(1).get(),
    listNotices(accountId)
  ]);
  return { ok: true, accountId, ...accountData(result.data[0]), notices };
}

async function synchronize(accountId, changes) {
  if (!validChanges(changes, accountId)) return { ok: false, message: '保存内容超出限制或格式有误' };

  // Ensure the document exists before using a document read in a transaction.
  const existing = await accounts.where({ _id: accountId }).limit(1).get();
  if (!existing.data.length) {
    try { await accounts.add({ data: { _id: accountId, fields: {} } }); }
    catch (error) {
      const concurrent = await accounts.where({ _id: accountId }).limit(1).get();
      if (!concurrent.data.length) throw error;
    }
  }

  return db.runTransaction(async transaction => {
    const ref = transaction.collection('mixology_accounts').doc(accountId);
    const { data } = await ref.get();
    const fields = { ...data.fields };
    const conflicts = [];
    let changed = false;
    Object.entries(changes).forEach(([key, change]) => {
      const current = fields[key];
      if (current?.mutation === change.id) return;
      const version = current?.version || 0;
      if (version !== change.version) {
        conflicts.push(key);
        return;
      }
      fields[key] = { version: version + 1, mutation: change.id, value: change.value };
      changed = true;
    });
    if (Buffer.byteLength(JSON.stringify(fields)) > 900000) return { ok: false, message: '云端个人记录容量已满' };
    if (changed) await ref.set({ data: { fields, updatedAt: db.serverDate() } });
    return { ok: true, conflicts, ...accountData({ fields }) };
  });
}

const community = createCommunity({ db, cloud, accountData, validFile });

exports.main = async event => {
  const { OPENID, APPID } = cloud.getWXContext();
  if (!OPENID || APPID !== 'wx7195d55d5fb1bb17') return { ok: false, message: '当前小程序身份不可用' };
  const accountId = createHash('sha256').update(`${APPID}:${OPENID}`).digest('hex');
  if (event.action === 'snapshot') return snapshot(accountId);
  if (event.action === 'notices') return { ok: true, notices: await listNotices(accountId) };
  if (event.action === 'sync') return synchronize(accountId, event.changes);
  return await community(event, accountId) || { ok: false, message: '未知的云端操作' };
};
