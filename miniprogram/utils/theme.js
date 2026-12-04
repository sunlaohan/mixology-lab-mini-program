const storageKey = 'mixology:appearance';

const lightColors = {
  '--bg': '#f9f7f2',
  '--surface': '#eeeae3',
  '--raised': '#e7e1d8',
  '--line': '#d8d0c4',
  '--text': '#221b14',
  '--secondary': '#544a40',
  '--muted': '#6a6055',
  '--gold': '#80521e',
  '--gold-dim': '#f1e2cd',
  '--primary-bg': '#e9b674',
  '--tabs-active': '#80521e',
  '--success': '#426347',
  '--danger': '#a33d31',
  '--error-surface': '#fff1ee',
  '--error-line': '#f6cbc5',
  '--error-text': '#6d241c',
  '--skeleton-base': '#e4ddd3',
  '--photo-amber': '#e9dcd0',
  '--photo-lime': '#e2e5d7',
  '--photo-plum': '#e8dcd9',
  '--photo-icon-opacity': '.8',
  '--icon-filter': 'brightness(.48)',
  '--home-search-bg': '#eeeae3',
  '--home-tint-top': 'rgba(249,247,242,.86)',
  '--home-tint-middle': 'rgba(249,247,242,.9)'
};

const themes = {
  dark: { mode: 'dark', background: '#000000', front: '#ffffff', pullDown: 'light', style: '' },
  light: {
    mode: 'light', background: lightColors['--bg'], front: '#000000', pullDown: 'dark',
    style: Object.entries(lightColors).map(([name, color]) => name + ':' + color).join(';')
  }
};
let activeTheme;

function currentTheme() {
  if (!activeTheme) {
    let saved;
    try { saved = wx.getStorageSync(storageKey); }
    catch {}
    activeTheme = saved === 'light' ? themes.light : themes.dark;
  }
  return activeTheme;
}

function applyTheme(page) {
  const theme = currentTheme();
  if (page.data.theme?.mode !== theme.mode) page.setData({ theme });
}

function selectTheme(page, mode) {
  if (mode !== 'dark' && mode !== 'light') return;
  const theme = themes[mode];
  if (theme !== currentTheme()) {
    wx.setStorageSync(storageKey, mode);
    activeTheme = theme;
  }
  applyTheme(page);
}

function themedPage(definition) {
  Page({
    ...definition,
    data: { theme: themes.dark, ...definition.data },
    onLoad(...args) {
      applyTheme(this);
      return definition.onLoad?.apply(this, args);
    },
    onShow(...args) {
      applyTheme(this);
      return definition.onShow?.apply(this, args);
    }
  });
}

module.exports = { themedPage, selectTheme };
