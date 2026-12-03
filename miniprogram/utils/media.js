const cloud = require('./cloud');
const store = require('./store');

function chooseImage(onSaved) {
  wx.chooseMedia({
    count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
    success: response => {
      const file = response.tempFiles[0];
      if (!file || file.size > 10 * 1024 * 1024) {
        wx.showToast({ title: '请选择 10 MB 以内的图片', icon: 'none' });
        return;
      }
      wx.getImageInfo({
        src: file.tempFilePath,
        success: async image => {
          if (!['jpeg', 'jpg', 'png'].includes(image.type)) {
            wx.showToast({ title: '请选择 JPG 或 PNG', icon: 'none' });
            return;
          }
          if (cloud.enabled) {
            wx.showLoading({ title: '正在上传' });
            try {
              const account = store.accountId();
              if (!account) throw new Error('请先登录');
              const fileId = await cloud.upload(account, file.tempFilePath, image.type === 'png' ? 'png' : 'jpg');
              if (store.accountId() === account) onSaved(fileId);
            } catch (error) {
              wx.showToast({ title: '上传失败，请重试', icon: 'none' });
            } finally {
              wx.hideLoading();
            }
            return;
          }
          wx.getFileSystemManager().saveFile({
            tempFilePath: file.tempFilePath,
            success: result => onSaved(result.savedFilePath),
            fail: () => wx.showToast({ title: '图片保存失败，请重试', icon: 'none' })
          });
        },
        fail: () => wx.showToast({ title: '无法读取图片', icon: 'none' })
      });
    }
  });
}

module.exports = { chooseImage };
