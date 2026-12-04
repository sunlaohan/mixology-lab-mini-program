Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    label: String,
    description: String,
    surface: Boolean,
    divided: Boolean,
    expanded: Boolean,
    hideArrow: Boolean,
    ariaLabel: String
  },
  methods: {
    press() { this.triggerEvent('press'); }
  }
});
