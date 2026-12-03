function navigationFrame() {
  const screen = wx.getWindowInfo();
  const capsule = wx.getMenuButtonBoundingClientRect();
  const top = screen.statusBarHeight || 20;
  const available = capsule.height > 0 && capsule.top >= top;
  return {
    top,
    height: available ? (capsule.top - top) * 2 + capsule.height : 44,
    right: available ? screen.windowWidth - capsule.left + 12 : 100,
    viewport: screen.windowHeight
  };
}

module.exports = { navigationFrame };
