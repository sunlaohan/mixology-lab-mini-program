const assert = require('node:assert/strict');
const test = require('node:test');

let definition;
globalThis.Component = options => { definition = options; };
require('../miniprogram/components/panel/index');

function createPanel() {
  return {
    ...definition.methods,
    data: { ...definition.data, visible: false },
    events: [],
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name) { this.events.push(name); },
    setVisible(visible) {
      this.setData({ visible });
      definition.observers.visible.call(this, visible);
    }
  };
}

test('面板保留到退场结束，遮罩在退场期间只拦截触摸', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const panel = createPanel();
  panel.setVisible(true);
  panel.requestDismiss();
  panel.setVisible(false);
  panel.requestDismiss();
  panel.animationEnded({ detail: { animationName: 'panel-sheet-in' } });
  assert.equal(panel.data.presented, true);
  assert.equal(panel.data.closing, true);
  assert.deepEqual(panel.events, ['dismiss']);

  panel.animationEnded({ detail: { animationName: 'panel-sheet-out' } });
  assert.equal(panel.data.presented, false);
  t.mock.timers.tick(400);
  assert.deepEqual(panel.events, ['dismiss', 'dismissed']);
});

test('退场途中重开取消旧关停，缺少动画事件时仍会卸载面板', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const panel = createPanel();
  panel.setVisible(true);
  panel.setVisible(false);
  t.mock.timers.tick(100);
  panel.setVisible(true);
  panel.animationEnded({ detail: { animationName: 'panel-popover-out' } });
  t.mock.timers.tick(400);
  assert.equal(panel.data.presented, true);
  assert.equal(panel.data.closing, false);
  assert.deepEqual(panel.events, []);

  panel.setVisible(false);
  t.mock.timers.tick(400);
  assert.equal(panel.data.presented, false);
  assert.deepEqual(panel.events, ['dismissed']);
});
