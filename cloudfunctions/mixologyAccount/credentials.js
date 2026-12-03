const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(scrypt);
const passwordOptions = { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 };
const minute = 60_000;
const sessionLifetime = 30 * 24 * 60 * minute;
const tokenPattern = /^[0-9a-f]{64}$/;
const actions = new Set([
  'accountCreate', 'accountLogin', 'accountWechatPhone', 'accountWechat', 'accountRecover', 'accountReset',
  'accountChangePassword', 'accountRotateRecovery', 'accountSignOut'
]);
const hash = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('hex');
const key = (prefix, value) => hash(prefix + ':' + value);
const credentialKey = owner => key('username-credential', owner);
const sessionKey = session => key('username-session', session);
const phoneAuthorizationKey = caller => key('account-phone-authorization', caller);
const validPassword = value => typeof value === 'string' && value.length >= 8 && value.length <= 64;
const validUsername = /^(?!\d{11}$)[a-zA-Z0-9_]{3,24}$/;
const phoneUsername = /^(?:1\d{10}|\+[1-9]\d{3,14})$/;
const invalidLogin = () => fail('账号或密码不正确', 'ACCOUNT_INVALID_CREDENTIALS');
const expired = () => fail('登录已失效，请重新登录', 'AUTH_SESSION_EXPIRED');
const phoneAuthorizationRequired = () => fail('请先授权要用来注册的微信手机号', 'ACCOUNT_PHONE_AUTHORIZATION_REQUIRED');

function username(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return /^\+861\d{10}$/.test(name) ? name.slice(3) : name;
}

function fail(message, code = 'ACCOUNT_INVALID') {
  return { ok: false, message, code };
}

async function createPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const digest = await scryptAsync(password, salt, 32, passwordOptions);
  return { salt, digest: digest.toString('hex') };
}

async function verifyPassword(password, stored) {
  if (!validPassword(password)) return false;
  const candidate = await scryptAsync(password, stored?.salt || 'mixology-password-check', 32, passwordOptions);
  const existing = Buffer.from(stored?.digest || '', 'hex');
  return existing.length === candidate.length && timingSafeEqual(existing, candidate);
}

function newRecoveryCode() {
  const raw = randomBytes(16).toString('hex').toUpperCase();
  return 'ML-' + raw.match(/.{4}/g).join('-');
}

function recoveryDigest(value) {
  if (typeof value !== 'string' || value.length > 80) return '';
  const code = value.toUpperCase().replace(/[\s-]/g, '').replace(/^ML/, '');
  return /^[A-F0-9]{32}$/.test(code) ? key('account-recovery', code) : '';
}

