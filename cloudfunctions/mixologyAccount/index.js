const { createHash, randomInt } = require('node:crypto');
const cloud = require('wx-server-sdk');
const { createCommunity, isBundledRecipeImage, filterCommentNotices } = require('./community');
const { createCredentials, expired } = require('./credentials');
const { createAdministration, WELCOME_COVER, BROADCAST, SYSTEM_NAME } = require('./administration');
const systemAccount = require('./system-account');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const accounts = db.collection('mixology_accounts');
const notifications = db.collection('mixology_notifications');
const environment = 'mixology-d8gcwb4r5ca15d011';
const arrayLimits = {
  likes: 1000, favorites: 1000, follows: 1000, blocks: 1000, noticesRead: 1000,
  threadRead: 100, mutedThreads: 100, drafts: 60, records: 500, reports: 150, comments: 500
};
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const text = (value, size) => typeof value === 'string' && value.length <= size;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => text(value, 80) && idPattern.test(value);

function validFile(value, accountId) {
  if (!value) return true;
  if (!text(value, 350)) return false;
  const file = /^cloud:\/\/([^/]+)\/private\/([a-f0-9]{64})\/([a-zA-Z0-9][a-zA-Z0-9._-]*)$/.exec(value);
  return !!file && file[2] === accountId && (file[1] === environment || file[1].startsWith(environment + '.'));
}

function validRecipe(recipe, accountId, draft) {
  const validImage = value => validFile(value, accountId) || isBundledRecipeImage(value);
  return object(recipe) && validId(recipe.id) && text(recipe.name, 30) && text(recipe.intro, 200) &&
    validImage(recipe.cover) && Array.isArray(recipe.ingredients) && recipe.ingredients.length <= 30 &&
    Array.isArray(recipe.tools) && recipe.tools.length <= 10 && recipe.tools.every(value => text(value, 30)) &&
    Array.isArray(recipe.tastes) && recipe.tastes.length <= 3 &&
    Array.isArray(recipe.steps) && recipe.steps.length <= 20 &&
    recipe.ingredients.every(item => object(item) && validId(item.id) && text(item.name, 30)) &&
    recipe.steps.every(step => object(step) && validId(step.id) && text(step.title, 50) && text(step.description, 500) &&
      Array.isArray(step.uses) && step.uses.length <= 30 && validImage(step.image)) &&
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

function accountData(doc, accountId = doc?._id) {
  const fields = doc?.fields || {};
  const state = {};
  const versions = {};
  Object.entries(fields).forEach(([key, field]) => {
    state[key] = field.value;
    versions[key] = field.version;
  });
  if (accountId === systemAccount) state.profile = { avatar: '', bio: '', ...state.profile, name: SYSTEM_NAME };
  return { state, versions };
}

async function listNotices(accountId) {
  const [personal, broadcasts] = await Promise.all([accountId, BROADCAST].map(recipient =>
    notifications.where({ recipient }).orderBy('createdAt', 'desc').limit(100).get()));
  const newest = [...personal.data, ...broadcasts.data].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  const latest = await filterCommentNotices(db, newest);
  const isSystemAuthor = item => item.authorId === systemAccount || item.recipient === BROADCAST;
  const profile = latest.some(isSystemAuthor) ? accountData(await findAccount(systemAccount)).state.profile : null;
  const data = latest.map(item => isSystemAuthor(item) ? {
    ...item, authorName: SYSTEM_NAME, authorAvatar: profile?.avatar || ''
  } : item);
  const avatars = [...new Set(data.filter(item => item.authorAvatar && validFile(item.authorAvatar,
    isSystemAuthor(item) ? systemAccount : item.authorId)).map(item => item.authorAvatar))];
  const links = new Map();
  while (avatars.length) {
    const fileList = avatars.splice(0, 40).map(fileID => ({ fileID, maxAge: 300 }));
    const result = await cloud.getTempFileURL({ fileList }).catch(() => null);
    result?.fileList?.forEach(file => { if (file.status === 0) links.set(file.fileID, file.tempFileURL); });
  }
  return data.map(item => ({
    id: item._id, category: item.category, title: item.title, summary: item.summary,
    body: item.body, time: item.time, icon: item.icon, recipeId: item.recipeId, authorId: item.authorId,
    authorName: item.authorName, createdAt: item.createdAt, commentId: item.commentId, messageType: item.messageType,
    avatarImage: item.cover === WELCOME_COVER ? WELCOME_COVER : links.get(item.authorAvatar) || ''
  }));
}

function defaultProfile(accountId) {
  if (accountId === systemAccount) return { version: 0, value: { name: SYSTEM_NAME, bio: '', avatar: '' } };
  const code = randomInt(36 ** 3).toString(36).toUpperCase().padStart(3, '0');
  return { version: 0, value: { name: `调酒师 ${code}`, bio: '', avatar: '' } };
}

async function findAccount(accountId) {
  const { data } = await accounts.where({ _id: accountId }).limit(1).get();
  return data[0];
}

async function ensureAccount(accountId) {
  const existing = await findAccount(accountId);
  if (existing) return existing;
  const initial = { _id: accountId, fields: { profile: defaultProfile(accountId) } };
  try {
    await accounts.add({ data: initial });
    return initial;
  } catch (error) {
    const concurrent = await findAccount(accountId);
    if (concurrent) return concurrent;
    throw error;
  }
}

async function snapshotAccount(accountId) {
  const doc = await ensureAccount(accountId);
  if (doc.fields?.profile) return doc;

  return db.runTransaction(async transaction => {
    const ref = transaction.collection('mixology_accounts').doc(accountId);
    const { data } = await ref.get();
    if (data.fields?.profile) return data;
    const fields = { ...data.fields, profile: defaultProfile(accountId) };
    await ref.set({ data: { fields, updatedAt: db.serverDate() } });
    return { fields };
  });
}

async function snapshot(accountId) {
  const [doc, notices] = await Promise.all([snapshotAccount(accountId), listNotices(accountId)]);
  return { ok: true, accountId, ...accountData(doc, accountId), notices };
}

async function synchronize(accountId, changes) {
  if (!validChanges(changes, accountId)) return { ok: false, message: '保存内容超出限制或格式有误' };
  await ensureAccount(accountId);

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
      const value = key === 'profile' && accountId === systemAccount ? { ...change.value, name: SYSTEM_NAME } : change.value;
      fields[key] = { version: version + 1, mutation: change.id, value };
      changed = true;
    });
    if (Buffer.byteLength(JSON.stringify(fields)) > 900000) return { ok: false, message: '云端个人记录容量已满' };
    if (changed) await ref.set({ data: { fields, updatedAt: db.serverDate() } });
    return { ok: true, conflicts, ...accountData({ fields }, accountId) };
  });
}

