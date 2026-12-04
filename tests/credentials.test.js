const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCredentials } = require('../cloudfunctions/mixologyAccount/credentials');

const owner = 'a'.repeat(64);
const secondWechat = 'b'.repeat(64);
const thirdWechat = 'c'.repeat(64);
const name = 'TestMixer_01';
const password = 'Test-Password#18';
const nextPassword = 'New-Password#62';

function fixture(getPhoneNumber) {
  const docs = new Map();
  const clone = value => structuredClone(value);
  let now = 1_796_280_000_000;
  let queue = Promise.resolve();
  const collection = {
    where(filter) {
      return { limit: () => ({ get: async () => ({
        data: [...docs.values()].filter(value => Object.entries(filter).every(([key, entry]) => value[key] === entry)).slice(0, 1).map(clone)
      }) }) };
    },
    async add({ data }) {
      if (docs.has(data._id)) throw new Error('duplicate document');
      docs.set(data._id, clone(data));
    },
    doc(id) {
      return {
        get: async () => ({ data: clone(docs.get(id)) }),
        set: async ({ data }) => { docs.set(id, { _id: id, ...clone(data) }); },
        update: async ({ data }) => { docs.set(id, { ...docs.get(id), ...clone(data) }); },
        remove: async () => { docs.delete(id); }
      };
    }
  };
  const db = {
    collection: () => collection,
    runTransaction(operation) {
      const next = queue.then(() => operation(db));
      queue = next.catch(() => {});
      return next;
    }
  };
  const auth = createCredentials({ db, getPhoneNumber, clock: () => now });
  const call = async (action, data = {}, caller = owner) => {
    const identity = data.session ? await auth.authorize(data.session, caller) : null;
    return auth.handle({ action, ...data }, caller, identity, `wx-${caller}`);
  };
  const advance = ms => { now += ms; };
  return { docs, call, authorize: auth.authorize, security: auth.security, accountForWechat: auth.accountForWechat, advance };
}

test('注册保留微信账号 ID，用户名大小写不重复，密码可用于另一个微信', async () => {
  const f = fixture();
  const oldLogin = await f.call('accountWechat');
  assert.equal((await f.authorize(oldLogin.session, owner)).accountId, owner);
  assert.equal((await f.call('accountCreate', { username: name, password })).ok, false);
  assert.equal((await f.call('accountCreate', { username: '13800000000', password, agreed: true })).ok, false);
  const created = await f.call('accountCreate', { username: name, password, agreed: true, session: oldLogin.session });
  assert.equal(created.ok, true);
  assert.match(created.recoveryCode, /^ML(?:-[A-F0-9]{4}){8}$/);
  assert.equal(await f.authorize(oldLogin.session, owner), null);
  assert.equal((await f.authorize(created.session, owner)).accountId, owner);
  assert.equal(await f.authorize(created.session, secondWechat), null);
  assert.equal((await f.call('accountCreate', { username: name.toLowerCase(), password, agreed: true }, secondWechat)).code, 'ACCOUNT_USERNAME_TAKEN');
  assert.equal((await f.call('accountCreate', { username: 'another_name', password, agreed: true })).code, 'ACCOUNT_ALREADY_REGISTERED');
  const loggedIn = await f.call('accountLogin', { username: name.toLowerCase(), password }, secondWechat);
  assert.equal((await f.authorize(loggedIn.session, secondWechat)).accountId, owner);
  assert.equal((await f.security(owner, secondWechat)).canRecoverWithCurrentWechat, false);
  for (const secret of [password, created.recoveryCode, created.session]) {
    assert.equal(JSON.stringify([...f.docs.values()]).includes(secret), false);
  }
});

test('微信手机号回填仅授权当前微信注册，账号归属和密码登录沿用原流程', async () => {
  const phone = '13800000000';
  const f = fixture(async (code, openid) => {
    if (code !== openid) throw new Error('微信授权码无效');
    return { phoneInfo: { countryCode: '86', purePhoneNumber: phone } };
  });
  const register = username => ({ username, password, agreed: true });
  assert.equal((await f.call('accountWechatPhone', { code: `wx-${owner}` }, secondWechat)).code, 'ACCOUNT_PHONE_UNAVAILABLE');
  assert.equal((await f.call('accountWechatPhone', { code: `wx-${owner}` })).username, phone);
  assert.equal((await f.call('accountCreate', register(phone), secondWechat)).code, 'ACCOUNT_PHONE_AUTHORIZATION_REQUIRED');
  assert.equal((await f.call('accountCreate', register('13900000000'))).code, 'ACCOUNT_PHONE_AUTHORIZATION_REQUIRED');

  f.advance(15 * 60_000 + 1);
  assert.equal((await f.call('accountCreate', register(phone))).code, 'ACCOUNT_PHONE_AUTHORIZATION_REQUIRED');
  await f.call('accountWechatPhone', { code: `wx-${owner}` });
  const created = await f.call('accountCreate', register(`+86${phone}`));
  assert.equal(created.username, phone);
  assert.equal((await f.authorize(created.session, owner)).accountId, owner);
  assert.equal([...f.docs.values()].some(row => row.kind === 'account-phone-authorization'), false);

  await f.call('accountWechatPhone', { code: `wx-${secondWechat}` }, secondWechat);
  assert.equal((await f.call('accountCreate', register(phone), secondWechat)).code, 'ACCOUNT_USERNAME_TAKEN');
  assert.equal((await f.call('accountLogin', { username: phone, password: 'InvalidPassword' }, secondWechat)).ok, false);
  const loggedIn = await f.call('accountLogin', { username: `+86${phone}`, password }, secondWechat);
  assert.equal((await f.authorize(loggedIn.session, secondWechat)).accountId, owner);
  assert.equal((await f.call('accountRecover', { method: 'wechat' })).username, phone);
});

