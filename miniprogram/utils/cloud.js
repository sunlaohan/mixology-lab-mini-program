const { envId } = require('../cloud.config');

const enabled = Boolean(envId);
const images = new Map();
let activeSession = '';
let sessionExpired = null;

function init() {
  if (enabled && wx.cloud) wx.cloud.init({ env: envId, traceUser: true });
}

async function call(action, data = {}, { session = activeSession } = {}) {
  if (!enabled || !wx.cloud) throw new Error('当前基础库或配置无法使用微信云开发');
  const { result } = await wx.cloud.callFunction({ name: 'mixologyAccount', data: { ...data, action, session } });
  if (!result?.ok) {
    if (session && session === activeSession && result?.code === 'AUTH_SESSION_EXPIRED') sessionExpired?.();
    throw Object.assign(new Error(result?.message || '云服务暂时不可用'), { code: result?.code });
  }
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
  const currentSession = activeSession;
  const readFile = await wx.cloud.getTempFileURL({ fileList: [{ fileID: source, maxAge: 300 }] }).catch(() => null);
  const file = readFile?.fileList?.[0];
  let url = file?.status === 0 ? file.tempFileURL : '';
  if (!url && currentSession) url = (await call('privateImage', { file: source }, { session: currentSession })).url;
  if (!url || currentSession !== activeSession) return '';
  images.set(source, { url, until: Date.now() + 240000 });
  return url;
}

function setSession(session) {
  if (session !== activeSession) images.clear();
  activeSession = session;
}

module.exports = {
  enabled, envId, init, call, upload, imageSource, setSession,
  onSessionExpired: handler => { sessionExpired = handler; }, clearImages: () => images.clear()
};
