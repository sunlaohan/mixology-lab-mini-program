const { envId } = require('../cloud.config');

const enabled = Boolean(envId);
const images = new Map();

function init() {
  if (enabled && wx.cloud) wx.cloud.init({ env: envId, traceUser: true });
}

async function call(action, data = {}) {
  if (!enabled || !wx.cloud) throw new Error('当前基础库或配置无法使用微信云开发');
  const { result } = await wx.cloud.callFunction({ name: 'mixologyAccount', data: { ...data, action } });
  if (!result?.ok) throw new Error(result?.message || '云服务暂时不可用');
  return result;
}

async function upload(accountId, filePath, extension) {
  const path = `private/${accountId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
  const result = await wx.cloud.uploadFile({ cloudPath: path, filePath });
  return result.fileID;
}

async function imageSource(source) {
  if (!source || !source.startsWith('cloud://')) return source || '';
  const cached = images.get(source);
  if (cached?.until > Date.now()) return cached.url;
  const { fileList } = await wx.cloud.getTempFileURL({ fileList: [{ fileID: source, maxAge: 300 }] });
  const file = fileList[0];
  if (!file?.tempFileURL || file.status !== 0) return '';
  images.set(source, { url: file.tempFileURL, until: Date.now() + 240000 });
  return file.tempFileURL;
}

module.exports = { enabled, envId, init, call, upload, imageSource, clearImages: () => images.clear() };
