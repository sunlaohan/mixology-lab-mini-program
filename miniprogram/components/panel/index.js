Component({
  properties: {
    visible: Boolean,
    popover: Boolean,
    label: String,
    left: Number,
    top: Number
  },
  data: { presented: false, closing: false },
  observers: {
    visible(visible) {
      clearTimeout(this.dismissTimer);
      if (visible) {
        this.setData({ presented: true, closing: false });
      } else if (this.data.presented) {
        this.setData({ closing: true });
        // Keep dismissal working when a hidden WebView skips animation events.
        this.dismissTimer = setTimeout(() => this.finishDismissal(), 320);
      }
    }
  },
  lifetimes: {
    detached() { clearTimeout(this.dismissTimer); }
  },
  methods: {
    requestDismiss() {
      if (this.data.visible) this.triggerEvent('dismiss');
    },
    animationEnded(event) {
      if (['panel-sheet-out', 'panel-popover-out'].includes(event.detail?.animationName)) this.finishDismissal();
    },
    finishDismissal() {
      if (!this.data.closing || this.data.visible) return;
      clearTimeout(this.dismissTimer);
      this.setData({ presented: false, closing: false });
      this.triggerEvent('dismissed');
    },
    stopScroll() {}
  }
});
