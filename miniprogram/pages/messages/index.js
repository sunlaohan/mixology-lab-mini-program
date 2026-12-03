const { showError } = require('../../utils/feedback');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const cloud = require('../../utils/cloud');
const view = require('../../utils/message-view');
const { withLoading, clearLoading } = require('../../utils/loading');

Page({
  data: { allowed: false, loggedIn: false, announcements: [], threads: [], hasThreads: false, openedThread: '', loadError: false, loadingMessages: false },
  onShow() {
    if (nav.showTab(this, 'messages')) this.loadMessages();
  },
  onHide() { clearLoading(this); },
  onUnload() { clearLoading(this); },
  async onPullDownRefresh() {
    try { await this.reload(); }
    finally { wx.stopPullDownRefresh(); }
  },
  async loadMessages() {
    if (this.data.loadingMessages) return;
    this.setData({ loadingMessages: true });
    try { await withLoading('正在加载消息', () => this.reload(), { mask: false }); }
    finally { this.setData({ loadingMessages: false }); }
  },
  async reload() {
    const account = store.accountId();
    if (this.threadOwner !== account) {
      this.threadOwner = account;
      this.threads = [];
      this.setData({ openedThread: '', loadError: false });
    }
    this.refresh();
    if (!account) return;
    const results = await Promise.allSettled([store.refreshNotices(), cloud.call('threads')]);
    if (store.accountId() !== account) return;
    if (results[1].status === 'fulfilled') this.threads = results[1].value.items;
    const loadError = results.some(result => result.status === 'rejected');
    this.setData({ loadError });
    if (loadError) showError('暂时无法加载消息，请重试', this);
    this.refresh();
  },
  refresh() {
    const state = store.read();
    const groups = view.noticeGroups(state.loggedIn ? store.notices() : [], state.noticesRead);
    const row = (id, title, entries) => ({
      id, title, summary: entries[0]?.summary || '暂无消息', time: entries[0]?.time || '',
      unread: entries.filter(item => item.unread).length
    });
    const threads = state.loggedIn ? view.visibleThreads(this.threads || []).map(item => ({
      ...item, title: item.author.name, avatarImage: item.author.avatarImage,
      initial: item.author.avatar, muted: state.mutedThreads.includes(item.id)
    })) : [];
    this.setData({
      allowed: true, loggedIn: state.loggedIn, threads, hasThreads: threads.length > 0,
      announcements: [
        row('system', '系统公告', groups.system),
        row('activity', '社交互动', [...groups.activity, ...groups.follow].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)))
      ]
    });
    this.getTabBar()?.setData({ unread: store.unread() + threads.filter(item => !item.muted).reduce((total, item) => total + item.unread, 0) });
  },
  login() { nav.requireLogin(() => this.loadMessages()); },
  open(event) {
    const { id } = event.detail;
    const type = ['system', 'activity'].includes(id) ? { mode: 'notices', group: id } : { mode: 'chat', id };
    nav.requireLogin(() => nav.go('social', type));
  },
  reveal(event) { this.setData({ openedThread: event.detail.id }); },
  close() { this.setData({ openedThread: '' }); },
  async adjustThread(event) {
    const { id, action } = event.detail;
    const thread = this.threads?.find(item => item.id === id);
    if (!thread) return;
    this.close();
    if (action === 'mute') {
      store.toggle('mutedThreads', id);
    } else if (action === 'hide') {
      view.hideThread(thread);
    } else {
      const answer = await wx.showModal({ title: '删除这条对话？', content: '会从你在这台设备上的对话列表中移除。', confirmText: '删除', confirmColor: '#ff4c42' });
      if (!answer.confirm) return;
      try {
        const { items } = await withLoading('正在删除对话', () => cloud.call('chat', { id }));
        view.hideThread(thread, items);
      } catch (error) {
        showError('暂时无法删除对话', this);
      }
    }
    this.refresh();
  }
});
