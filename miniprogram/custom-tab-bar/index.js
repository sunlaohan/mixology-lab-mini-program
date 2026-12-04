Component({
  options: { styleIsolation: 'apply-shared' },
  data: {
    selected: 'home', unread: 0, hidden: false, themeStyle: '',
    items: [
      { page: 'home', label: '调酒', icon: 'launch-tab-home', active: 'home-tab-selected' },
      { page: 'community', label: '品鉴室', icon: 'home-tab-community', active: 'tab-community-selected' },
      { page: 'messages', label: '消息', icon: 'home-tab-messages', active: 'launch-tab-messages-selected' },
      { page: 'profile', label: '我的', icon: 'home-tab-profile', active: 'tab-profile-selected' }
    ]
  },
  methods: {
    select(event) {
      const { page } = event.currentTarget.dataset;
      if (page !== this.data.selected) wx.switchTab({ url: `/pages/${page}/index` });
    }
  }
});