const credentials = createCredentials({
  db,
  getPhoneNumber: (code, openid) => cloud.openapi.phonenumber.getPhoneNumber({ code, openid })
});
const administration = createAdministration({ db, cloud, validFile, systemAccount });
const community = createCommunity({ db, cloud, accountData, validFile, systemAccount, administration });
const adminRecipeActions = new Set(['seedBuiltInRecipes', 'publishOfficialRecipe', 'reviewQueue', 'review']);

exports.main = async event => {
  const { OPENID, APPID } = cloud.getWXContext();
  if (!OPENID || APPID !== 'wx7195d55d5fb1bb17') return { ok: false, message: '当前小程序身份不可用' };
  const caller = createHash('sha256').update(`${APPID}:${OPENID}`).digest('hex');
  try {
    const identity = event.session ? await credentials.authorize(event.session, caller) : null;
    if (credentials.accepts(event.action)) {
      if (event.action === 'accountCreate' && event.session && !identity) return expired();
      const result = await credentials.handle(event, caller, identity, OPENID);
      if (result.ok && (event.action === 'accountCreate' || event.action === 'accountWechat')) {
        try { await community({ action: 'register' }, result.accountId, true); }
        catch { console.warn('mixologyAccount welcome message will retry on account connection'); }
      }
      return result;
    }
    if (event.session && !identity) return expired();
    if (event.action === 'security' && !identity) return expired();
    const accountId = identity?.accountId || await credentials.accountForWechat(caller);
    if (administration.accepts(event.action) || adminRecipeActions.has(event.action)) {
      if (!identity) return expired();
      if (administration.accepts(event.action)) return await administration.handle(event, accountId);
    }
    if (event.action === 'snapshot') return { ...await snapshot(accountId), loginMethod: identity?.loginMethod || 'wechat' };
    if (event.action === 'security') return await credentials.security(accountId, caller);
    if (event.action === 'notices') return { ok: true, notices: await listNotices(accountId) };
    if (event.action === 'sync') return await synchronize(accountId, event.changes);
    if (event.action === 'privateImage' && identity && event.file && validFile(event.file, accountId)) {
      const { fileList } = await cloud.getTempFileURL({ fileList: [{ fileID: event.file, maxAge: 300 }] });
      return { ok: true, url: fileList[0]?.tempFileURL || '' };
    }
    return await community(event, accountId, Boolean(identity)) || { ok: false, message: '未知的云端操作' };
  } catch (error) {
    const operation = credentials.accepts(event.action) ? event.action : 'account';
    const code = String(error.errCode || error.code || error.name || '').match(/^[A-Za-z0-9_-]{1,50}$/)?.[0];
    console.error('mixologyAccount service error', operation, code || 'unknown');
    return { ok: false, message: '云服务暂时不可用，请稍后重试', code: 'SERVICE_UNAVAILABLE' };
  }
};
