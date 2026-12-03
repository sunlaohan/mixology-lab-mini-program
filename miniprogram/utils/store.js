const catalog = require('./catalog');
const cloud = require('./cloud');
const { showError } = require('./feedback');
const KEY = 'omm-local-v1';
const SESSION_TIMEOUT = 24 * 60 * 60 * 1000;
const clone = value => JSON.parse(JSON.stringify(value));

function defaults() {
  return {
    age: 'unknown', loggedIn: false,
    profile: { name: '调酒师', bio: '', avatar: '' },
    likes: [], favorites: [], follows: [], blocks: [],
    noticesRead: [], chatReads: {}, mutedThreads: [],
    drafts: [], published: [], records: [], reports: [],
    comments: [], session: null, lastCompletion: null, privacy: '所有人'
  };
}

let cached;
let account = null;
let signingIn = null;
let sending = null;
let schedule;
let resolvingConflict = false;
const syncedFields = ['profile', 'likes', 'favorites', 'follows', 'blocks', 'noticesRead', 'chatReads', 'mutedThreads', 'drafts', 'records', 'reports', 'privacy'];
let publicRecipes = [];
let publicFetch = null;
let catalogRefreshedAt = 0;

function read() {
  if (!cached) cached = { ...defaults(), ...(wx.getStorageSync(KEY) || {}) };
  if (cloud.enabled && !account && cached.loggedIn) cached = { ...defaults(), age: cached.age };
  return cached;
}

function write(patch) {
  const next = { ...read(), ...patch };
  try {
    if (account) {
      const dirty = { ...account.dirty };
      syncedFields.filter(key => Object.prototype.hasOwnProperty.call(patch, key)).forEach(key => { dirty[key] = id(); });
      persistAccount(next, { ...account, dirty });
      clearTimeout(schedule);
      schedule = setTimeout(() => flushCloud().catch(() => {}), 450);
    } else {
      wx.setStorageSync(KEY, next);
    }
  } catch (error) {
    showError('本机存储空间不足');
    throw error;
  }
  cached = next;
  return next;
}

function persistAccount(state, metadata) {
  wx.setStorageSync(metadata.key, { state, versions: metadata.versions, dirty: metadata.dirty });
  account = metadata;
  cached = state;
}

function connectCloud(session) {
  if (account && session === undefined) return Promise.resolve();
  const nextSession = session || '';
  if (signingIn?.session === nextSession) return signingIn.promise;

  const connect = () => readCloudAccount(nextSession);
  const pending = signingIn ? signingIn.promise.then(connect, connect) : connect();
  const attempt = { session: nextSession };
  attempt.promise = pending.finally(() => {
    if (signingIn === attempt) signingIn = null;
  });
  signingIn = attempt;
  return attempt.promise;
}

const cloudPreferenceKey = () => `${KEY}:remember-cloud:${cloud.envId}`;

async function restoreCloud() {
  if (!cloud.enabled || read().age !== 'adult') return false;
  const saved = wx.getStorageSync(cloudPreferenceKey());
  if (!saved) return false;
  try {
    await connectCloud(typeof saved === 'string' ? saved : undefined);
    return true;
  } catch (error) {
    if (error.code === 'AUTH_SESSION_EXPIRED') wx.removeStorageSync(cloudPreferenceKey());
    throw error;
  }
}

async function readCloudAccount(session) {
  if (sending) await sending;
  const [response, membership] = await Promise.all([
    cloud.call('snapshot', {}, { session }), cloud.call('register', {}, { session })
  ]);
  const guest = read();
  const changedAccount = account && account.id !== response.accountId;
  const key = `${KEY}:cloud:${cloud.envId}:${response.accountId}`;
  const local = wx.getStorageSync(key) || {};
  const dirty = local.dirty || {};
  const versions = { ...response.versions };
  const state = {
    ...defaults(), ...response.state, age: guest.age, loggedIn: true,
    session: local.state?.session || (!changedAccount ? guest.session : null),
    lastCompletion: local.state?.lastCompletion || (!changedAccount ? guest.lastCompletion : null)
  };
  Object.keys(dirty).forEach(field => {
    state[field] = local.state[field];
    versions[field] = local.versions[field] || 0;
  });
  persistAccount(state, {
    key, id: response.accountId, dirty, versions, notices: response.notices, moderator: membership.moderator,
    systemAdmin: membership.systemAdmin, session
  });
  cloud.setSession(session);
  if (changedAccount) { publicRecipes = []; catalogRefreshedAt = 0; }
  wx.setStorageSync(cloudPreferenceKey(), session || true);
  flushCloud().catch(() => {});
}

