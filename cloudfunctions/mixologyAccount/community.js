const { createHash } = require('node:crypto');
const { createAdministration, SYSTEM_NAME, BROADCAST } = require('./administration');
const builtInRecipes = require('./built-in-recipes.json');

const official = new Set(builtInRecipes.map(recipe => recipe.id));
const sha = (...values) => createHash('sha256').update(values.join(':')).digest('hex');
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const validAccount = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const trimmed = value => typeof value === 'string' ? value.trim() : '';
const date = value => new Date(value).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
});

class RequestError extends Error {}

function requireValue(valid, message) {
  if (!valid) throw new RequestError(message);
}

function quantity(value, limit, whole = false) {
  const source = String(value);
  const pattern = whole ? /^\d+$/ : /^\d+(?:\.\d)?$/;
  if (!pattern.test(source)) return 0;
  const [integer, decimal = '0'] = source.split('.');
  const result = Number(integer) * 10 + Number(decimal);
  return result > 0 && result <= limit * 10 ? result : 0;
}

function validatedRecipe(input, owner, validFile) {
  const name = trimmed(input?.name);
  const intro = trimmed(input?.intro);
  requireValue(name.length >= 2 && name.length <= 30 && intro.length <= 200, '请检查配方名称和介绍');
  requireValue(input.authorized === true && input.cover && validFile(input.cover, owner), '请上传封面并确认素材授权');
  const time = Number(input.time);
  const active = Number(input.active);
  requireValue(Number.isInteger(time) && Number.isInteger(active) && time >= 1 && time <= 240 && active >= 1 && active <= time, '请检查制作时长');
  const base = trimmed(input.base);
  const level = trimmed(input.level);
  const tastes = Array.isArray(input.tastes) ? [...new Set(input.tastes)] : [];
  requireValue(['金酒','朗姆','伏特加','龙舌兰','威士忌','白兰地','利口酒','其他','无基酒'].includes(base) &&
    ['新手','进阶','熟练'].includes(level) && tastes.length >= 1 && tastes.length <= 3 &&
    tastes.every(taste => ['清爽','酸','甜','苦','果香','草本','气泡'].includes(taste)), '请选择配方属性');
  requireValue(Array.isArray(input.ingredients) && input.ingredients.length >= 1 && input.ingredients.length <= 30, '请填写 1–30 种材料');
  const amounts = new Map();
  const ingredients = input.ingredients.map(item => {
    const label = trimmed(item.name);
    const unit = item.unit;
    const whole = ['块','片','颗','滴'].includes(unit);
    const appropriate = unit === '适量';
    const amount = appropriate ? 1 : quantity(item.quantity, 5000, whole);
    requireValue(validId(item.id) && !amounts.has(item.id) && label.length && label.length <= 30 &&
      (appropriate || whole || ['mL','g'].includes(unit)) && amount > 0, '请检查材料名称、数量和单位');
    amounts.set(item.id, { amount, allocated: 0, whole, appropriate });
    return { id: item.id, name: label, quantity: appropriate ? null : amount / 10, unit, aliases: [] };
  });
  requireValue(Array.isArray(input.tools) && input.tools.length >= 1 && input.tools.length <= 10, '请填写所需工具');
  const tools = input.tools.map(trimmed);
  requireValue(tools.every(tool => tool.length > 0 && tool.length <= 30), '请检查工具名称');
  requireValue(Array.isArray(input.steps) && input.steps.length >= 1 && input.steps.length <= 20, '请填写 1–20 个步骤');
  const stepIds = new Set();
  let totalSeconds = 0;
  const steps = input.steps.map(item => {
    const title = trimmed(item.title);
    const description = trimmed(item.description);
    const seconds = Number(item.seconds || 0);
    requireValue(validId(item.id) && !stepIds.has(item.id) && title.length && title.length <= 50 &&
      description.length >= 5 && description.length <= 500 && Number.isInteger(seconds) && seconds >= 0 &&
      seconds <= 3600 && Array.isArray(item.uses) && item.uses.length <= 30 &&
      validFile(item.image, owner), '请检查步骤说明、图片和定时');
    stepIds.add(item.id);
    totalSeconds += seconds;
    const used = new Set();
    const uses = item.uses.map(use => {
      const itemAmount = amounts.get(use.id);
      requireValue(itemAmount && !used.has(use.id), '步骤中的材料引用无效');
      const amount = itemAmount.appropriate ? 1 : quantity(use.quantity, 5000, itemAmount.whole);
      requireValue(amount > 0, '请检查步骤中的材料用量');
      used.add(use.id);
      itemAmount.allocated = itemAmount.appropriate ? 1 : itemAmount.allocated + amount;
      return { id: use.id, quantity: itemAmount.appropriate ? null : amount / 10 };
    });
    return { id: item.id, title, description, seconds, uses, image: item.image || '' };
  });
  requireValue(totalSeconds <= time * 60 && [...amounts.values()].every(item => item.allocated === item.amount), '请核对步骤计时和各材料用量');
  return { name, intro, cover: input.cover, base, level, tastes, time, active, ingredients, tools, steps, art: 'citrus', english: '' };
}

