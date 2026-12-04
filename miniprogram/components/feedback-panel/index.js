const nav = require('../../utils/nav');
const store = require('../../utils/store');
const { reasons, recordReport } = require('../../utils/reports');

Component({
  options: { styleIsolation: 'apply-shared' },
  data: { visible: false, reasons, reason: reasons[0], text: '', error: '', reports: [], keyboardHeight: 0, loggedIn: false },
  pageLifetimes: {
    show() { if (this.data.visible) this.refreshReports(); },
    hide() { if (this.data.keyboardHeight) this.setData({ keyboardHeight: 0 }); }
  },
  methods: {
    open() {
      if (this.data.visible) return;
      this.refreshReports();
      this.setData({ visible: true, error: '' });
      this.triggerEvent('opened');
    },
    close() {
      if (this.data.keyboardHeight) wx.hideKeyboard();
      this.setData({ visible: false, keyboardHeight: 0 });
    },
    dismissed() { this.triggerEvent('dismissed'); },
    refreshReports() {
      const { loggedIn, reports } = store.read();
      this.setData({ loggedIn, reports: loggedIn ? reports : [] });
    },
    changeReason(event) { this.setData({ reason: event.currentTarget.dataset.reason }); },
    input(event) { this.setData({ text: event.detail.value, error: '' }); },
    keyboardChanged(event) {
      if (this.data.visible) this.setData({ keyboardHeight: event.detail.height });
    },
    submit() {
      if (!this.data.visible) return;
      const text = this.data.text.trim();
      if (!text) return this.setData({ error: '请填写遇到的问题' });
      nav.requireLogin(() => {
        if (!this.data.visible) return;
        try {
          const reports = recordReport({ text, reason: this.data.reason });
          this.setData({ text: '', error: '', loggedIn: true, reports });
          wx.showToast({ title: '已记录，将同步到云端', icon: 'none' });
        } catch {
          this.setData({ error: '暂时无法保存反馈，请重试' });
        }
      });
    }
  }
});
