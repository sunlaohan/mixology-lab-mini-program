const assetsBySize = {
  18: ['banner-arrow', 'filter'],
  20: ['next', 'feed-like', 'chat', 'glass', 'time-muted', 'check', 'settings'],
  21: ['search'],
  22: ['back', 'arrow', 'search-light', 'plus', 'plus-dark', 'minus', 'like', 'bookmark', 'share', 'time'],
  23: ['tab-home', 'tab-home-selected', 'tab-community', 'tab-community-selected', 'tab-messages', 'tab-messages-selected', 'tab-profile', 'tab-profile-selected'],
  24: ['edit', 'book']
};

const assets = {};
Object.keys(assetsBySize).forEach(size => {
  assetsBySize[size].forEach(name => { assets[name] = { src: '/assets/icons/' + name + '.svg', size: Number(size) * 750 / 402 }; });
});

assets.user = assets['tab-profile'];
assets.messages = assets['tab-messages'];

const glyphs = { close: '×', liked: '♥', lock: '♙', leaf: '♧', info: 'ⓘ', flag: '⚐', more: '···', send: '→', bell: '♧' };

Component({
  properties: {
    name: String,
    size: { type: Number, value: 36 }
  },
  data: { asset: null, glyph: '' },
  observers: {
    name(name) {
      this.setData({ asset: assets[name] || null, glyph: glyphs[name] || '' });
    }
  }
});