function createCommunity({ db, cloud, accountData, validFile, systemAccount, administration }) {
  const content = db.collection('mixology_content');
  const accounts = db.collection('mixology_accounts');
  const notices = db.collection('mixology_notifications');

  async function one(collection, id) {
    const { data } = await collection.where({ _id: id }).limit(1).get();
    return data[0] || null;
  }
  async function rows(where, limit = 60) {
    const { data } = await content.where(where).orderBy('updated', 'desc').limit(limit).get();
    return data;
  }
  async function fields(id) { return accountData(await one(accounts, id)).state; }
  async function member(id) { return validAccount(id) ? one(content, sha('member', id)) : null; }
  async function recipe(id) { return validId(id) ? one(content, sha('recipe', id)) : null; }

  const { moderator, system } = administration || createAdministration({ db, systemAccount });
  const canManage = async (item, account) => item && (!item.official ? item.owner === account :
    !item.builtIn && (system(account) || (item.publisher === account && await moderator(account))));

  async function ensureMember(account) {
    const id = sha('member', account);
    if (!(await one(content, id))) await content.doc(id).set({ data: { kind: 'member', owner: account, updated: Date.now() } });
  }
  async function mediaLinks(ids) {
    const files = [...new Set(ids.filter(Boolean))];
    const links = {};
    while (files.length) {
      const { fileList } = await cloud.getTempFileURL({ fileList: files.splice(0, 40).map(fileID => ({ fileID, maxAge: 300 })) });
      fileList.forEach(file => { if (file.status === 0) links[file.fileID] = file.tempFileURL; });
    }
    return links;
  }
  async function author(id) {
    if (system(id)) return { id, name: SYSTEM_NAME, avatar: '调', bio: '', avatarImage: '' };
    requireValue(await member(id), '该用户不存在');
    const profile = (await fields(id)).profile;
    const name = profile?.name || ('调酒师 ' + id.slice(0, 5));
    const avatar = profile?.avatar ? (await mediaLinks([profile.avatar]))[profile.avatar] : '';
    return { id, name, avatar: name[0], bio: profile?.bio || '', avatarImage: avatar || '' };
  }
  async function notify(recipient, source, key, values) {
    if (!validAccount(recipient) || source === recipient) return;
    const noticeId = sha('notice', recipient, source, key);
    const time = Date.now();
    const avatar = values.authorId ? (await fields(values.authorId)).profile?.avatar : '';
    const authorAvatar = avatar && validFile(avatar, values.authorId) ? avatar : '';
    await notices.doc(noticeId).set({ data: { recipient, ...values, authorAvatar, createdAt: time, time: date(time) } });
  }
  async function blocked(a, b) {
    const [left, right] = await Promise.all([fields(a), fields(b)]);
    return left.blocks?.includes(b) || right.blocks?.includes(a);
  }
  async function counts(id) {
    const [likes, comments] = await Promise.all([
      content.where({ kind: 'like', target: id, enabled: true }).count(),
      content.where({ kind: 'comment', target: id, status: 'approved' }).count()
    ]);
    return { likeCount: likes.total, commentCount: comments.total };
  }
  async function published(records, requester) {
    const selected = records.filter(item => item?.publicRecipe);
    const people = [...new Set(selected.map(item => item.owner))];
    const creatorList = await Promise.all(people.map(async id => [id, await author(id)]));
    const creators = Object.fromEntries(creatorList);
    const links = await mediaLinks(selected.flatMap(item => [item.publicRecipe.cover, ...item.publicRecipe.steps.map(step => step.image)]));
    return Promise.all(selected.map(async item => {
      const { cover, steps, ...fields } = item.publicRecipe;
      return {
        ...fields, id: item.id, author: requester === item.owner ? 'me' : item.owner, ownerId: item.owner,
        creator: creators[item.owner], visibility: item.visibility === 'published' ? 'published' : 'hidden',
        official: !!item.official, builtIn: !!item.builtIn,
        featured: !!item.builtIn && fields.featured, newest: item.builtIn ? fields.newest : item.publishedAt,
        displayCover: links[cover] || (item.builtIn ? fields.displayCover : ''),
        steps: steps.map(({ image, ...step }) => ({ ...step, displayImage: links[image] || (item.builtIn ? step.displayImage || '' : '') })),
        ...(item.builtIn ? {} : await counts(item.id))
      };
    }));
  }

  const routes = {
    async register(_, account, authenticated) {
      await ensureMember(account);
      return { moderator: authenticated && !!await moderator(account), systemAdmin: authenticated && system(account) };
    },
    async seedBuiltInRecipes(_, account) {
      requireValue(system(account), '仅初始化系统管理员可以导入内置配方');
      await ensureMember(account);
      const inserted = await Promise.all(builtInRecipes.map(async item => {
        const _id = sha('recipe', item.id);
        const existing = await one(content, _id);
        if (existing) {
          requireValue(existing.builtIn && existing.owner === account, '内置配方编号已被占用，请核对后重试');
          return 0;
        }
        try {
          await content.add({ data: {
            _id, kind: 'recipe', id: item.id, owner: account, publisher: account, builtIn: true, official: true,
            publicRecipe: item, version: 1, visibility: 'published', status: 'approved', publishedAt: 0, updated: 0
          } });
          return 1;
        } catch (error) {
          const concurrent = await one(content, _id);
          if (!concurrent) throw error;
          requireValue(concurrent.builtIn && concurrent.owner === account, '内置配方编号已被占用，请核对后重试');
          return 0;
        }
      }));
      return { inserted: inserted.reduce((sum, count) => sum + count, 0), total: builtInRecipes.length };
    },
    async listPublished(_, account) {
      const hidden = (await fields(account)).blocks || [];
      const [latest, builtIns] = await Promise.all([
        rows({ kind: 'recipe', visibility: 'published' }, 40),
        systemAccount ? rows({ kind: 'recipe', builtIn: true, visibility: 'published' }, 50) : []
      ]);
      const records = [...new Map([...latest, ...builtIns].map(item => [item.id, item])).values()];
      const owners = [...new Set(records.filter(item => !item.official).map(item => item.owner))].filter(id => !hidden.includes(id));
      const visibility = await Promise.all(owners.map(async id => !(await fields(id)).blocks?.includes(account)));
      const visible = new Set(owners.filter((id, index) => visibility[index]));
      return { recipes: await published(records.filter(item => item.official || visible.has(item.owner)), account) };
    },
    async listBlocks(_, account) {
      const ids = (await fields(account)).blocks || [];
      return { profiles: await Promise.all(ids.map(async id => {
        if (await member(id)) return author(id);
        return { id, name: '用户 ' + id.slice(0, 5), avatar: '用' };
      })) };
    },
    async getRecipe({ id }, account) {
      const item = await recipe(id);
      const available = item?.visibility === 'published' && (item.official || !await blocked(account, item.owner));
      return { recipe: available ? (await published([item], account))[0] : null };
    },
    async author({ id }, account) {
      requireValue(validAccount(id) && (system(id) || id === account || !await blocked(account, id)), '该创作者暂不可查看');
      const [creator, following, followers, recipes] = await Promise.all([
        author(id),
        content.where({ kind: 'follow', owner: id, enabled: true }).count(),
        content.where({ kind: 'follow', target: id, enabled: true }).count(),
        rows({ kind: 'recipe', owner: id, visibility: 'published' }, 40)
      ]);
      return { creator: { ...creator, following: following.total, followers: followers.total }, recipes: await published(recipes, account) };
    },
    async recipeStatus({ id }, account) {
      const item = await recipe(id);
      return { status: item?.owner === account ? item.status : '', reason: item?.owner === account ? item.reason || '' : '' };
    },
    async submitRecipe({ draft }, account) {
      requireValue(await member(account), '请先登录');
      requireValue(validId(draft?.id) && (!draft.recipeId || validId(draft.recipeId)), '配方编号无效');
      const id = draft.recipeId || sha('user-recipe', account, draft.id).slice(0, 32);
      const previous = await recipe(id);
      requireValue(!official.has(id) && (!previous || (!previous.official && previous.owner === account)), '这不是你的配方');
      if (previous?.status === 'pending') return { id, status: 'pending' };
      const candidate = validatedRecipe(draft, account, validFile);
      const docId = sha('recipe', id);
      if (!previous) {
        try {
          await content.add({ data: {
            _id: docId, kind: 'recipe', id, owner: account, status: 'pending', visibility: 'private',
            pendingRecipe: { ...candidate, version: 'V1' }, version: 1, updated: Date.now()
          } });
          return { id, status: 'pending' };
        } catch (error) {
          if (!(await recipe(id))) throw error;
        }
      }
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(docId);
        const { data } = await ref.get();
        requireValue(data.owner === account && data.visibility !== 'removed', '配方已不可编辑');
        if (data.status === 'pending') return;
        const version = data.version + 1;
        await ref.update({ data: { status: 'pending', pendingRecipe: { ...candidate, version: 'V' + version }, version, updated: Date.now() } });
      });
      return { id, status: 'pending' };
    },
    async publishOfficialRecipe({ draft, announce }, account) {
      requireValue(systemAccount && await moderator(account), '当前账号没有直接发布权限');
      requireValue(validId(draft?.id) && (!draft.recipeId || validId(draft.recipeId)) && typeof announce === 'boolean', '配方编号无效');
      const id = draft.recipeId || sha('official-recipe', account, draft.id).slice(0, 32);
      requireValue(!official.has(id), '内置配方暂不能修改，请创建新配方');
      const request = sha('official-release', account, draft.id);
      const current = await recipe(id);
      requireValue(current ? current.official && await canManage(current, account) : !draft.recipeId, '这份配方不可直接发布');
      if (current?.release === request) return { id, status: 'approved' };
      const candidate = validatedRecipe(draft, account, validFile);
      const docId = sha('recipe', id);
      if (!current) {
        try {
          await content.add({ data: {
            _id: docId, kind: 'recipe', id, owner: systemAccount, publisher: account, official: true,
            status: 'draft', visibility: 'private', version: 0, updated: Date.now()
          } });
        } catch (error) {
          if (!await recipe(id)) throw error;
        }
      }
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(docId);
        const { data } = await ref.get();
        requireValue(data.official && data.owner === systemAccount && (data.publisher === account || system(account)) && data.visibility !== 'removed', '这份配方不可直接发布');
        if (data.release === request) return;
        const version = data.version + 1;
        requireValue(draft.version === 'V' + version, '配方已有更新，请打开最新版本重试');
        const now = Date.now();
        await ref.update({ data: {
          publicRecipe: { ...candidate, version: 'V' + version }, pendingRecipe: null, version,
          release: request, status: 'approved', visibility: 'published', publishedAt: now, updated: now
        } });
        if (announce) await transaction.collection('mixology_notifications').doc(sha('official-release', id, version)).set({ data: {
          recipient: BROADCAST, category: '系统', messageType: 'recipe-release', authorName: SYSTEM_NAME, icon: 'check',
          title: '调酒实验室发布了新配方', summary: candidate.name, body: candidate.intro,
          recipeId: id, createdAt: now, time: date(now)
        } });
      });
      return { id, status: 'approved' };
    },
    async withdrawRecipe({ id }, account) {
      const item = await recipe(id);
      requireValue(item?.owner === account, '这不是你的配方');
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(item._id);
        const { data } = await ref.get();
        requireValue(data.status === 'pending', '当前配方已处理，请刷新');
        await ref.update({ data: { status: 'withdrawn', pendingRecipe: null, updated: Date.now() } });
      });
      return {};
    },
    async myRecipes(_, account) {
      const [owned, officialByPublisher] = await Promise.all([
        rows({ kind: 'recipe', owner: account }, 80),
        system(account) ? [] : moderator(account).then(allowed => allowed ? rows({ kind: 'recipe', official: true, publisher: account }, 80) : [])
      ]);
      const records = [...owned, ...officialByPublisher];
      return {
        published: await published(records.filter(item => item.visibility !== 'removed'), account),
        status: records.map(item => ({ id: item.id, status: item.status, reason: item.reason || '' }))
      };
    },
    async ownerRecipe({ id }, account, authenticated) {
      const item = await recipe(id);
      requireValue(await canManage(item, account) && (!item.official || authenticated) && item.visibility !== 'removed' && item.publicRecipe, '配方已不可编辑');
      const model = { ...item.publicRecipe, id, author: 'me', version: 'V' + item.version, official: !!item.official };
      if (item.official) {
        if (!validFile(model.cover, account)) model.cover = '';
        model.steps = model.steps.map(step => validFile(step.image, account) ? step : { ...step, image: '' });
      }
      return { recipe: model };
    },
    async hideRecipe({ id, remove }, account, authenticated) {
      const item = await recipe(id);
      requireValue(await canManage(item, account) && (!item.official || authenticated) && item.visibility !== 'removed', '配方已不可操作');
      const data = { visibility: remove ? 'removed' : 'private', updated: Date.now() };
      if (remove) Object.assign(data, { status: 'removed', pendingRecipe: null });
      await content.doc(item._id).update({ data });
      return {};
    },
    async relation({ kind, id, enabled }, account) {
      requireValue(await member(account), '请先登录');
      requireValue(['follow', 'like'].includes(kind) && typeof enabled === 'boolean', '当前操作无效');
      const target = kind === 'follow' ? await member(id) : await recipe(id);
      const owner = kind === 'follow' ? id : target?.owner;
      requireValue(target || (kind === 'like' && official.has(id)), '内容暂不可访问');
      requireValue(kind !== 'like' || !target || target.visibility === 'published', '配方暂不可查看');
      requireValue(owner !== account && (!owner || !await blocked(owner, account)), '当前无法进行此操作');
      const docId = sha(kind, account, id);
      await content.doc(docId).set({ data: { kind, owner: account, target: id, enabled, updated: Date.now() } });
      if (enabled && owner) {
        const actor = await author(account);
        const calendarDay = Math.floor((Date.now() + 28800000) / 86400000);
        await notify(owner, account, [kind, id, calendarDay].join(':'), {
          category: kind === 'follow' ? '用户关系' : '社区互动',
          title: kind === 'follow' ? '你收到一位新的关注者' : '有人喜欢了你的配方',
          summary: kind === 'follow' ? '关注了你' : '点赞了你的配方',
          body: kind === 'follow' ? actor.name + ' 关注了你。' : actor.name + ' 点赞了你的配方。',
          authorName: actor.name, authorId: account,
          ...(kind === 'follow' ? { icon: 'user' } : { recipeId: id, icon: 'like' })
        });
      }
      return { enabled, ...(kind === 'like' ? await counts(id) : {}) };
    },
    async comments({ id }, account) {
      const target = await recipe(id);
      requireValue(official.has(id) || (target?.visibility === 'published' && !await blocked(account, target.owner)), '配方暂不可查看');
      const hidden = (await fields(account)).blocks || [];
      const items = (await rows({ kind: 'comment', target: id }, 80))
        .filter(item => !hidden.includes(item.owner) && (item.status === 'approved' || item.owner === account));
      const authors = Object.fromEntries(await Promise.all([...new Set(items.map(item => item.owner))].map(async id => [id, await author(id)])));
      return { items: items.map(item => ({
        id: item.id, name: authors[item.owner].name, initial: authors[item.owner].avatar, text: item.text,
        own: item.owner === account, reply: item.reply, status: item.status,
        reason: item.owner === account ? item.reason || '' : '', version: item.version
      })) };
    },
    async submitComment({ id, text, replyId, requestId }, account) {
      requireValue(await member(account), '请先登录');
      const body = trimmed(text);
      const target = await recipe(id);
      requireValue(official.has(id) || (target?.visibility === 'published' && !await blocked(account, target.owner)), '配方暂不可查看');
      requireValue(body.length && body.length <= 500 && validId(requestId), '请填写 1–500 字评论');
      let reply = null;
      if (replyId) {
        const parent = await one(content, sha('comment', replyId));
        requireValue(parent?.target === id && parent.status === 'approved' && !parent.reply && !await blocked(account, parent.owner), '这条评论暂不可回复');
        const creator = await author(parent.owner);
        reply = { id: replyId, name: creator.name, owner: parent.owner };
      }
      const commentId = sha('comment-user', account, requestId).slice(0, 32);
      const docId = sha('comment', commentId);
      if (!(await one(content, docId))) await content.doc(docId).set({ data: {
        kind: 'comment', id: commentId, owner: account, target: id, text: body, reply,
        version: target?.publicRecipe.version || 'V1', status: 'pending', updated: Date.now()
      } });
      return { id: commentId };
    },
    async removeComment({ id }, account) {
      const item = await one(content, sha('comment', id));
      requireValue(item?.owner === account, '只能移除自己的评论');
      await content.doc(item._id).update({ data: { status: 'removed', text: '', updated: Date.now() } });
      return {};
    },
    async commentReaction({ id, enabled }, account) {
      requireValue(await member(account) && validId(id) && typeof enabled === 'boolean', '当前无法点赞');
      const comment = await one(content, sha('comment', id));
      requireValue(comment?.status === 'approved' && !await blocked(account, comment.owner), '这条评论暂不可查看');
      const target = await recipe(comment.target);
      requireValue(official.has(comment.target) || (target?.visibility === 'published' && !await blocked(account, target.owner)), '配方暂不可查看');
      await content.doc(sha('comment-like', account, id)).set({ data: {
        kind: 'comment-like', owner: account, target: id, enabled, updated: Date.now()
      } });
      return { enabled };
    },
    async reviewQueue(_, account) {
      requireValue(await moderator(account), '当前账号无法审核');
      const [recipes, comments] = await Promise.all([
        rows({ kind: 'recipe', status: 'pending' }, 40),
        rows({ kind: 'comment', status: 'pending' }, 40)
      ]);
      const links = await mediaLinks(recipes.flatMap(item => [item.pendingRecipe.cover, ...item.pendingRecipe.steps.map(step => step.image)]));
      return { entries: [
        ...recipes.map(item => ({
          id: item.id, kind: 'recipe', title: item.pendingRecipe.name, detail: item.pendingRecipe.intro,
          own: item.owner === account,
          image: links[item.pendingRecipe.cover] || '',
          steps: item.pendingRecipe.steps.map(step => ({ title: step.title, description: step.description, image: links[step.image] || '' }))
        })),
        ...comments.map(item => ({ id: item.id, kind: 'comment', title: '配方评论', detail: item.text, own: item.owner === account }))
      ] };
    },
    async review({ id, kind, approve, reason }, account) {
      requireValue(await moderator(account) && validId(id) && ['recipe', 'comment'].includes(kind) && typeof approve === 'boolean', '当前账号无法审核');
      const explanation = trimmed(reason);
      requireValue(approve || (explanation.length >= 2 && explanation.length <= 200), '请填写驳回原因');
      const docId = sha(kind, id);
      const submitted = await one(content, docId);
      requireValue(submitted?.status === 'pending', '这项内容已处理');
      requireValue(submitted.owner !== account, '请由另一个审核账号处理自己的内容');
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(docId);
        const { data } = await ref.get();
        requireValue(data.status === 'pending' && data.updated === submitted.updated, '这项内容已更新，请刷新');
        const update = { status: approve ? 'approved' : 'rejected', reason: explanation, updated: Date.now() };
        if (kind === 'recipe' && approve) Object.assign(update, { publicRecipe: data.pendingRecipe, pendingRecipe: null, visibility: 'published', publishedAt: data.publishedAt || Date.now() });
        await ref.update({ data: update });
      });
      await notify(submitted.owner, account, [kind, id, submitted.updated].join(':'), {
        category: '系统', title: approve ? '内容审核已通过' : '内容审核未通过',
        summary: kind === 'recipe' ? submitted.pendingRecipe.name : submitted.text.slice(0, 45),
        body: approve ? '内容已公开。' : explanation, recipeId: kind === 'recipe' ? id : submitted.target, icon: 'check'
      });
      if (kind === 'comment' && approve) {
        const target = await recipe(submitted.target);
        const actor = await author(submitted.owner);
        await notify(submitted.reply?.owner || target?.owner, submitted.owner, 'comment:' + id, {
          category: '社区互动', title: submitted.reply ? '收到一条回复' : '收到一条配方评论',
          summary: submitted.text.slice(0, 45), body: submitted.text, recipeId: submitted.target,
          authorId: submitted.owner, authorName: actor.name, commentId: id, icon: 'chat'
        });
      }
      return {};
    },
    async threads(_, account) {
      const [sent, received, state] = await Promise.all([
        rows({ kind: 'message', owner: account }, 75), rows({ kind: 'message', target: account }, 75), fields(account)
      ]);
      const hidden = state.blocks || [];
      const unique = new Map();
      [...sent, ...received].sort((left, right) => right.updated - left.updated).forEach(item => {
        const peer = item.owner === account ? item.target : item.owner;
        if (!hidden.includes(peer) && !unique.has(peer)) unique.set(peer, item);
      });
      return { items: await Promise.all([...unique.entries()].map(async ([id, last]) => ({
        id, author: await author(id), summary: last.text, time: date(last.updated), updatedAt: last.updated,
        unread: received.filter(item => item.owner === id && item.updated > (state.chatReads?.[id] || 0)).length
      }))) };
    },
    async chat({ id }, account) {
      requireValue(id !== account && await member(id) && !await blocked(account, id), '当前对话不可查看');
      const [sent, received, creator] = await Promise.all([
        rows({ kind: 'message', owner: account, target: id }), rows({ kind: 'message', owner: id, target: account }), author(id)
      ]);
      const items = [...sent, ...received].sort((a, b) => a.updated - b.updated).map(item => ({
        id: item.id, own: item.owner === account, text: item.text, time: date(item.updated),
        ...(item.reply ? { reply: item.reply } : {})
      }));
      return { items, creator, seenThrough: received[0]?.updated || 0 };
    },
    async send({ id, text, requestId, replyId }, account) {
      const body = trimmed(text);
      requireValue(await member(account) && id !== account && await member(id) && !await blocked(account, id), '当前无法发送私信');
      const contact = await fields(id);
      requireValue(contact.privacy !== '关闭私信' && (contact.privacy !== '仅我关注的人' || contact.follows?.includes(account)), '对方的私信设置暂不接收此消息');
      requireValue(body.length && body.length <= 500 && validId(requestId), '请填写 1–500 字消息');
      const messageId = sha('message', account, requestId);
      if (!(await one(content, messageId))) {
        let reply;
        if (replyId) {
          const quoted = validId(replyId) && await one(content, replyId);
          requireValue(quoted?.kind === 'message' && ((quoted.owner === account && quoted.target === id) ||
            (quoted.owner === id && quoted.target === account)), '要回复的消息暂不可查看');
          reply = { id: quoted.id, text: quoted.text.slice(0, 110), name: (await author(quoted.owner)).name };
        }
        await content.doc(messageId).set({ data: {
          kind: 'message', id: messageId, owner: account, target: id, text: body, updated: Date.now(), ...(reply ? { reply } : {})
        } });
      }
      return { id: messageId };
    }
  };

  return async (event, account, authenticated = true) => {
    const route = Object.prototype.hasOwnProperty.call(routes, event.action) && routes[event.action];
    if (!route) return null;
    try { return { ok: true, ...await route(event, account, authenticated) }; }
    catch (error) {
      if (error instanceof RequestError) return { ok: false, message: error.message };
      throw error;
    }
  };
}

module.exports = { createCommunity, validatedRecipe };
