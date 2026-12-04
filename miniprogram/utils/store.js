const catalog = require('./catalog');
const cloud = require('./cloud');
const { showError } = require('./feedback');
const KEY = 'omm-local-v1';
const unavailableBuiltInsKey = 'mixology:unavailable-built-ins';
const SESSION_TIMEOUT = 24 * 60 * 60 * 1000;
const clone = value => JSON.parse(JSON.stringify(value));

function defaults() {
  return {
    loggedIn: false,
    profile: { name: '调酒师', bio: '', avatar: '' },
    likes: [], favorites: [], follows: [], blocks: [],
    noticesRead: [], chatReads: {}, mutedThreads: [],
    drafts: [], published: [], reviewStatuses: [], records: [], reports: [],
    comments: [], session: null, lastCompletion: null, privacy: '所有人'
  };
}

let cached;
let account = null;
let signingIn = null;
let sending = null;
let disconnecting = null;
let schedule;
let resolvingConflict = false;
const syncedFields = ['profile', 'likes', 'favorites', 'follows', 'blocks', 'noticesRead', 'chatReads', 'mutedThreads', 'drafts', 'records', 'reports', 'privacy'];
let publicRecipes = [];
let publicFetch = null;
let catalogRefreshedAt = 0;
let unavailableBuiltIns;
let catalogRevision = 0;
let ownedRecipeRequest = 0;

function invalidateCatalog() {
  catalogRefreshedAt = 0;
  publicFetch = null;
}

function read() {
  if (!cached) cached = { ...defaults(), ...(wx.getStorageSync(KEY) || {}) };
  if (cloud.enabled && !account && cached.loggedIn) cached = defaults();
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
      cached = next;
    }
  } catch (error) {
    showError('本机存储空间不足');
    throw error;
  }
  if (patch.profile) invalidateCatalog();
  return cached;
}

function persistAccount(state, metadata) {
  if (metadata.systemAdmin) state = { ...state, profile: { ...state.profile, name: catalog.authors.official.name } };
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
const sameSession = current => account?.id === current?.id && account?.session === current?.session;

async function restoreCloud() {
  if (!cloud.enabled) return false;
  const saved = wx.getStorageSync(cloudPreferenceKey());
  if (!saved) return false;
  try {
    if (typeof saved === 'string') {
      await connectCloud(saved);
    } else {
      const { session } = await cloud.call('accountWechat', {}, { session: '' });
      if (account || signingIn) return false;
      await connectCloud(session);
    }
    return true;
  } catch (error) {
    if (error.code === 'AUTH_SESSION_EXPIRED') wx.removeStorageSync(cloudPreferenceKey());
    throw error;
  }
}

async function readCloudAccount(session) {
  if (sending) await sending;
  const membership = await cloud.call('register', {}, { session });
  const response = await cloud.call('snapshot', {}, { session });
  const guest = read();
  const changedAccount = account && account.id !== response.accountId;
  const key = `${KEY}:cloud:${cloud.envId}:${response.accountId}`;
  const local = wx.getStorageSync(key) || {};
  const dirty = local.dirty || {};
  const versions = { ...response.versions };
  const state = {
    ...defaults(), ...response.state, loggedIn: true,
    published: local.state?.published || [], reviewStatuses: local.state?.reviewStatuses || [],
    session: local.state?.session || (!changedAccount ? guest.session : null),
    lastCompletion: local.state?.lastCompletion || (!changedAccount ? guest.lastCompletion : null)
  };
  Object.keys(dirty).forEach(field => {
    state[field] = local.state[field];
    versions[field] = local.versions[field] || 0;
  });
  if (!sameSession({ id: response.accountId, session })) {
    resolvingConflict = false;
    invalidateCatalog();
  }
  persistAccount(state, {
    key, id: response.accountId, dirty, versions, notices: response.notices, systemAdmin: membership.systemAdmin === true, session
  });
  cloud.setSession(session);
  if (changedAccount) publicRecipes = [];
  wx.setStorageSync(cloudPreferenceKey(), session || true);
  flushCloud().catch(() => {});
}

function settleConflict(keys, response, sent) {
  const current = account;
  resolvingConflict = true;
  wx.showModal({
    title: '另一台设备更新了数据',
    content: '部分内容同时在两台设备上修改。请选择要保留的版本。',
    confirmText: '保留本机',
    cancelText: '使用云端',
    success: result => {
      if (!sameSession(current)) return;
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
      if (!sameSession(current)) return;
      resolvingConflict = false;
      setTimeout(() => flushCloud().catch(() => {}), 0);
    }
  });
}

function flushCloud() {
  if (sending) return sending;
  if (!account || disconnecting || resolvingConflict || !Object.keys(account.dirty).length) return Promise.resolve();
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
    if (!sameSession(current)) return;
    if (sent.profile && !response.conflicts.includes('profile')) invalidateCatalog();
    const dirty = { ...account.dirty };
    const versions = { ...account.versions };
    Object.keys(sent).filter(key => !response.conflicts.includes(key)).forEach(key => {
      if (dirty[key] === sent[key].id) delete dirty[key];
      versions[key] = response.versions[key];
    });
    persistAccount(read(), { ...account, dirty, versions });
    if (response.conflicts.length) {
      if (!disconnecting) settleConflict(response.conflicts, response, sent);
      return;
    }
  }
}

