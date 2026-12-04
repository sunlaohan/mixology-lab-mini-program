const nav = require('./nav');
const store = require('./store');

const reasons = ['使用问题', '内容问题', '骚扰或广告', '其他'];

function recordReport({ text, reason, target = '' }) {
  const report = { id: store.id(), text, reason, target, created: nav.dateLabel(Date.now()) };
  return store.write({ reports: [report, ...store.read().reports] }).reports;
}

module.exports = { reasons, recordReport };
