Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { title: String, back: Boolean, interceptBack: Boolean },
  data: { top: 0, height: 44, right: 100 },
  lifetimes: {
    attached() {
      const window = wx.getWindowInfo();
      const menu = wx.getMenuButtonBoundingClientRect();
      const top = window.statusBarHeight || 20;
      const hasMenu = menu.height > 0 && menu.top >= top;
      this.setData({
        top,
        height: hasMenu ? (menu.top - top) * 2 + menu.height : 44,
        right: hasMenu ? window.windowWidth - menu.left + 12 : 100
      });
    }
  },
  methods: {
    goBack() {
      if (this.data.interceptBack) this.triggerEvent('back');
      else if (getCurrentPages().length > 1) wx.navigateBack();
      else wx.switchTab({ url: '/pages/home/index' });
    }
  }
});
