Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    variant: { type: String, value: 'secondary' },
    compact: Boolean,
    disabled: Boolean,
    loading: Boolean,
    openType: String,
    ariaLabel: String,
    trailingIcon: String,
    alignStart: Boolean
  },
  methods: {
    press() {
      if (!this.data.disabled && !this.data.loading) this.triggerEvent('press');
    }
  }
});
