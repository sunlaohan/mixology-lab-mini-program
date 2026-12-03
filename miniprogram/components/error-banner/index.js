const { navigationFrame } = require('../../utils/layout');

Component({
  data: { message: '', exiting: false, top: 72 },
  lifetimes: {
    detached() { this.clearTimers(); }
  },
  pageLifetimes: {
    hide() { this.reset(); }
  },
  methods: {
    clearTimers() {
      clearTimeout(this.dismissTimer);
      clearTimeout(this.exitTimer);
    },
    show(message) {
      this.clearTimers();
      const { top, height } = navigationFrame();
      this.setData({ message, exiting: false, top: top + height + 8 });
      this.dismissTimer = setTimeout(() => this.dismiss(), 3000);
    },
    dismiss() {
      this.clearTimers();
      this.setData({ exiting: true });
      this.exitTimer = setTimeout(() => this.reset(), 180);
    },
    reset() {
      this.clearTimers();
      this.setData({ message: '', exiting: false });
    }
  }
});
