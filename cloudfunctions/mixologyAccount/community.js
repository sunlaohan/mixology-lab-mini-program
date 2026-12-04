const { createHash } = require('node:crypto');
const { createAdministration, welcomeMessage, SYSTEM_NAME, BROADCAST } = require('./administration');
const builtInRecipes = require('./built-in-recipes.json');

const official = new Set(builtInRecipes.map(recipe => recipe.id));
const bundledImages = new Set(builtInRecipes.flatMap(recipe => [
  recipe.displayCover, ...recipe.steps.map(step => step.displayImage)
]).filter(Boolean));
const isBundledRecipeImage = value => bundledImages.has(value);
const publicCommentStatuses = ['approved', 'pending'];
const isPublicComment = item => publicCommentStatuses.includes(item?.status);
const deletedComment = { status: 'removed', text: '' };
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

async function publicComments(db, ids) {
  const documents = [...new Set(ids.map(id => sha('comment', id)))];
  if (!documents.length) return new Map();
  const { data } = await db.collection('mixology_content').where({
    kind: 'comment', _id: db.command.in(documents), status: db.command.in(publicCommentStatuses)
  }).limit(documents.length).get();
  return new Map(data.map(item => [item.id, item]));
}

async function filterCommentNotices(db, notices) {
  const comments = await publicComments(db, notices.filter(item => item.commentId).map(item => item.commentId));
  const parents = await publicComments(db, [...comments.values()].filter(item => item.reply).map(item => item.reply.id));
  return notices.filter(notice => {
    if (!notice.commentId) return true;
    const comment = comments.get(notice.commentId);
    return comment && (!comment.reply || parents.has(comment.reply.id));
  });
}

function quantity(value, limit, whole = false) {
  const source = String(value);
  const pattern = whole ? /^\d+$/ : /^\d+(?:\.\d)?$/;
  if (!pattern.test(source)) return 0;
  const [integer, decimal = '0'] = source.split('.');
  const result = Number(integer) * 10 + Number(decimal);
  return result > 0 && result <= limit * 10 ? result : 0;
}

