const cloud = require('./cloud');
const store = require('./store');
const { withLoading } = require('./loading');
const { currentPage, showError } = require('./feedback');

async function chooseImage(onSaved, { sizeType } = {}) {
  const page = currentPage();
  const account = store.accountId();
  let response;
  try {
    response = await wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], ...(sizeType ? { sizeType } : {})
    });
  } catch (error) {
    if (!/cancel/i.test(error?.errMsg || error?.message || '')) showError('无法打开相机或相册，请检查权限后重试', page);
    return;
  }

  const file = response?.tempFiles?.[0];
  if (!file || file.size > 10 * 1024 * 1024) {
    showError('请选择 10 MB 以内的图片', page);
    return;
  }

  let image;
  try {
    image = await wx.getImageInfo({ src: file.tempFilePath });
  } catch {
    showError('无法读取图片', page);
    return;
  }
  if (!['jpeg', 'jpg', 'png'].includes(image.type)) {
    showError('请选择 JPG 或 PNG', page);
    return;
  }

  let source;
  if (cloud.enabled) {
    if (!account) {
      showError('请先登录', page);
      return;
    }
    if (store.accountId() !== account) return;
    try {
      source = await withLoading('正在上传图片', () =>
        cloud.upload(account, file.tempFilePath, image.type === 'png' ? 'png' : 'jpg'));
    } catch {
      showError('上传失败，请重试', page);
      return;
    }
    if (store.accountId() !== account) return;
  } else {
    try {
      const saved = await new Promise((resolve, reject) => wx.getFileSystemManager().saveFile({
        tempFilePath: file.tempFilePath, success: resolve, fail: reject
      }));
      source = saved.savedFilePath;
    } catch {
      showError('图片保存失败，请重试', page);
      return;
    }
  }
  try { onSaved?.(source); }
  catch { showError('图片更新失败，请重试', page); return; }
  return source;
}

module.exports = { chooseImage };
