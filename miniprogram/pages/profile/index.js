const nav = require('../../utils/nav');
const store = require('../../utils/store');

Page({
  data: { allowed: false, loggedIn: false, profile: {}, counts: '' },
  onShow() {
    if (!nav.showTab(this, 'profile')) return;
    const state = store.read();
    this.setData({
      allowed: true, loggedIn: state.loggedIn, moderator: store.isModerator(), profile: { ...state.profile, initial: state.profile.name[0] },
      counts: `${state.published.filter(item => item.visibility !== 'hidden').length} 份配方 · ${state.follows.length} 位关注`
    });
  },
  login() { nav.requireLogin(() => {}); },
  author() { nav.requireLogin(() => nav.go('social', { mode: 'author', id: 'me' })); },
  open(event) {
    const { path, mode } = event.currentTarget.dataset;
    const open = () => nav.go(path, { mode });
    if (path === 'library') nav.requireLogin(open);
    else open();
  }
});
