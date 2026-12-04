const assetsBySize = {
  12: ['home-time', 'home-like', 'message-reply', 'message-like'],
  13: ['chat-share'],
  14: ['chat-copy', 'chat-reply', 'chat-delete'],
  15: ['home-save'],
  16: ['search-clear-history'],
  17: ['message-greet', 'back-light'],
  18: ['banner-arrow', 'filter', 'home-filter'],
  19: ['discovery-banner-next'],
  20: ['next', 'feed-like', 'chat', 'glass', 'time-muted', 'check', 'settings'],
  21: ['search', 'home-search', 'search-light-new', 'home-tab-community', 'home-tab-messages', 'home-tab-profile', 'home-tab-selected', 'launch-tab-home', 'launch-tab-messages-selected'],
  22: ['back', 'arrow', 'search-light', 'plus', 'plus-dark', 'minus', 'like', 'bookmark', 'share', 'time'],
  23: ['tab-home', 'tab-home-selected', 'tab-community', 'tab-community-selected', 'tab-messages', 'tab-messages-selected', 'tab-profile', 'tab-profile-selected'],
  24: ['edit', 'book', 'search-history-collapse', 'message-chevron'],
  25: ['announcement-next', 'message-follow-next'],
  35.44: ['discovery-close']
};

const assets = {};
const fixedColors = new Set(['arrow', 'plus-dark', 'banner-arrow', 'discovery-banner-next', 'home-save', 'back-light']);
Object.keys(assetsBySize).forEach(size => {
  assetsBySize[size].forEach(name => {
    assets[name] = { src: '/assets/icons/' + name + '.svg', size: Number(size) * 750 / 402, fixed: fixedColors.has(name) };
  });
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