test('微信和恢复码可找回账号，重置密码轮换恢复码并撤销旧会话', async () => {
  const f = fixture();
  const created = await f.call('accountCreate', { username: name, password, agreed: true });
  assert.equal((await f.call('accountRecover', { method: 'wechat' }, secondWechat)).ok, false);
  assert.equal((await f.call('accountRecover', { method: 'wechat' })).username, name);
  assert.equal((await f.call('accountRecover', { method: 'code', recoveryCode: created.recoveryCode.toLowerCase() }, secondWechat)).username, name);
  const existing = await f.call('accountLogin', { username: name, password }, secondWechat);
  const reset = await f.call('accountReset', {
    method: 'code', recoveryCode: created.recoveryCode, username: name, password: nextPassword
  }, thirdWechat);
  assert.equal(reset.ok, true);
  assert.notEqual(reset.recoveryCode, created.recoveryCode);
  assert.equal((await f.authorize(reset.session, thirdWechat)).accountId, owner);
  assert.equal(await f.authorize(existing.session, secondWechat), null);
  assert.equal(await f.authorize(created.session, owner), null);
  assert.equal((await f.call('accountRecover', { method: 'code', recoveryCode: created.recoveryCode })).ok, false);
  assert.equal((await f.call('accountLogin', { username: name, password })).ok, false);
  const current = await f.call('accountLogin', { username: name, password: nextPassword });
  assert.equal(current.ok, true);
  await f.call('accountSignOut', { session: current.session });
  assert.equal(await f.authorize(current.session, owner), null);
});

test('修改密码和更新恢复码需验证当前密码，凭据变更保留归属', async () => {
  const f = fixture();
  const created = await f.call('accountCreate', { username: name, password, agreed: true });
  const wrong = await f.call('accountRotateRecovery', { session: created.session, currentPassword: 'InvalidPassword' });
  assert.equal(wrong.ok, false);
  const rotate = await f.call('accountRotateRecovery', { session: created.session, currentPassword: password });
  assert.notEqual(rotate.recoveryCode, created.recoveryCode);
  assert.equal((await f.call('accountRecover', { method: 'code', recoveryCode: created.recoveryCode })).ok, false);
  const change = await f.call('accountChangePassword', {
    session: created.session, currentPassword: password, password: nextPassword
  });
  assert.equal(change.ok, true);
  assert.equal(await f.authorize(created.session, owner), null);
  const wxReset = await f.call('accountReset', { method: 'wechat', username: name, password });
  assert.equal((await f.authorize(wxReset.session, owner)).accountId, owner);
  f.advance(30 * 24 * 60 * 60_000 + 1);
  assert.equal(await f.authorize(wxReset.session, owner), null);
});

test('并发注册同一个账号只会成功一次', async () => {
  const f = fixture();
  const data = { username: name, password, agreed: true };
  const outcomes = await Promise.all([f.call('accountCreate', data), f.call('accountCreate', data, secondWechat)]);
  assert.equal(outcomes.filter(result => result.ok).length, 1);
  assert.equal(outcomes.find(result => !result.ok).code, 'ACCOUNT_USERNAME_TAKEN');
});

