const store = require('./store');

function preferenceKey() { return 'mixology:messages:' + store.accountId(); }

function preferences() {
  if (!store.accountId()) return { hidden: {}, removed: {}, likes: [], replies: {} };
  const saved = wx.getStorageSync(preferenceKey()) || {};
  return { hidden: saved.hidden || {}, removed: saved.removed || {}, likes: saved.likes || [], replies: saved.replies || {} };
}

function signature(thread) { return String(thread.updatedAt || [thread.time, thread.summary].join('|')); }

function hideThread(thread, messages = []) {
  const settings = preferences();
  settings.hidden[thread.id] = signature(thread);
  if (messages.length) settings.removed[thread.id] = [...new Set([...(settings.removed[thread.id] || []), ...messages.map(item => item.id)])].slice(-250);
  wx.setStorageSync(preferenceKey(), settings);
}

function removeMessage(id, messageId) {
  const settings = preferences();
  const list = new Set(settings.removed[id] || []);
  list.add(messageId);
  settings.removed[id] = Array.from(list).slice(-250);
  wx.setStorageSync(preferenceKey(), settings);
}

function visibleThreads(threads) {
  const { hidden } = preferences();
  return threads.filter(item => hidden[item.id] !== signature(item));
}

function visibleMessages(threadId, messages) {
  const { removed, replies } = preferences();
  const hidden = new Set(removed[threadId] || []);
  return messages.filter(item => !hidden.has(item.id)).map(item => ({ ...item, reply: item.reply || replies[item.id] }));
}

function rememberReply(messageId, reply) {
  if (!messageId || !reply) return;
  const settings = preferences();
  const entries = Object.entries({ ...settings.replies, [messageId]: reply }).slice(-250);
  settings.replies = Object.fromEntries(entries);
  wx.setStorageSync(preferenceKey(), settings);
}

function toggleReaction(id) {
  const settings = preferences();
  const likes = new Set(settings.likes);
  if (likes.has(id)) likes.delete(id);
  else likes.add(id);
  settings.likes = Array.from(likes).slice(-250);
  wx.setStorageSync(preferenceKey(), settings);
}

function noticeGroups(notices, read) {
  const system = [];
  const activity = [];
  const follow = [];
  for (const notice of notices) {
    const entries = notice.category === '系统' ? system : notice.category === '用户关系' ? follow : activity;
    entries.push({ ...notice, unread: !read.includes(notice.id) });
  }
  return { system, activity, follow };
}

module.exports = { preferences, hideThread, removeMessage, visibleThreads, visibleMessages, noticeGroups, rememberReply, toggleReaction };