function validatedRecipe(input, owner, validFile, builtInSource) {
  const name = trimmed(input?.name);
  const intro = trimmed(input?.intro);
  const validImage = file => validFile(file, owner) || (builtInSource && isBundledRecipeImage(file));
  requireValue(name.length >= 2 && name.length <= 30 && intro.length <= 200, '请检查配方名称和介绍');
  const coverRequired = !builtInSource || Boolean(builtInSource.cover || builtInSource.displayCover);
  requireValue(input.authorized === true && (!coverRequired || input.cover) && validImage(input.cover), '请上传封面并确认素材授权');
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
  const sourceMaterials = new Map((builtInSource?.ingredients || []).map(item => [item.id, item]));
  const ingredients = input.ingredients.map(item => {
    const label = trimmed(item.name);
    const unit = item.unit;
    const whole = ['块','片','颗','滴'].includes(unit);
    const appropriate = unit === '适量';
    const amount = appropriate ? 1 : quantity(item.quantity, 5000, whole);
    requireValue(validId(item.id) && !amounts.has(item.id) && label.length && label.length <= 30 &&
      (appropriate || whole || ['mL','g'].includes(unit)) && amount > 0, '请检查材料名称、数量和单位');
    amounts.set(item.id, { amount, allocated: 0, whole, appropriate });
    const original = sourceMaterials.get(item.id);
    return { id: item.id, name: label, quantity: appropriate ? null : amount / 10, unit,
      aliases: original?.name === label ? original.aliases || [] : [] };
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
      validImage(item.image), '请检查步骤说明、图片和定时');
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
  return {
    name, intro, cover: input.cover || '', base, level, tastes, time, active, ingredients, tools, steps,
    art: builtInSource?.art || 'citrus', english: builtInSource?.english || '',
    ...(builtInSource ? { featured: !!builtInSource.featured, popularity: builtInSource.popularity || 0 } : {})
  };
}

function createCommunity({ db, cloud, accountData, validFile, systemAccount, administration }) {
  const content = db.collection('mixology_content');
  const accounts = db.collection('mixology_accounts');
  const notices = db.collection('mixology_notifications');

  async function one(collection, id) {
    const { data } = await collection.where({ _id: id }).limit(1).get();
    return data[0] || null;
  }
  async function addOnce(collection, data) {
    try {
      await collection.add({ data });
      return data;
    } catch (error) {
      const existing = await one(collection, data._id);
      if (!existing) throw error;
      return existing;
    }
  }
  async function rows(where, limit = 60) {
    const { data } = await content.where(where).orderBy('updated', 'desc').limit(limit).get();
    return data;
  }
  async function fields(id) { return accountData(await one(accounts, id)).state; }
  async function member(id) { return validAccount(id) ? one(content, sha('member', id)) : null; }
  async function recipe(id) { return validId(id) ? one(content, sha('recipe', id)) : null; }

  const { system } = administration || createAdministration({ db, systemAccount });
  const canManage = (item, account, authenticated) => item?.owner === account && item.visibility !== 'removed' &&
    ((!item.official && !item.builtIn) || (authenticated && system(account)));
  const canReviewOwnRecipe = item => item.official || item.pendingOfficial;

  async function ensureMember(account, welcome = false) {
    const id = sha('member', account);
    let current = await one(content, id);
    if (!current) {
      const member = { _id: id, kind: 'member', owner: account, updated: Date.now(), welcomePending: welcome && !system(account) };
      try {
        await content.add({ data: member });
        current = member;
      } catch (error) {
        current = await one(content, id);
        if (!current) throw error;
      }
    }
    if (!welcome || !current.welcomePending) return;

    await db.runTransaction(async transaction => {
      const ref = transaction.collection('mixology_content').doc(id);
      const { data } = await ref.get();
      if (!data.welcomePending) return;
      await transaction.collection('mixology_notifications').doc(sha('welcome-message', account)).set({
        data: welcomeMessage(account, data.updated)
      });
      await ref.update({ data: { welcomePending: false } });
    });
  }
  async function mediaLinks(ids) {
    const links = {};
    const files = [];
    for (const id of new Set(ids.filter(Boolean))) {
      if (isBundledRecipeImage(id)) links[id] = id;
      else files.push(id);
    }
    while (files.length) {
      const { fileList } = await cloud.getTempFileURL({ fileList: files.splice(0, 40).map(fileID => ({ fileID, maxAge: 300 })) });
      fileList.forEach(file => { if (file.status === 0) links[file.fileID] = file.tempFileURL; });
    }
    return links;
  }
  async function author(id) {
    requireValue(system(id) || await member(id), '该用户不存在');
    const { state, versions = {} } = accountData(await one(accounts, id), id);
    const profile = state.profile;
    const name = system(id) ? SYSTEM_NAME : profile?.name || ('调酒师 ' + id.slice(0, 5));
    const avatars = profile?.avatar && validFile(profile.avatar, id) ? await mediaLinks([profile.avatar]).catch(() => ({})) : {};
    return { id, name, avatar: Array.from(name)[0], bio: profile?.bio || '', avatarImage: avatars[profile?.avatar] || '', profileVersion: versions.profile || 0 };
  }
  async function notify(recipient, source, key, values, { once = false, time = Date.now() } = {}) {
    if (!validAccount(recipient) || source === recipient) return;
    const noticeId = sha('notice', recipient, source, key);
    if (once && await one(notices, noticeId)) return;
    const avatar = values.authorId ? (await fields(values.authorId)).profile?.avatar : '';
    const authorAvatar = avatar && validFile(avatar, values.authorId) ? avatar : '';
    const data = { recipient, ...values, authorAvatar, createdAt: time, time: date(time) };
    if (once) await addOnce(notices, { ...data, _id: noticeId });
    else await notices.doc(noticeId).set({ data });
  }
  async function blocked(a, b) {
    const [left, right] = await Promise.all([fields(a), fields(b)]);
    return left.blocks?.includes(b) || right.blocks?.includes(a);
  }
  async function publiclyVisible(item, account) {
    return item?.visibility === 'published' && (item.official || !await blocked(account, item.owner));
  }
  async function commentsAvailable(id, target, account) {
    return target ? publiclyVisible(target, account) : official.has(id);
  }
  const commentCursor = item => ({ time: item.updated, id: item.id });
  async function visibleCommentRows(items, visible) {
    const candidates = items.filter(visible);
    const parents = await publicComments(db, candidates.filter(item => item.reply).map(item => item.reply.id));
    return candidates.filter(item => {
      if (!item.reply) return true;
      const parent = parents.get(item.reply.id);
      return parent?.target === item.target && visible(parent);
    });
  }
  async function commentPage(where, before, limit, visible) {
    const items = [];
    const batchSize = 30;
    let cursor = before;
    while (items.length <= limit) {
      const command = db.command;
      const filter = cursor ? command.or(
        { ...where, updated: command.lt(cursor.time) },
        { ...where, updated: cursor.time, _id: command.lt(sha('comment', cursor.id)) }
      ) : where;
      const { data } = await content.where(filter).orderBy('updated', 'desc').orderBy('_id', 'desc').limit(batchSize).get();
      items.push(...await visibleCommentRows(data, visible));
      if (data.length < batchSize) break;
      cursor = commentCursor(data[data.length - 1]);
    }
    return { items: items.slice(0, limit), nextCursor: items.length > limit ? commentCursor(items[limit - 1]) : null };
  }
  async function commentReplyTarget(id, recipeId, visible, account) {
    if (!validId(id)) return null;
    const item = await one(content, sha('comment', id));
    if (item?.target !== recipeId || !visible(item)) return null;
    const root = item.reply ? await one(content, sha('comment', item.reply.id)) : item;
    if (root?.target !== recipeId || !isPublicComment(root) || !visible(root) || await blocked(account, root.owner)) return null;
    return { id: root.id, name: (await author(root.owner)).name };
  }
  async function counts(id) {
    const [likes, comments] = await Promise.all([
      content.where({ kind: 'like', target: id, enabled: true }).count(),
      content.where({ kind: 'comment', target: id, status: db.command.in(publicCommentStatuses) }).count()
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
        featured: !!item.builtIn && fields.featured, newest: item.publishedAt || fields.newest || 0,
        displayCover: links[cover] || (item.builtIn && fields.displayCover) || '',
        steps: steps.map(({ image, ...step }) => ({ ...step, displayImage: links[image] || (item.builtIn && step.displayImage) || '' })),
        ...await counts(item.id)
      };
    }));
  }

  const routes = {
    async register(_, account, authenticated) {
      await ensureMember(account, authenticated);
      const systemAdmin = authenticated && system(account);
      return { moderator: systemAdmin, systemAdmin };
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
        systemAccount ? rows({ kind: 'recipe', builtIn: true }, 50) : []
      ]);
      const records = [...new Map([...latest, ...builtIns.filter(item => item.visibility === 'published')].map(item => [item.id, item])).values()];
      const owners = [...new Set(records.filter(item => !item.official).map(item => item.owner))].filter(id => !hidden.includes(id));
      const visibility = await Promise.all(owners.map(async id => !(await fields(id)).blocks?.includes(account)));
      const visible = new Set(owners.filter((id, index) => visibility[index]));
      return {
        recipes: await published(records.filter(item => item.official || visible.has(item.owner)), account),
        unavailableBuiltInIds: builtIns.filter(item => item.visibility !== 'published').map(item => item.id)
      };
    },
    async listBlocks(_, account) {
      const ids = (await fields(account)).blocks || [];
      return { profiles: await Promise.all(ids.map(async id => {
        if (await member(id)) return author(id);
        return { id, name: '用户 ' + id.slice(0, 5), avatar: '用' };
      })) };
    },
    async getRecipe({ id, manage }, account, authenticated) {
      const item = await recipe(id);
      if (manage === true) {
        requireValue(authenticated && canManage(item, account, authenticated) && item.publicRecipe, '配方已不可管理');
        const [model] = await published([item], account);
        return { recipe: { ...model, canManage: true } };
      }
      const available = await publiclyVisible(item, account);
      return {
        recipe: available ? (await published([item], account))[0] : null,
        ...(item?.builtIn && !available ? { unavailable: true } : {})
      };
    },
    async author({ id: requestedId }, account) {
      const id = requestedId === 'official' ? systemAccount : requestedId;
      requireValue(validAccount(id) && (system(id) || id === account || !await blocked(account, id)), '该创作者暂不可查看');
      const [creator, following, followers, recipes] = await Promise.all([
        author(id),
        content.where({ kind: 'follow', owner: id, enabled: true }).count(),
        content.where({ kind: 'follow', target: id, enabled: true }).count(),
        rows({ kind: 'recipe', owner: id, visibility: 'published' }, 40)
      ]);
      return { creator: { ...creator, following: following.total, followers: followers.total }, recipes: await published(recipes, account) };
    },
    async recipeStatus({ id }, account, authenticated) {
      const item = await recipe(id);
      if (item?.owner !== account || ((item.official || item.builtIn) && !authenticated)) return { status: '', reason: '' };
      return { status: item.status, reason: item.reason || '', version: 'V' + item.version };
    },
    async submitRecipe({ draft, announce }, account, authenticated) {
      requireValue(await member(account), '请先登录');
      const officialSubmission = system(account);
      requireValue(!officialSubmission || authenticated, '请先登录系统管理员账号');
      requireValue(validId(draft?.id) && (!draft.recipeId || validId(draft.recipeId)), '配方编号无效');
      const id = draft.recipeId || sha(officialSubmission ? 'official-recipe' : 'user-recipe', account, draft.id).slice(0, 32);
      const previous = await recipe(id);
      requireValue(previous ? canManage(previous, account, authenticated) : !draft.recipeId, '配方已不可编辑');
      const docId = sha('recipe', id);
      const candidate = validatedRecipe(draft, account, validFile, previous?.builtIn ? previous.publicRecipe : undefined);
      const submissionId = sha('recipe-submission', draft.id, JSON.stringify(candidate));
      const response = (status, version) => ({ id, status, version: 'V' + version });
      const pending = version => ({
        status: 'pending', pendingRecipe: { ...candidate, version: 'V' + version }, version,
        submissionId, pendingOfficial: officialSubmission, announceOnApproval: officialSubmission && announce === true,
        reason: '', updated: Date.now()
      });
      if (!previous) {
        requireValue(!draft.version || draft.version === 'V1', '配方已有更新，请打开最新版本重试');
        try {
          await content.add({ data: {
            _id: docId, kind: 'recipe', id, owner: account, official: officialSubmission,
            visibility: 'private', ...pending(1)
          } });
          return response('pending', 1);
        } catch (error) {
          if (!(await recipe(id))) throw error;
        }
      }
      return db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(docId);
        const { data } = await ref.get();
        requireValue(canManage(data, account, authenticated), '配方已不可编辑');
        const priorVersion = 'V' + data.version;
        const legacyRelease = officialSubmission && data.release === sha('official-release', account, draft.id);
        if ((data.submissionId === submissionId || legacyRelease) && draft.version === priorVersion) return response(data.status, data.version);
        if (data.status === 'pending') {
          requireValue(!data.submissionId || data.submissionId === submissionId, '已有修订版本正在审核');
          return response('pending', data.version);
        }
        const version = data.version + 1;
        const legacyRetry = !data.submissionId && ['rejected', 'withdrawn'].includes(data.status) && draft.version === priorVersion;
        requireValue(!draft.version || draft.version === 'V' + version || legacyRetry, '配方已有更新，请打开最新版本重试');
        await ref.update({ data: pending(version) });
        return response('pending', version);
      });
    },
    async publishOfficialRecipe() {
      throw new RequestError('请更新小程序后提交配方审核');
    },
    async withdrawRecipe({ id }, account, authenticated) {
      const item = await recipe(id);
      requireValue(canManage(item, account, authenticated), '配方已不可操作');
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(item._id);
        const { data } = await ref.get();
        requireValue(data.status === 'pending' && data.version === item.version, '当前配方已处理，请刷新');
        await ref.update({ data: { status: 'withdrawn', pendingRecipe: null, announceOnApproval: false, updated: Date.now() } });
      });
      return {};
    },
    async myRecipes(_, account) {
      const records = await rows({ kind: 'recipe', owner: account }, 80);
      return {
        published: await published(records.filter(item => item.visibility !== 'removed'), account),
        status: records.map(item => ({ id: item.id, status: item.status, reason: item.reason || '' }))
      };
    },
    async ownerRecipe({ id }, account, authenticated) {
      const item = await recipe(id);
      const pending = item?.status === 'pending';
      const source = pending ? item.pendingRecipe : item?.publicRecipe;
      requireValue(canManage(item, account, authenticated) && source, '配方已不可编辑');
      const image = file => validFile(file, account) || (item.builtIn && isBundledRecipeImage(file)) ? file || '' : '';
      const model = { ...source, id, author: 'me', version: 'V' + item.version, official: !!item.official, builtIn: !!item.builtIn,
        cover: image(source.cover || source.displayCover),
        steps: source.steps.map(step => ({ ...step, image: image(step.image || step.displayImage) }))
      };
      return { recipe: model, pending };
    },
    async hideRecipe({ id, remove }, account, authenticated) {
      const item = await recipe(id);
      requireValue(canManage(item, account, authenticated), '配方已不可操作');
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(item._id);
        const { data } = await ref.get();
        requireValue(canManage(data, account, authenticated), '配方已不可操作');
        const update = { visibility: remove ? 'removed' : 'private', updated: Date.now() };
        if (remove) Object.assign(update, { status: 'removed', pendingRecipe: null, announceOnApproval: false });
        await ref.update({ data: update });
      });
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
    async comments({ id, limit, before, reply }, account, authenticated) {
      requireValue(authenticated, '请先登录');
      const target = await recipe(id);
      requireValue(await commentsAvailable(id, target, account), '配方暂不可查看');
      const hidden = (await fields(account)).blocks || [];
      const visible = item => !hidden.includes(item.owner) && (isPublicComment(item) || (item.status === 'rejected' && item.owner === account));
      const where = { kind: 'comment', target: id };
      const paged = limit !== undefined;
      if (paged) requireValue(Number.isSafeInteger(limit) && limit >= 1 && limit <= 10 &&
        (!before || (Number.isSafeInteger(before.time) && validId(before.id))), '评论分页参数无效');
      const [{ items, nextCursor }, replyTarget] = await Promise.all([
        paged ? commentPage(where, before, limit, visible) : rows(where, 80).then(async items => ({ items: await visibleCommentRows(items, visible) })),
        paged ? commentReplyTarget(reply, id, visible, account) : null
      ]);
      const authors = Object.fromEntries(await Promise.all([...new Set(items.map(item => item.owner))].map(async id => [id, await author(id)])));
      return {
        items: items.map(item => ({
          id: item.id, name: authors[item.owner].name, initial: authors[item.owner].avatar, text: item.text,
          avatarImage: authors[item.owner].avatarImage, time: date(item.updated),
          own: item.owner === account, reply: item.reply, status: isPublicComment(item) ? 'approved' : item.status,
          reason: item.status === 'rejected' ? item.reason || '' : '', version: item.version
        })),
        ...(paged ? { nextCursor, replyTarget } : {})
      };
    },
    async submitComment({ id, text, replyId, requestId }, account, authenticated) {
      requireValue(authenticated && await member(account), '请先登录');
      const body = trimmed(text);
      const target = await recipe(id);
      requireValue(await commentsAvailable(id, target, account), '配方暂不可查看');
      requireValue(body.length && body.length <= 500 && validId(requestId), '请填写 1–500 字评论');
      const commentId = sha('comment-user', account, requestId).slice(0, 32);
      const docId = sha('comment', commentId);
      let item = await one(content, docId);
      if (!item) {
        let reply = null;
        if (replyId) {
          const parent = validId(replyId) && await one(content, sha('comment', replyId));
          requireValue(parent?.target === id && isPublicComment(parent) && !parent.reply && !await blocked(account, parent.owner), '这条评论暂不可回复');
          reply = { id: replyId, name: (await author(parent.owner)).name, owner: parent.owner };
        }
        item = await addOnce(content, {
          _id: docId, kind: 'comment', id: commentId, owner: account, target: id, text: body, reply,
          version: target?.publicRecipe.version || 'V1', status: 'approved', updated: Date.now()
        });
      }
      requireValue(item.target === id && isPublicComment(item), '这条评论暂不可发布');
      if (item.reply && !isPublicComment(await one(content, sha('comment', item.reply.id)))) {
        await content.doc(docId).update({ data: deletedComment });
        throw new RequestError('原评论已删除');
      }
      const recipient = item.reply?.owner || target?.owner;
      if (item.status === 'approved' && validAccount(recipient) && recipient !== account) {
        const actor = await author(account);
        await notify(recipient, account, 'comment:' + commentId, {
          category: '社区互动', title: item.reply ? '收到一条回复' : '收到一条配方评论',
          summary: item.text.slice(0, 45), body: item.text, recipeId: id,
          authorId: account, authorName: actor.name, commentId, icon: 'chat'
        }, { once: true, time: item.updated });
      }
      return { id: commentId, status: 'approved' };
    },
    async removeComment({ id }, account, authenticated) {
      requireValue(authenticated && validId(id), '当前无法删除评论');
      const item = await one(content, sha('comment', id));
      requireValue(item?.owner === account, '只能移除自己的评论');
      await content.doc(item._id).update({ data: deletedComment });
      if (!item.reply) {
        await content.where({ kind: 'comment', target: item.target, 'reply.id': id }).update({ data: deletedComment });
      }
      return {};
    },
    async commentReaction({ id, enabled }, account, authenticated) {
      requireValue(authenticated && await member(account) && validId(id) && typeof enabled === 'boolean', '当前无法点赞');
      const comment = await one(content, sha('comment', id));
      requireValue(isPublicComment(comment) && !await blocked(account, comment.owner), '这条评论暂不可查看');
      if (comment.reply) requireValue(isPublicComment(await one(content, sha('comment', comment.reply.id))), '这条评论暂不可查看');
      const target = await recipe(comment.target);
      requireValue(await commentsAvailable(comment.target, target, account), '配方暂不可查看');
      await content.doc(sha('comment-like', account, id)).set({ data: {
        kind: 'comment-like', owner: account, target: id, enabled, updated: Date.now()
      } });
      return { enabled };
    },
    async reviewQueue(_, account) {
      requireValue(system(account), '当前账号无法审核');
      const recipes = await rows({ kind: 'recipe', status: 'pending' }, 40);
      const links = await mediaLinks(recipes.flatMap(item => [item.pendingRecipe.cover, ...item.pendingRecipe.steps.map(step => step.image)]));
      return { entries: recipes.map(item => ({
        id: item.id, kind: 'recipe', title: item.pendingRecipe.name, detail: item.pendingRecipe.intro,
        own: item.owner === account, canReviewOwn: canReviewOwnRecipe(item), version: item.pendingRecipe.version,
        image: links[item.pendingRecipe.cover] || '',
        steps: item.pendingRecipe.steps.map(step => ({ title: step.title, description: step.description, image: links[step.image] || '' }))
      })) };
    },
    async review({ id, kind, approve, reason, version, confirmOwn }, account) {
      requireValue(system(account) && validId(id) && kind === 'recipe' && typeof approve === 'boolean', '当前账号无法审核');
      const explanation = trimmed(reason);
      requireValue(approve || (explanation.length >= 2 && explanation.length <= 200), '请填写驳回原因');
      const docId = sha(kind, id);
      const submitted = await one(content, docId);
      requireValue(submitted?.status === 'pending', '这项内容已处理');
      requireValue(submitted.owner !== account || (confirmOwn === true && canReviewOwnRecipe(submitted)), '请确认审核官方配方，其他自有内容需由另一账号审核');
      if (version) requireValue(submitted.pendingRecipe?.version === version, '这项内容已更新，请刷新');
      const resultNotice = {
        category: '系统', title: approve ? '内容审核已通过' : '内容审核未通过',
        summary: submitted.pendingRecipe.name,
        body: approve ? '内容已公开。' : explanation, recipeId: id, icon: 'check'
      };
      const reviewKey = [kind, id, submitted.updated].join(':');
      await db.runTransaction(async transaction => {
        const ref = transaction.collection('mixology_content').doc(docId);
        const { data } = await ref.get();
        requireValue(data.status === 'pending' && data.updated === submitted.updated && data.version === submitted.version, '这项内容已更新，请刷新');
        const now = Date.now();
        const update = { status: approve ? 'approved' : 'rejected', reason: explanation, updated: now };
        if (approve) {
          const isOfficial = !!(data.official || data.pendingOfficial);
          Object.assign(update, {
            publicRecipe: data.pendingRecipe, pendingRecipe: null, visibility: 'published',
            publishedAt: isOfficial ? now : data.publishedAt || now,
            official: isOfficial, announceOnApproval: false
          });
          if (data.announceOnApproval && update.official) await transaction.collection('mixology_notifications').doc(sha('official-release', id, data.version)).set({ data: {
            recipient: BROADCAST, category: '系统', messageType: 'recipe-release', authorName: SYSTEM_NAME, icon: 'check',
            title: data.publicRecipe ? '调酒实验室更新了配方' : '调酒实验室发布了新配方',
            summary: data.pendingRecipe.name, body: data.pendingRecipe.intro, recipeId: id, createdAt: now, time: date(now)
          } });
        }
        const source = submitted.owner === account ? 'system-review' : account;
        const noticeId = sha('notice', submitted.owner, source, reviewKey);
        await transaction.collection('mixology_notifications').doc(noticeId).set({
          data: { ...resultNotice, recipient: submitted.owner, createdAt: now, time: date(now) }
        });
        await ref.update({ data: update });
      });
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

module.exports = { createCommunity, validatedRecipe, isBundledRecipeImage, filterCommentNotices };