function createCredentials({ db, getPhoneNumber, clock = Date.now }) {
  const table = 'mixology_content';
  const rows = db.collection(table);

  async function one(where) {
    const { data } = await rows.where(where).limit(1).get();
    return data[0] || null;
  }

  async function ensure(id, initial) {
    if (await one({ _id: id })) return;
    try { await rows.add({ data: { _id: id, ...initial } }); }
    catch (error) { if (!await one({ _id: id })) throw error; }
  }

  function ref(transaction, id) { return transaction.collection(table).doc(id); }

  async function allow(label, caller, maximum) {
    const id = key(label, caller);
    await ensure(id, { kind: 'account-rate', attempts: [] });
    return db.runTransaction(async transaction => {
      const entry = ref(transaction, id);
      const { data } = await entry.get();
      const now = clock();
      const attempts = data.attempts.filter(time => time > now - 15 * minute);
      if (attempts.length >= maximum) return false;
      await entry.update({ data: { attempts: [...attempts, now] } });
      return true;
    });
  }

  function rowFor(owner) { return one({ _id: credentialKey(owner) }); }

  async function findAccount(input) {
    const name = username(input);
    if (!validUsername.test(name) && !phoneUsername.test(name)) return '';
    const alias = await one({ _id: key('account-username', name.toLowerCase()), kind: 'account-username' });
    return alias?.owner || '';
  }

  async function issue(owner, caller, revision, method) {
    const session = token();
    await rows.add({ data: {
      _id: sessionKey(session), kind: 'account-session', owner, caller, revision, method,
      expires: clock() + sessionLifetime
    } });
    return session;
  }

  async function authorize(session, caller) {
    if (typeof session !== 'string' || !tokenPattern.test(session)) return null;
    const login = await one({ _id: sessionKey(session) });
    if (!login || login.caller !== caller || login.expires <= clock() || login.revoked) return null;
    const current = await rowFor(login.owner);
    if ((current?.revision || 0) !== login.revision) return null;
    return { accountId: login.owner, loginMethod: login.method };
  }

  async function fillWechatPhone({ code }, caller, openid) {
    if (typeof code !== 'string' || !code.trim() || code.length > 512 || !openid) {
      return fail('请重新授权微信手机号', 'ACCOUNT_PHONE_CODE_INVALID');
    }
    if (!await allow('account-phone-rate', caller, 12)) return fail('尝试次数过多，请稍后重试');
    const response = await getPhoneNumber(code, openid).catch(() => null);
    const { countryCode, purePhoneNumber } = response?.phoneInfo || {};
    const name = countryCode === '86' ? purePhoneNumber : `+${countryCode}${purePhoneNumber}`;
    if (typeof name !== 'string' || !phoneUsername.test(name)) {
      return fail('暂时无法获取微信手机号，请重新授权或手动输入账号', 'ACCOUNT_PHONE_UNAVAILABLE');
    }
    await rows.doc(phoneAuthorizationKey(caller)).set({ data: {
      kind: 'account-phone-authorization', aliasId: key('account-username', name), expires: clock() + 15 * minute
    } });
    return { ok: true, username: name };
  }

  function authorizesPhone(authorization, aliasId) {
    return authorization?.aliasId === aliasId && authorization.expires > clock();
  }

  async function register({ username: input, password, agreed }, caller, identity) {
    const name = username(input);
    const usesPhone = phoneUsername.test(name);
    if (!usesPhone && !validUsername.test(name)) return fail('请输入微信授权的手机号，或 3–24 位字母、数字、下划线组成的账号');
    if (!validPassword(password)) return fail('密码需为 8–64 个字符');
    if (agreed !== true) return fail('请先同意使用条款和隐私保护指引');
    if (identity && identity.accountId !== caller) return fail('当前已登录其他账号，请退出后再注册');
    if ((await rowFor(caller))?.username) return fail('当前微信已注册，请直接登录或找回账号', 'ACCOUNT_ALREADY_REGISTERED');
    if (!await allow('account-register-rate', caller, 8)) return fail('尝试次数过多，请稍后重试');
    const id = credentialKey(caller);
    const aliasId = key('account-username', name.toLowerCase());
    const authorizationId = phoneAuthorizationKey(caller);
    if (usesPhone && !authorizesPhone(await one({ _id: authorizationId }), aliasId)) return phoneAuthorizationRequired();
    await Promise.all([
      ensure(id, { kind: 'account-credential', revision: 0 }),
      ensure(aliasId, { kind: 'account-username', owner: '' })
    ]);
    const recoveryCode = newRecoveryCode();
    const passwordHash = await createPassword(password);
    const recoveryHash = recoveryDigest(recoveryCode);
    const result = await db.runTransaction(async transaction => {
      const accountRef = ref(transaction, id);
      const aliasRef = ref(transaction, aliasId);
      const { data: account } = await accountRef.get();
      const { data: alias } = await aliasRef.get();
      if (account.username) return fail('当前微信已注册，请直接登录或找回账号', 'ACCOUNT_ALREADY_REGISTERED');
      if (alias.owner) return fail('该账号已被使用，请换一个账号', 'ACCOUNT_USERNAME_TAKEN');
      const authorizationRef = usesPhone ? ref(transaction, authorizationId) : null;
      if (authorizationRef) {
        const { data: authorization } = await authorizationRef.get();
        if (!authorizesPhone(authorization, aliasId)) return phoneAuthorizationRequired();
      }
      const revision = 1;
      await accountRef.set({ data: {
        kind: 'account-credential', owner: caller, username: name, password: passwordHash, recoveryHash,
        revision, termsAcceptedAt: clock()
      } });
      await aliasRef.update({ data: { owner: caller } });
      if (authorizationRef) await authorizationRef.remove();
      return { ok: true, revision };
    });
    if (!result.ok) return result;
    return { ok: true, username: name, session: await issue(caller, caller, result.revision, 'password'), recoveryCode };
  }

  async function login({ username: input, password }, caller) {
    const name = username(input);
    if ((!validUsername.test(name) && !phoneUsername.test(name)) || !validPassword(password)) return invalidLogin();
    if (!await allow('account-login-caller', caller, 16)) return fail('尝试次数过多，请稍后重试');
    const alias = await one({ _id: key('account-username', name.toLowerCase()) });
    const user = alias?.owner ? await rowFor(alias.owner) : null;
    if (user && !await allow('account-login-user', user.owner, 8)) return fail('尝试次数过多，请稍后重试或找回账号');
    if (!await verifyPassword(password, user?.password)) return invalidLogin();
    return { ok: true, username: user.username, session: await issue(user.owner, caller, user.revision, 'password') };
  }

  async function recoverable({ method, recoveryCode }, caller) {
    if (method === 'wechat') {
      const user = await rowFor(caller);
      return user?.username ? user : null;
    }
    const digest = method === 'code' && recoveryDigest(recoveryCode);
    return digest ? one({ kind: 'account-credential', recoveryHash: digest }) : null;
  }

  const missingRecovery = method => method === 'wechat'
    ? fail('当前微信还没有注册账号，可以用恢复码找回', 'ACCOUNT_WECHAT_UNKNOWN')
    : fail('恢复码无效，请核对后重试', 'ACCOUNT_RECOVERY_INVALID');

  async function recover(event, caller) {
    if (!await allow('account-recovery-lookup', caller, 16)) return fail('尝试次数过多，请稍后重试');
    const user = await recoverable(event, caller);
    return user ? { ok: true, username: user.username } : missingRecovery(event.method);
  }

  async function updateSecrets(event, caller, identity) {
    const reset = event.action === 'accountReset';
    const rotateOnly = event.action === 'accountRotateRecovery';
    if (!rotateOnly && !validPassword(event.password)) return fail('密码需为 8–64 个字符');
    if (!reset && !identity) return expired();
    if (!await allow('account-secret-rate', caller, 8)) return fail('尝试次数过多，请稍后重试');
    const user = reset ? await recoverable(event, caller) : await rowFor(identity.accountId);
    if (!user?.username) return reset ? missingRecovery(event.method) : fail('请先设置账号密码');
    if (reset && typeof event.username === 'string' && username(event.username).toLowerCase() !== user.username.toLowerCase()) {
      return missingRecovery(event.method);
    }
    if (!reset && !await verifyPassword(event.currentPassword, user.password)) return fail('当前密码不正确');

    const recoveryCode = reset || rotateOnly ? newRecoveryCode() : '';
    const password = rotateOnly ? null : await createPassword(event.password);
    const revision = user.revision + (rotateOnly ? 0 : 1);
    const updated = await db.runTransaction(async transaction => {
      const entry = ref(transaction, credentialKey(user.owner));
      const { data } = await entry.get();
      if (data.revision !== user.revision || data.recoveryHash !== user.recoveryHash) return false;
      const fields = { revision };
      if (password) fields.password = password;
      if (recoveryCode) fields.recoveryHash = recoveryDigest(recoveryCode);
      await entry.update({ data: fields });
      return true;
    });
    if (!updated) return fail('账号凭据已更新，请重新验证后重试');
    const result = { ok: true, username: user.username };
    if (!rotateOnly) result.session = await issue(user.owner, caller, revision, 'password');
    if (recoveryCode) result.recoveryCode = recoveryCode;
    return result;
  }

  async function handle(event, caller, identity, openid) {
    switch (event.action) {
      case 'accountCreate': return register(event, caller, identity);
      case 'accountLogin': return login(event, caller);
      case 'accountWechatPhone': return fillWechatPhone(event, caller, openid);
      case 'accountWechat': {
        const user = await rowFor(caller);
        return { ok: true, session: await issue(caller, caller, user?.revision || 0, 'wechat') };
      }
      case 'accountRecover': return recover(event, caller);
      case 'accountSignOut': {
        if (identity) await rows.doc(sessionKey(event.session)).update({ data: { revoked: true } });
        return { ok: true };
      }
      default: return updateSecrets(event, caller, identity);
    }
  }

  async function security(owner, caller) {
    const user = await rowFor(owner);
    return {
      ok: true, username: user?.username || '', hasPassword: !!user?.password,
      canRecoverWithCurrentWechat: owner === caller, hasRecoveryCode: !!user?.recoveryHash
    };
  }

  return { authorize, handle, security, findAccount, accepts: action => actions.has(action) };
}

module.exports = { createCredentials, expired };
