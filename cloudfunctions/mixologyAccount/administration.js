const { createHash } = require('node:crypto');

const SYSTEM_NAME = '调酒实验室';
const BROADCAST = 'all';
const validAccount = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const sha = (...parts) => createHash('sha256').update(parts.join(':')).digest('hex');
const clean = value => typeof value === 'string' ? value.trim() : '';
const date = value => new Date(value).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
});

class AdminError extends Error {}
function requireValue(value, message) {
  if (!value) throw new AdminError(message);
}

async function findOne(collection, filter) {
  const { data } = await collection.where(filter).limit(1).get();
  return data[0];
}

function createAdministration({ db, cloud, systemAccount, findAccount, accountData, validFile }) {
  const content = db.collection('mixology_content');
  const accounts = db.collection('mixology_accounts');
  const notices = db.collection('mixology_notifications');
  const system = account => Boolean(systemAccount) && account === systemAccount;
  const roleKey = id => sha('moderator', id);

  async function moderator(account) {
    if (system(account)) return true;
    const role = await findOne(content, { _id: roleKey(account), kind: 'moderator', owner: account });
    if (role) return role.enabled === true;
    return !!await findOne(content, { kind: 'moderator', owner: account, enabled: true });
  }

  async function person(id, isModerator) {
    const account = await findOne(accounts, { _id: id });
    const name = accountData(account).state.profile?.name || `调酒师 ${id.slice(0, 5)}`;
    return { id, name, moderator: isModerator, system: system(id) };
  }

  async function member(id) {
    return validAccount(id) && (system(id) || !!await findOne(content, { _id: sha('member', id), kind: 'member' }));
  }

  async function resolveUser(identifier) {
    const target = clean(identifier);
    if (!target || target.length > 64) return '';
    return validAccount(target) ? target : await findAccount?.(target);
  }

  async function listModerators() {
    const grants = new Map();
    for (let offset = 0; ; offset += 100) {
      const { data } = await content.where({ kind: 'moderator' }).orderBy('_id', 'asc').skip(offset).limit(100).get();
      for (const row of data) {
        if (!validAccount(row.owner) || system(row.owner)) continue;
        const current = grants.get(row.owner);
        if (row._id === roleKey(row.owner) || (!current) || (current._id !== roleKey(row.owner) && row.enabled)) {
          grants.set(row.owner, row);
        }
      }
      if (data.length < 100) break;
    }
    const ids = [...grants.values()].filter(role => role.enabled).map(role => role.owner);
    if (systemAccount) ids.unshift(systemAccount);
    return Promise.all(ids.map(id => person(id, true)));
  }

  async function getMessage(id) {
    requireValue(validAccount(id), '系统消息编号无效');
    const notice = await findOne(notices, { _id: id, recipient: BROADCAST, messageType: 'system-message' });
    requireValue(notice, '系统消息暂不可查看');
    return notice;
  }

  function messageImages({ cover, content }) {
    return new Set([cover, ...content.map(part => part.image)].filter(Boolean));
  }

  async function displayMessage(notice, edit) {
    const ids = [...messageImages(notice)];
    const { fileList } = await cloud.getTempFileURL({ fileList: ids.map(fileID => ({ fileID, maxAge: 1800 })) });
    const links = new Map(fileList.filter(file => file.status === 0).map(file => [file.fileID, file.tempFileURL]));
    const view = {
      id: notice._id, title: notice.title, authorName: SYSTEM_NAME, coverUrl: links.get(notice.cover) || '',
      content: notice.content.map((part, index) => ({ key: index, ...(part.image ? { image: links.get(part.image) || '' } : part) }))
    };
    if (edit) return {
      ...view, cover: notice.cover, content: notice.content,
      images: [...links].map(([file, url]) => ({ file, url })), version: notice.version
    };
    return view;
  }

  function validateMessage(event, account, existing) {
    const title = clean(event.title);
    requireValue(title.length >= 2 && title.length <= 60, '请输入 2–60 个字的标题');
    requireValue(Array.isArray(event.content) && event.content.length > 0 && event.content.length <= 400, '请填写消息正文');
    const previous = existing ? messageImages(existing) : new Set();
    const validImage = file => typeof file === 'string' && file && (previous.has(file) || validFile(file, account));
    requireValue(validImage(event.cover), '请上传封面图片');
    let characters = 0;
    let imageCount = 0;
    const content = event.content.map(part => {
      requireValue(part && typeof part === 'object', '消息正文格式有误');
      if (typeof part.text === 'string') {
        characters += part.text.length;
        const text = { text: part.text };
        for (const style of ['bold', 'italic', 'underline']) if (part[style] === true) text[style] = true;
        return text;
      }
      requireValue(validImage(part.image), '请使用编辑器上传正文图片');
      imageCount += 1;
      return { image: part.image };
    });
    const plain = content.map(part => part.text || '').join('').trim();
    requireValue((plain || imageCount) && characters <= 10000 && imageCount <= 12, '正文最多支持 10000 个字和 12 张图片');
    return { title, cover: event.cover, content, summary: plain.replace(/\s+/g, ' ').slice(0, 80) || '图片公告' };
  }

  const routes = {
    async listModerators() { return { admins: await listModerators() }; },
    async findModeratorCandidate(event) {
      const id = await resolveUser(event.identifier);
      requireValue(await member(id), '找不到该用户，请核对账号、手机号或用户 ID');
      return { user: await person(id, await moderator(id)) };
    },
    async setModerator({ id, enabled }, account) {
      requireValue(typeof enabled === 'boolean' && await member(id), '要设置的用户不存在');
      requireValue(!system(id) || enabled, '初始化系统管理员不能移除');
      if (!system(id)) await content.doc(roleKey(id)).set({ data: { kind: 'moderator', owner: id, enabled, updated: Date.now() } });
      return { selfRemoved: id === account && !enabled };
    },
    async listSystemMessages({ offset }) {
      const skip = Number.isInteger(offset) && offset >= 0 ? offset : 0;
      const { data } = await notices.where({ recipient: BROADCAST, messageType: 'system-message' })
        .orderBy('createdAt', 'desc').skip(skip).limit(20).get();
      return { items: data.map(item => ({ id: item._id, title: item.title, summary: item.summary, time: item.time })), more: data.length === 20 };
    },
    async editSystemMessage({ id }) { return { notice: await displayMessage(await getMessage(id), true) }; },
    async systemNoticeDetail({ id }) { return { notice: await displayMessage(await getMessage(id), false) }; },
    async saveSystemMessage(event, account) {
      const existing = event.id ? await getMessage(event.id) : null;
      requireValue(existing || (typeof event.requestId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(event.requestId)), '系统消息编号无效');
      const data = validateMessage(event, account, existing);
      if (existing) {
        await db.runTransaction(async transaction => {
          const ref = transaction.collection('mixology_notifications').doc(existing._id);
          const { data: current } = await ref.get();
          requireValue(current?.version === event.version, '这条消息已更新，请重新打开再编辑');
          await ref.update({ data: { ...data, version: current.version + 1, updatedBy: account, updatedAt: Date.now() } });
        });
        return { id: existing._id };
      }
      const id = sha('system-message', account, event.requestId);
      const now = Date.now();
      try {
        await notices.add({ data: {
          _id: id, ...data, recipient: BROADCAST, category: '系统', messageType: 'system-message',
          authorName: SYSTEM_NAME, icon: 'check', time: date(now), createdAt: now, updatedAt: now, updatedBy: account, version: 1
        } });
      } catch (error) {
        if (!await findOne(notices, { _id: id, messageType: 'system-message' })) throw error;
      }
      return { id };
    }
  };

  function accepts(action) { return Object.prototype.hasOwnProperty.call(routes, action); }
  async function handle(event, account) {
    try {
      requireValue(event.action === 'systemNoticeDetail' || await moderator(account), '当前账号没有管理员权限');
      return { ok: true, ...await routes[event.action](event, account) };
    } catch (error) {
      if (error instanceof AdminError) return { ok: false, message: error.message };
      throw error;
    }
  }
  return { accepts, handle, moderator, system };
}

module.exports = { createAdministration, SYSTEM_NAME, BROADCAST };