test('修改账号验证当前密码，原账号失效，新的手机号需授权且归属不变', async () => {
  const phone = '13900000001';
  const f = fixture(async () => ({ phoneInfo: { countryCode: '86', purePhoneNumber: phone } }));
  const created = await f.call('accountCreate', { username: name, password, agreed: true });
  await f.call('accountCreate', { username: 'other_account', password, agreed: true }, secondWechat);
  const change = (session, username, currentPassword = password) =>
    f.call('accountChangeUsername', { session, username, currentPassword });
  assert.equal((await change(created.session, 'new_name', 'wrong-password')).ok, false);
  assert.equal((await change(created.session, 'OTHER_ACCOUNT')).code, 'ACCOUNT_USERNAME_TAKEN');
  const renamed = await change(created.session, 'NewMixer_02');
  assert.equal(renamed.username, 'NewMixer_02');
  assert.equal(await f.authorize(created.session, owner), null);
  assert.equal((await f.call('accountLogin', { username: name, password }, thirdWechat)).ok, false);
  assert.equal((await f.authorize(renamed.session, owner)).accountId, owner);
  assert.equal((await f.call('accountRecover', { method: 'wechat' })).username, 'NewMixer_02');
  assert.equal((await change(renamed.session, phone)).code, 'ACCOUNT_PHONE_AUTHORIZATION_REQUIRED');
  await f.call('accountWechatPhone', { code: 'phone-consent' });
  const changedToPhone = await change(renamed.session, `+86${phone}`);
  assert.equal(changedToPhone.username, phone);
  assert.equal((await f.authorize(changedToPhone.session, owner)).accountId, owner);
  const security = await f.security(owner, owner);
  assert.equal(security.hasPassword, true);
  assert.equal(security.password, undefined);
  assert.match(security.wechatBindingLabel, /^[0-9A-F]{8}$/);
});

test('换绑兼容旧账号，要求确认和密码，旧微信退出且账号归属不变', async () => {
  const f = fixture();
  const created = await f.call('accountCreate', { username: name, password, agreed: true });
  for (const [id, row] of f.docs) {
    if (row.kind === 'account-wechat-binding') f.docs.delete(id);
    if (row.kind === 'account-credential') delete row.wechat;
  }
  const old = await f.call('accountWechat');
  const initialSecurity = await f.security(owner, owner);
  const login = await f.call('accountLogin', { username: name, password }, secondWechat);
  const params = { session: login.session, currentPassword: password };
  assert.equal((await f.call('accountRebindWechat', params, secondWechat)).ok, false);
  assert.equal((await f.call('accountRebindWechat', { ...params, confirmed: true, currentPassword: 'wrong-password' }, secondWechat)).ok, false);
  assert.equal((await f.call('accountRebindWechat', { currentPassword: password, confirmed: true }, secondWechat)).code, 'AUTH_SESSION_EXPIRED');
  assert.equal(await f.accountForWechat(owner), owner);

  const changed = await f.call('accountRebindWechat', { ...params, confirmed: true }, secondWechat);
  assert.equal(changed.ok, true);
  assert.equal((await f.authorize(changed.session, secondWechat)).accountId, owner);
  assert.equal(await f.authorize(old.session, owner), null);
  assert.equal(await f.authorize(created.session, owner), null);
  assert.equal(await f.authorize(login.session, secondWechat), null);
  assert.equal((await f.call('accountRecover', { method: 'wechat' })).code, 'ACCOUNT_WECHAT_UNKNOWN');
  assert.equal((await f.call('accountRecover', { method: 'wechat' }, secondWechat)).username, name);
  assert.equal((await f.call('accountRecover', { method: 'code', recoveryCode: created.recoveryCode }, thirdWechat)).username, name);
  const quick = await f.call('accountWechat', {}, secondWechat);
  assert.equal((await f.authorize(quick.session, secondWechat)).accountId, owner);
  const oldWechat = await f.call('accountWechat');
  assert.notEqual((await f.authorize(oldWechat.session, owner)).accountId, owner);
  const security = await f.security(owner, secondWechat);
  assert.equal(security.canRecoverWithCurrentWechat, true);
  assert.notEqual(security.wechatBindingLabel, initialSecurity.wechatBindingLabel);
});

test('换绑保护微信已用账号，并发换绑只有一次成功', async () => {
  const f = fixture();
  await f.call('accountCreate', { username: name, password, agreed: true });
  const occupied = await f.call('accountWechat', {}, thirdWechat);
  const change = async caller => {
    const login = await f.call('accountLogin', { username: name, password }, caller);
    return f.call('accountRebindWechat', { session: login.session, currentPassword: password, confirmed: true }, caller);
  };
  assert.equal((await change(thirdWechat)).code, 'ACCOUNT_WECHAT_OCCUPIED');
  assert.equal((await f.authorize(occupied.session, thirdWechat)).accountId, thirdWechat);
  const candidates = [secondWechat, 'd'.repeat(64)];
  const outcomes = await Promise.all(candidates.map(change));
  assert.equal(outcomes.filter(result => result.ok).length, 1);
  const winner = candidates[outcomes.findIndex(result => result.ok)];
  const loser = candidates.find(candidate => candidate !== winner);
  assert.equal(await f.accountForWechat(winner), owner);
  assert.equal(await f.accountForWechat(loser), loser);
});
