const assert = require('node:assert/strict');
const test = require('node:test');

let definition;
globalThis.Component = options => { definition = options; };
globalThis.wx = {
  getWindowInfo: () => ({ statusBarHeight: 44, windowWidth: 390, windowHeight: 844 }),
  getMenuButtonBoundingClientRect: () => ({ top: 50, left: 288, height: 32 })
};
require('../miniprogram/components/error-banner/index');

test('顶部错误显示三秒，新错误重新计时，切换页面取消旧通知', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const banner = {
    ...definition.methods,
    data: { ...definition.data },
    setData(data) { Object.assign(this.data, data); }
  };
  banner.show('请填写密码');
  assert.equal(banner.data.top, 96);
  t.mock.timers.tick(2999);
  assert.equal(banner.data.exiting, false);

  banner.show('两次密码输入不一致');
  t.mock.timers.tick(2999);
  assert.equal(banner.data.message, '两次密码输入不一致');
  assert.equal(banner.data.exiting, false);
  t.mock.timers.tick(1);
  assert.equal(banner.data.exiting, true);
  t.mock.timers.tick(180);
  assert.equal(banner.data.message, '');

  banner.show('暂时无法登录，请重试');
  definition.pageLifetimes.hide.call(banner);
  t.mock.timers.tick(3180);
  assert.equal(banner.data.message, '');
  assert.equal(banner.data.exiting, false);
});
