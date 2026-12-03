Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { item: Object, revealed: Boolean, swipe: Boolean },
  methods: {
    open() { this.triggerEvent(this.data.revealed ? 'close' : 'open', { id: this.data.item.id }); },
    action(event) { this.triggerEvent('action', { id: this.data.item.id, action: event.currentTarget.dataset.action }); },
    begin(event) { this.start = event.touches[0]; },
    end(event) {
      const start = this.start;
      const finger = event.changedTouches[0];
      this.start = null;
      if (!this.data.swipe || !start || !finger) return;
      const dx = finger.clientX - start.clientX;
      const dy = finger.clientY - start.clientY;
      if (Math.abs(dx) < 35 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      this.triggerEvent(dx < 0 ? 'reveal' : 'close', { id: this.data.item.id });
    }
  }
});