function settleConflict(keys, response, sent) {
  resolvingConflict = true;
  wx.showModal({
    title: '另一台设备更新了数据',
    content: '部分内容同时在两台设备上修改。请选择要保留的版本。',
    confirmText: '保留本机',
    cancelText: '使用云端',
    success: result => {
      if (!account) return;
      const next = { ...read() };
      const dirty = { ...account.dirty };
      keys.forEach(key => {
        if (result.cancel && dirty[key] === sent[key].id) {
          next[key] = response.state[key] ?? defaults()[key];
          delete dirty[key];
        }
      });
      persistAccount(next, { ...account, dirty, versions: { ...account.versions, ...response.versions } });
    },
    complete: () => {
      resolvingConflict = false;
      setTimeout(() => flushCloud().catch(() => {}), 0);
    }
  });
}

function flushCloud() {
  if (sending) return sending;
  if (!account || resolvingConflict || !Object.keys(account.dirty).length) return Promise.resolve();
  sending = syncCloud().finally(() => { sending = null; });
  return sending;
}

async function syncCloud() {
  while (account && !resolvingConflict && Object.keys(account.dirty).length) {
    const current = account;
    const sent = {};
    Object.keys(current.dirty).forEach(key => {
      sent[key] = { id: current.dirty[key], version: current.versions[key] || 0, value: read()[key] };
    });
    const response = await cloud.call('sync', { changes: sent });
    if (account?.id !== current.id) return;
    const dirty = { ...account.dirty };
    const versions = { ...account.versions };
    Object.keys(sent).filter(key => !response.conflicts.includes(key)).forEach(key => {
      if (dirty[key] === sent[key].id) delete dirty[key];
      versions[key] = response.versions[key];
    });
    persistAccount(read(), { ...account, dirty, versions });
    if (response.conflicts.length) settleConflict(response.conflicts, response, sent);
  }
}

async function disconnectCloud() {
  await flushCloud();
  if (resolvingConflict || (account && Object.keys(account.dirty).length)) throw new Error('还有内容待同步');
  if (account?.session) await cloud.call('accountSignOut');
  if (account) wx.removeStorageSync(account.key);
  dropAccount();
}

function dropAccount() {
  const age = read().age;
  wx.removeStorageSync(cloudPreferenceKey());
  cloud.setSession('');
  cloud.clearImages();
  publicRecipes = [];
  catalogRefreshedAt = 0;
  account = null;
  cached = null;
  write({ age, loggedIn: false, session: null, lastCompletion: null });
}

cloud.onSessionExpired(dropAccount);

function notices() {
  return cloud.enabled ? account?.notices || [] : catalog.notifications;
}

async function refreshNotices() {
  if (!account) return;
  const accountId = account.id;
  const response = await cloud.call('notices');
  if (account?.id === accountId) account.notices = response.notices;
}

async function refreshModerator() {
  const accountId = account?.id;
  if (!accountId) return false;
  const membership = await cloud.call('register');
  if (account?.id !== accountId) return false;
  account.moderator = membership.moderator;
  account.systemAdmin = membership.systemAdmin;
  return account.moderator;
}

function id() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function recipes() {
  const state = read();
  const edits = read().loggedIn ? state.published : [];
  const recipes = new Map(catalog.recipes.map(recipe => [recipe.id, recipe]));
  for (const recipe of publicRecipes) recipes.set(recipe.id, { ...recipe, author: recipe.ownerId === account?.id ? 'me' : recipe.ownerId });
  for (const recipe of edits) recipes.set(recipe.id, recipe);
  return [...recipes.values()].filter(recipe => recipe.visibility !== 'hidden' && (recipe.official || !state.blocks.includes(recipe.author)));
}

function refreshCatalog(force = false) {
  if (!force && Date.now() - catalogRefreshedAt < 30000) return Promise.resolve();
  if (publicFetch) return publicFetch;
  publicFetch = cloud.call('listPublished').then(result => {
    publicRecipes = result.recipes;
    catalogRefreshedAt = Date.now();
  }).finally(() => { publicFetch = null; });
  return publicFetch;
}

