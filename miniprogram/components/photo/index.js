Component({
  properties: {
    src: String,
    tone: String,
    lazy: Boolean,
    variant: { type: String, value: 'card' }
  },
  data: { failed: false },
  observers: {
    src() { this.setData({ failed: false }); }
  },
  methods: {
    onError() { this.setData({ failed: true }); }
  }
});
