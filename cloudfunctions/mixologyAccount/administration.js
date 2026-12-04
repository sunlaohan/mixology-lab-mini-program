const { createHash } = require('node:crypto');

const SYSTEM_NAME = '调酒实验室';
const BROADCAST = 'all';
const WELCOME_COVER = '/assets/cocktails/citrus-pour.jpg';
const validAccount = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const sha = (...parts) => createHash('sha256').update(parts.join(':')).digest('hex');
const clean = value => typeof value === 'string' ? value.trim() : '';
const date = value => new Date(value).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
});

function welcomeMessage(recipient, createdAt) {
  return {
    recipient, category: '系统', messageType: 'system-message', authorName: SYSTEM_NAME,
    title: '欢迎来到调酒实验室', summary: '从一杯喜欢的风味开始，发现配方、记录制作，和同好聊聊。',
    cover: WELCOME_COVER, icon: 'check', createdAt, time: date(createdAt),
    content: [
      { text: '你好，调酒师！\n\n', bold: true },
      { text: '第一杯可以很简单。在「调酒」里搜搜手边的材料，选一份配方，跟着步骤和计时慢慢做。想喝得清爽些，也可以从无酒精配方开始。\n\n' },
      { text: '碰到喜欢的配方，就收藏起来。做完这一杯，可以回看制作记录，也可以写下心得，记住这一杯的味道。\n\n' },
      { text: '也欢迎来「品鉴室」看看同好今天做了什么，聊聊你的第一杯。' }
    ]
  };
}

class AdminError extends Error {}
function requireValue(value, message) {
  if (!value) throw new AdminError(message);
}

async function findOne(collection, filter) {
  const { data } = await collection.where(filter).limit(1).get();
  return data[0];
}

function createAdministration({ db, cloud, systemAccount, validFile }) {
  const notices = db.collection('mixology_notifications');
  const system = account => Boolean(systemAccount) && account === systemAccount;

  async function getMessage(id, reader = BROADCAST) {
    requireValue(validAccount(id), '系统消息编号无效');
    const notice = await findOne(notices, { _id: id, messageType: 'system-message' });
    requireValue(notice && (notice.recipient === BROADCAST || notice.recipient === reader), '系统消息暂不可查看');
    return notice;
  }

  function messageImages({ cover, content }) {
    return new Set([cover, ...content.map(part => part.image)].filter(Boolean));
  }

  async function displayMessage(notice, edit) {
    const ids = [...messageImages(notice)].filter(file => file !== WELCOME_COVER);
    const { fileList } = ids.length
      ? await cloud.getTempFileURL({ fileList: ids.map(fileID => ({ fileID, maxAge: 1800 })) }) : { fileList: [] };
    const links = new Map(fileList.filter(file => file.status === 0).map(file => [file.fileID, file.tempFileURL]));
    const view = {
      id: notice._id, title: notice.title, authorName: SYSTEM_NAME,
      coverUrl: notice.cover === WELCOME_COVER ? WELCOME_COVER : links.get(notice.cover) || '',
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
    async listSystemMessages({ offset }) {
      const skip = Number.isInteger(offset) && offset >= 0 ? offset : 0;
      const { data } = await notices.where({ recipient: BROADCAST, messageType: 'system-message' })
        .orderBy('createdAt', 'desc').skip(skip).limit(20).get();
      return { items: data.map(item => ({ id: item._id, title: item.title, summary: item.summary, time: item.time })), more: data.length === 20 };
    },
    async editSystemMessage({ id }) { return { notice: await displayMessage(await getMessage(id), true) }; },
    async systemNoticeDetail({ id }, account) { return { notice: await displayMessage(await getMessage(id, account), false) }; },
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
      requireValue(event.action === 'systemNoticeDetail' || system(account), '当前账号没有管理员权限');
      return { ok: true, ...await routes[event.action](event, account) };
    } catch (error) {
      if (error instanceof AdminError) return { ok: false, message: error.message };
      throw error;
    }
  }
  return { accepts, handle, system };
}

module.exports = { createAdministration, welcomeMessage, WELCOME_COVER, SYSTEM_NAME, BROADCAST };