async function fetchRecipe(recipeId) {
  const builtIn = catalog.recipes.some(item => item.id === recipeId);
  let recipe;
  try { ({ recipe } = await cloud.call('getRecipe', { id: recipeId })); }
  catch (error) {
    if (builtIn) return recipeById(recipeId);
    throw error;
  }
  if (builtIn && !recipe) return recipeById(recipeId);
  publicRecipes = [ ...(recipe ? [recipe] : []), ...publicRecipes.filter(item => item.id !== recipeId) ];
  return recipe ? catalog.decorate({ ...recipe, author: recipe.ownerId === account?.id ? 'me' : recipe.ownerId }, read().profile) : null;
}

async function refreshMyRecipes() {
  const accountId = account?.id;
  if (!accountId) return;
  const result = await cloud.call('myRecipes');
  if (account?.id === accountId) write({ published: result.published, reviewStatuses: result.status });
}

function cloudStatus(recipeId) {
  return read().reviewStatuses?.find(item => item.id === recipeId);
}

async function relation(key, id) {
  const collection = key === 'follow' ? 'follows' : 'likes';
  const enabled = !read()[collection].includes(id);
  const result = await cloud.call('relation', { kind: key, id, enabled });
  const current = read()[collection].filter(item => item !== id);
  write({ [collection]: result.enabled ? [id, ...current] : current });
  if (key === 'like') publicRecipes = publicRecipes.map(item => item.id === id ? { ...item, likeCount: result.likeCount } : item);
  return result;
}

function recipeById(recipeId) {
  const state = read();
  const recipe = recipes().find(item => item.id === recipeId);
  return recipe ? catalog.decorate(recipe, state.profile) : null;
}

function toggle(key, value) {
  const values = read()[key];
  const active = !values.includes(value);
  write({ [key]: active ? [value, ...values] : values.filter(item => item !== value) });
  return active;
}

function unread() {
  const state = read();
  if (!state.loggedIn) return 0;
  return notices().filter(item => !state.noticesRead.includes(item.id)).length;
}

function session() {
  const current = read().session;
  if (current && Date.now() - current.updated >= SESSION_TIMEOUT) {
    write({ session: null });
    return null;
  }
  return current;
}

function saveSession(current) {
  write({ session: current ? { ...current, updated: Date.now() } : null });
}

function complete(current) {
  const { records, loggedIn, lastCompletion } = read();
  const earlier = records.find(item => item.id === current.id) || (lastCompletion?.id === current.id ? lastCompletion : null);
  if (earlier) return earlier;
  if (current.confirmed.length !== current.recipe.steps.length) return null;
  const record = {
    id: current.id, recipe: current.recipe, servings: current.servings, completed: Date.now(),
    confirmed: current.confirmed, saved: loggedIn && !current.trial, trial: current.trial
  };
  write({ session: null, lastCompletion: record, records: record.saved ? [record, ...records] : records });
  return record;
}

function saveCompletion(recordId) {
  const { lastCompletion, records, loggedIn } = read();
  if (!loggedIn || lastCompletion?.id !== recordId || lastCompletion.trial || lastCompletion.saved) return;
  const record = { ...lastCompletion, saved: true };
  write({ lastCompletion: record, records: [record, ...records.filter(item => item.id !== recordId)] });
}

function saveDraft(draft) {
  const { drafts } = read();
  const previous = drafts.find(item => item.id === draft.id);
  if (previous?.status === 'pending' && draft.status === 'pending') return previous;
  const saved = { ...clone(draft), updated: Date.now() };
  write({ drafts: [saved, ...drafts.filter(item => item.id !== saved.id)] });
  return saved;
}

module.exports = {
  read, write, recipes, recipeById, toggle, unread, notices, session, saveSession, complete, saveCompletion, saveDraft, id, clone,
  connectCloud, restoreCloud, disconnectCloud, flushCloud, refreshNotices, accountId: () => account?.id || '',
  isModerator: () => !!account?.moderator,
  isSystemAdmin: () => !!account?.systemAdmin,
  refreshModerator, refreshCatalog, fetchRecipe, refreshMyRecipes, cloudStatus, relation
};
