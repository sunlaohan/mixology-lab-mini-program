const cloud = require('../../utils/cloud');

Component({
  properties: {
    src: { type: String, observer: 'refresh' },
    mode: { type: String, value: 'scaleToFill' },
    lazyLoad: Boolean
  },
  data: { images: [], status: 'idle' },
  lifetimes: {
    detached() { this.imageRequest = null; }
  },
  pageLifetimes: { show() { this.refresh(this.data.src); } },
  methods: {
    onLoad(event) {
      if (this.imageRequest?.version !== event.currentTarget.dataset.version || this.data.status !== 'loading') return;
      this.setData({ status: 'loaded' });
    },
    onError(event) { this.fail(event.currentTarget.dataset.version); },
    fail(version) {
      if (this.imageRequest?.version !== version || this.data.status === 'failed') return;
      this.setData({ images: [], status: 'failed' });
      this.triggerEvent('error');
    },
    async refresh(src) {
      if (src === this.imageRequest?.src && this.data.status !== 'failed') return;
      const version = (this.imageVersion || 0) + 1;
      this.imageVersion = version;
      this.imageRequest = { src, version };
      if (!src) return this.setData({ images: [], status: 'idle' });
      this.setData({ images: [], status: 'loading' });
      try {
        const resolved = src.startsWith('cloud://') ? await cloud.imageSource(src) : src;
        if (this.imageRequest?.version !== version) return;
        if (resolved) this.setData({ images: [{ src: resolved, version }] });
        else this.fail(version);
      } catch {
        this.fail(version);
      }
    }
  }
});
