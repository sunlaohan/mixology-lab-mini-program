const cloud = require('../../utils/cloud');

Component({
  properties: {
    src: { type: String, observer: 'refresh' },
    mode: { type: String, value: 'scaleToFill' },
    lazyLoad: Boolean
  },
  data: { resolved: '' },
  pageLifetimes: { show() { this.refresh(this.data.src); } },
  methods: {
    onError() { this.triggerEvent('error'); },
    async refresh(src) {
      if (!src || !src.startsWith('cloud://')) {
        this.setData({ resolved: src || '' });
        return;
      }
      this.setData({ resolved: '' });
      try {
        const resolved = await cloud.imageSource(src);
        if (src !== this.data.src) return;
        if (resolved) this.setData({ resolved });
        else this.onError();
      } catch (error) {
        if (src === this.data.src) this.triggerEvent('error');
      }
    }
  }
});