function disconnectCloud() {
  if (disconnecting) return disconnecting;
  disconnecting = finishDisconnect(account, flushCloud()).finally(() => { disconnecting = null; });
  return disconnecting;
}

async function finishDisconnect(current, pendingSync) {
  await pendingSync.catch(() => {});
  if (!sameSession(current)) return;
  if (current?.session) {
    await cloud.call('accountSignOut', {}, { session: current.session }).catch(() => {});
    if (!sameSession(current)) return;
  }
  if (account && !Object.keys(account.dirty).length) wx.removeStorageSync(account.key);
  dropAccount();
}

function dropAccount() {
  wx.removeStorageSync(cloudPreferenceKey());
  clearTimeout(schedule);
  resolvingConflict = false;
  cloud.setSession('');
  cloud.clearImages();
  publicRecipes = [];
  catalogRevision++;
  invalidateCatalog();
  account = null;
  cached = null;
  write({ loggedIn: false, session: null, lastCompletion: null });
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

async function refreshSystemAdmin() {
  const accountId = account?.id;
  if (!accountId) return false;
  const membership = await cloud.call('register');
  if (account?.id !== accountId) return false;
  const systemAdmin = membership.systemAdmin === true;
  if (systemAdmin !== account.systemAdmin) persistAccount(read(), { ...account, systemAdmin });
  return systemAdmin;
}

function id() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function withCurrentProfile(creator) {
  if (!account || !creator) return creator;
  const own = creator.id === account.id || creator.id === 'me' || (creator.id === 'official' && account.systemAdmin);
  const profileVersion = account.versions.profile || 0;
  if (!own || (!account.dirty.profile && creator.profileVersion > profileVersion)) return creator;
  const { name, bio, avatar } = read().profile;
  return { ...creator, name, bio, avatar: Array.from(name)[0], avatarImage: avatar, profileVersion };
}

function withCurrentCreator(recipe) {
  const original = recipe.creator || (['me', 'official'].includes(recipe.author) ? catalog.authorFor(recipe.author, read().profile) : null);
  const creator = withCurrentProfile(original);
  return creator === original ? recipe : { ...recipe, creator };
}

function unavailableRecipeIds() {
  if (!unavailableBuiltIns) {
    const saved = wx.getStorageSync(unavailableBuiltInsKey);
    unavailableBuiltIns = new Set(Array.isArray(saved) ? saved : []);
  }
  return unavailableBuiltIns;
}

function cacheUnavailableBuiltIns(ids) {
  unavailableBuiltIns = new Set(ids);
  try { wx.setStorageSync(unavailableBuiltInsKey, [...unavailableBuiltIns]); }
  catch { /* Keep the current catalog accurate if local storage is full. */ }
}

function recipes() {
  const state = read();
  const edits = read().loggedIn ? state.published : [];
  const recipes = new Map(catalog.recipes.map(recipe => [recipe.id, recipe]));
  for (const recipe of publicRecipes) recipes.set(recipe.id, { ...recipe, author: recipe.ownerId === account?.id ? 'me' : recipe.ownerId });
  for (const recipe of edits) {
    const fresh = recipes.get(recipe.id);
    const creator = fresh?.creator;
    const useFreshCreator = creator && fresh.ownerId === recipe.ownerId &&
      (creator.profileVersion || 0) >= (recipe.creator?.profileVersion || 0);
    recipes.set(recipe.id, useFreshCreator ? { ...recipe, creator } : recipe);
  }
  const unavailable = unavailableRecipeIds();
  return [...recipes.values()].filter(recipe => !unavailable.has(recipe.id) && recipe.visibility !== 'hidden' && (recipe.official || !state.blocks.includes(recipe.author)))
    .map(withCurrentCreator);
}

function refreshCatalog(force = false) {
  if (!force && Date.now() - catalogRefreshedAt < 30000) return Promise.resolve();
  if (publicFetch) return publicFetch;
  const revision = catalogRevision;
  const request = cloud.call('listPublished').then(result => {
    if (catalogRevision !== revision || publicFetch !== request) return;
    publicRecipes = result.recipes;
    if (Array.isArray(result.unavailableBuiltInIds)) cacheUnavailableBuiltIns(result.unavailableBuiltInIds);
    catalogRefreshedAt = Date.now();
  }).finally(() => { if (publicFetch === request) publicFetch = null; });
  publicFetch = request;
  return request;
}

async function fetchRecipe(recipeId, { manage = false } = {}) {
  if (manage) {
    const current = account;
    const { recipe } = await cloud.call('getRecipe', { id: recipeId, manage: true });
    return sameSession(current) && recipe?.canManage ? catalog.decorate(withCurrentCreator(recipe), read().profile) : null;
  }
  const builtIn = catalog.recipes.some(item => item.id === recipeId);
  const revision = catalogRevision;
  let result;
  try { result = await cloud.call('getRecipe', { id: recipeId }); }
  catch (error) {
    if (builtIn) return recipeById(recipeId);
    throw error;
  }
  if (catalogRevision !== revision) return recipeById(recipeId);
  const { recipe, unavailable } = result;
  if (builtIn && unavailable) {
    const ids = unavailableRecipeIds();
    if (!ids.has(recipeId)) cacheUnavailableBuiltIns([...ids, recipeId]);
  } else if (builtIn && recipe && unavailableRecipeIds().has(recipeId)) {
    cacheUnavailableBuiltIns([...unavailableRecipeIds()].filter(id => id !== recipeId));
  }
  if (builtIn && !recipe && !unavailable) return recipeById(recipeId);
  publicRecipes = [ ...(recipe ? [recipe] : []), ...publicRecipes.filter(item => item.id !== recipeId) ];
  return recipe ? catalog.decorate(withCurrentCreator({ ...recipe, author: recipe.ownerId === account?.id ? 'me' : recipe.ownerId }), read().profile) : null;
}

async function refreshMyRecipes() {
  const current = account;
  if (!current) return;
  const request = ++ownedRecipeRequest;
  const result = await cloud.call('myRecipes');
  if (request === ownedRecipeRequest && sameSession(current)) {
    write({ published: result.published, reviewStatuses: result.status });
  }
}

async function removeRecipe(recipeId) {
  const current = account;
  if (!current) throw new Error('请先登录');
  await cloud.call('hideRecipe', { id: recipeId, remove: true });
  if (!sameSession(current)) return false;
  catalogRevision++;
  invalidateCatalog();
  ownedRecipeRequest++;
  publicRecipes = publicRecipes.filter(item => item.id !== recipeId);
  if (catalog.recipes.some(item => item.id === recipeId)) cacheUnavailableBuiltIns([...unavailableRecipeIds(), recipeId]);
  const { published, drafts, reviewStatuses } = read();
  const remainingDrafts = drafts.filter(item => item.recipeId !== recipeId);
  write({
    published: published.filter(item => item.id !== recipeId),
    ...(remainingDrafts.length !== drafts.length ? { drafts: remainingDrafts } : {}),
    reviewStatuses: [{ id: recipeId, status: 'removed' }, ...reviewStatuses.filter(item => item.id !== recipeId)]
  });
  return true;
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
  isSystemAdmin: () => !!account?.systemAdmin,
  refreshSystemAdmin, withCurrentProfile, invalidateCatalog, refreshCatalog, fetchRecipe, refreshMyRecipes, removeRecipe, cloudStatus, relation
};
