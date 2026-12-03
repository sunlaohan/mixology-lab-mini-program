const { navigationFrame } = require('../../utils/layout');

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { title: String, back: Boolean, interceptBack: Boolean, appearance: String, blank: Boolean },
  data: { top: 0, height: 44, right: 100 },
  lifetimes: {
    attached() {
      const { top, height, right } = navigationFrame();
      this.setData({ top, height, right });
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
