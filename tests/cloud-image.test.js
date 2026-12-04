const assert = require('node:assert/strict');
const test = require('node:test');
const cloud = require('../miniprogram/utils/cloud');

let definition;
globalThis.Component = options => { definition = options; };
require('../miniprogram/components/cloud-image/index');

function createImage() {
  return {
    ...definition.methods,
    data: { ...definition.data },
    events: [],
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name) { this.events.push(name); }
  };
}

const imageEvent = version => ({ currentTarget: { dataset: { version } } });

test('旧图片的取址和加载事件不会提前揭开新图的骨架', async t => {
  let resolveOld;
  t.mock.method(cloud, 'imageSource', () => new Promise(resolve => { resolveOld = resolve; }));
  const image = createImage();
  const stale = image.refresh('cloud://old');
  assert.equal(image.data.status, 'loading');
  assert.deepEqual(image.data.images, []);

  await image.refresh('/middle.jpg');
  const middle = image.data.images[0];
  await image.refresh('/latest.jpg');
  const latest = image.data.images[0];
  assert.notEqual(middle.version, latest.version);
  resolveOld('https://example.invalid/old.jpg');
  await stale;
  image.onLoad(imageEvent(middle.version));
  image.onError(imageEvent(middle.version));
  assert.equal(image.data.status, 'loading');
  assert.deepEqual(image.events, []);
  assert.deepEqual(image.data.images, [latest]);

  image.onLoad(imageEvent(latest.version));
  assert.equal(image.data.status, 'loaded');
  await image.refresh('/latest.jpg');
  assert.equal(image.data.status, 'loaded');
  assert.deepEqual(image.data.images, [latest]);
});

test('图片取址或解码失败会结束骨架，重试和清空可恢复', async t => {
  t.mock.method(cloud, 'imageSource', async () => '');
  const image = createImage();
  await image.refresh('cloud://missing');
  assert.equal(image.data.status, 'failed');
  assert.deepEqual(image.events, ['error']);

  await image.refresh('/broken.jpg');
  image.onError(imageEvent(image.data.images[0].version));
  assert.equal(image.data.status, 'failed');
  assert.deepEqual(image.data.images, []);
  assert.deepEqual(image.events, ['error', 'error']);

  await image.refresh('/broken.jpg');
  assert.equal(image.data.status, 'loading');
  await image.refresh('');
  assert.equal(image.data.status, 'idle');
  assert.deepEqual(image.data.images, []);
});
