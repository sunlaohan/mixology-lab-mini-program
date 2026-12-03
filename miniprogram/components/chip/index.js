Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    selected: Boolean,
    interactive: Boolean,
    disabled: Boolean,
    compact: Boolean,
    tone: String,
    appearance: String
  },
  methods: {
    press() {
      if (!this.data.disabled) this.triggerEvent('press');
    }
  }
});
