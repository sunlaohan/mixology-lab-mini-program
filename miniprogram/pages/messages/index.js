const nav = require('../../utils/nav');
const store = require('../../utils/store');
const cloud = require('../../utils/cloud');

const names = ['全部', '系统', '社区互动', '用户关系'];

Page({
  data: { allowed: false, loggedIn: false, mode: '通知', category: '全部', categories: [], notices: [], threads: [], loadError: false },
  onShow() {
    if (nav.showTab(this, 'messages')) this.reload();
  },
  async reload() {
    this.refresh();
    if (!store.accountId()) {
      this.setData({ threads: [] });
      return;
    }
    try {
      const [, result] = await Promise.all([store.refreshNotices(), cloud.call('threads')]);
      this.setData({ threads: result.items, loadError: false });
      this.refresh();
    } catch (error) { this.setData({ loadError: true }); }
  },
  refresh() {
    const state = store.read();
    const notices = state.loggedIn ? store.notices().map(item => ({ ...item, unread: !state.noticesRead.includes(item.id) })) : [];
    const categories = names.map(name => ({ name, count: notices.filter(item => item.unread && (name === '全部' || item.category === name)).length }));
    this.setData({ allowed: true, loggedIn: state.loggedIn, notices: notices.filter(item => this.data.category === '全部' || item.category === this.data.category), categories, unread: store.unread() });
    const tab = this.getTabBar && this.getTabBar();
    if (tab) tab.setData({ unread: store.unread() });
  },
  login() { nav.requireLogin(() => this.reload()); },
  select(event) { this.setData({ mode: event.currentTarget.dataset.mode }); this.reload(); },
  filter(event) { this.setData({ category: event.currentTarget.dataset.category }); this.refresh(); },
  allRead() {
    store.write({ noticesRead: [...new Set([...store.read().noticesRead, ...store.notices().map(item => item.id)])] });
    this.refresh();
  },
  open(event) { nav.go('social', { id: event.currentTarget.dataset.id, mode: this.data.mode === '通知' ? 'notice' : 'chat' }); }
});
