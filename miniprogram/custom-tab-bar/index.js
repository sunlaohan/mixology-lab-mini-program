Component({
  options: { styleIsolation: 'apply-shared' },
  data: {
    selected: 'home', unread: 0,
    items: [
      { page: 'home', label: '调酒' },
      { page: 'community', label: '品鉴室' },
      { page: 'messages', label: '消息' },
      { page: 'profile', label: '我的' }
    ]
  },
  methods: {
    select(event) {
      const { page } = event.currentTarget.dataset;
      if (page !== this.data.selected) wx.switchTab({ url: `/pages/${page}/index` });
    }
  }
});
