const cloud = require('../../utils/cloud');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const media = require('../../utils/media');
const { showError } = require('../../utils/feedback');
const { withLoading, clearLoading } = require('../../utils/loading');

const titles = { admins: '编辑管理员', messages: '编辑系统消息', message: '系统消息' };
const formats = ['bold', 'italic', 'underline'];
const confirm = options => new Promise(resolve => wx.showModal({
  ...options, success: result => resolve(result.confirm), fail: () => resolve(false)
}));

Page({
  data: {
    allowed: false, authorized: false, mode: '', title: '', system: false, admins: [], candidate: null,
    identifier: '', messages: [], messageTitle: '', cover: '', coverUrl: '', loadError: false
  },
  onLoad(options) {
    if (!nav.admit(this, options)) return;
    const mode = Object.prototype.hasOwnProperty.call(titles, options.mode) ? options.mode : 'admins';
    this.messageId = options.id || '';
    this.requestId = store.id();
    this.imageFiles = new Map();
    this.setData({ allowed: true, mode, title: titles[mode], messageId: this.messageId });
  },
  onShow() {
    if (this.data.allowed) nav.requireLogin(() => this.load());
  },
  onHide() { clearLoading(this); },
  onUnload() { clearLoading(this); },
  async load() {
    if (this.data.loading || (this.data.mode === 'message' && this.messageLoaded)) return;
    this.setData({ loading: true, loadError: false });
    try {
      const authorized = await store.refreshModerator();
      this.setData({ authorized, system: store.isSystemAdmin() });
      if (!authorized) return;
      await withLoading('正在加载', async () => {
        if (this.data.mode === 'admins') return this.loadAdmins();
        if (this.data.mode === 'messages') return this.loadMessages();
        if (this.messageId) {
          const { notice } = await cloud.call('editSystemMessage', { id: this.messageId });
          this.version = notice.version;
          this.restoreContents = notice.content;
          notice.images.forEach(({ file, url }) => this.imageFiles.set(url, file));
          this.setData({ messageTitle: notice.title, cover: notice.cover, coverUrl: notice.coverUrl });
          this.messageLoaded = true;
          this.restoreEditor();
        } else {
          this.messageLoaded = true;
        }
      }, { mask: false });
    } catch (error) {
      this.setData({ loadError: true });
      showError(error.message || '暂时无法加载，请重试', this);
    } finally { this.setData({ loading: false }); }
  },
  async loadAdmins() {
    const { admins } = await cloud.call('listModerators');
    this.setData({ admins });
  },
  async loadMessages(more = false) {
    const { items, more: hasMore } = await cloud.call('listSystemMessages', { offset: more ? this.data.messages.length : 0 });
    this.setData({ messages: more ? [...this.data.messages, ...items] : items, hasMore });
  },
  async moreMessages() {
    if (!this.data.hasMore || this.data.loading) return;
    this.setData({ loading: true });
    try { await this.loadMessages(true); }
    catch (error) { showError(error.message || '暂时无法加载消息', this); }
    finally { this.setData({ loading: false }); }
  },
  inputIdentifier(event) { this.setData({ identifier: event.detail.value, candidate: null }); },
  async findUser() {
    const identifier = this.data.identifier.trim();
    if (this.data.searching || !identifier) return;
    this.setData({ searching: true, candidate: null });
    try {
      const { user } = await withLoading('正在查找用户', () => cloud.call('findModeratorCandidate', { identifier }));
      if (this.data.identifier.trim() === identifier) this.setData({ candidate: user });
    } catch (error) { showError(error.message || '暂时无法查找用户', this); }
    finally { this.setData({ searching: false }); }
  },
  async updateAdmin(event) {
    const { id, enabled } = event.currentTarget.dataset;
    const user = enabled ? this.data.candidate : this.data.admins.find(item => item.id === id);
    if (this.data.updating || !user || user.id !== id || user.system) return;
    this.setData({ updating: true });
    try {
      if (!await confirm({ title: enabled ? '设为管理员？' : '移除管理员？', content: user.name, confirmText: '确认' })) return;
      const { selfRemoved } = await withLoading('正在更新管理员', () => cloud.call('setModerator', { id, enabled }));
      this.setData({ candidate: null, identifier: '' });
      if (selfRemoved) {
        await store.refreshModerator();
        this.setData({ authorized: false, admins: [] });
      } else await this.loadAdmins();
    } catch (error) { showError(error.message || '暂时无法更新管理员', this); }
    finally { this.setData({ updating: false }); }
  },
  async seedRecipes() {
    if (this.data.seeding || !this.data.system) return;
    this.setData({ seeding: true });
    try {
      const { total } = await withLoading('正在同步内置配方', () => cloud.call('seedBuiltInRecipes'));
      this.setData({ seeded: true });
      wx.showToast({ title: `已同步 ${total} 份内置配方`, icon: 'none' });
    } catch (error) { showError(error.message || '暂时无法同步内置配方', this); }
    finally { this.setData({ seeding: false }); }
  },
  openMessage(event) { nav.go('admin', { mode: 'message', id: event.currentTarget.dataset.id || '' }); },
  inputTitle(event) { this.setData({ messageTitle: event.detail.value }); },
  editorReady() {
    this.createSelectorQuery().select('#system-editor').context(({ context }) => {
      this.editor = context;
      this.restoreEditor();
    }).exec();
  },
  restoreEditor() {
    if (!this.editor) return;
    if (!this.restoreContents) {
      if (!this.messageId) this.setData({ editorReady: true });
      return;
    }
    const images = new Map([...this.imageFiles].map(([url, file]) => [file, url]));
    if (this.restoreContents.some(part => part.image && !images.has(part.image))) {
      this.setData({ editorReady: false, loadError: true });
      this.messageLoaded = false;
      showError('正文图片暂时无法加载，请重试', this);
      return;
    }
    const ops = this.restoreContents.map(part => {
      if (part.image) return { insert: { image: images.get(part.image) } };
      const attributes = Object.fromEntries(formats.filter(format => part[format]).map(format => [format, true]));
      return { insert: part.text, attributes };
    });
    this.editor.setContents({ delta: { ops }, success: () => this.setData({ editorReady: true }), fail: () => {
      this.messageLoaded = false;
      this.setData({ editorReady: false, loadError: true });
      showError('正文暂时无法打开，请重试', this);
    } });
  },
  toggleFormat(event) {
    const { format } = event.currentTarget.dataset;
    if (this.data.editorReady && formats.includes(format)) this.editor.format(format);
  },
  async attachImage(event) {
    if (this.data.uploading || this.data.saving) return;
    const { cover } = event.currentTarget.dataset;
    if (!cover && !this.data.editorReady) return;
    this.setData({ uploading: true });
    try {
      const file = await media.chooseImage();
      if (!file) return;
      if (cover) return this.setData({ cover: file, coverUrl: '' });
      const url = await cloud.imageSource(file);
      if (!url) throw new Error('暂时无法加载正文图片');
      this.imageFiles.set(url, file);
      await new Promise((resolve, reject) => this.editor.insertImage({ src: url, width: '100%', success: resolve, fail: reject }));
    } catch (error) { showError(error.message || '暂时无法插入图片', this); }
    finally { this.setData({ uploading: false }); }
  },
  async saveMessage() {
    if (!this.data.editorReady || this.data.saving || this.data.uploading) return;
    const title = this.data.messageTitle.trim();
    if (title.length < 2) return showError('请输入 2–60 个字的标题', this);
    if (!this.data.cover) return showError('请上传封面图片', this);
    this.setData({ saving: true });
    try {
      const { delta } = await new Promise((resolve, reject) => this.editor.getContents({ success: resolve, fail: reject }));
      const content = delta.ops.map(({ insert, attributes }) => {
        if (typeof insert === 'string') return {
          text: insert, ...Object.fromEntries(formats.filter(format => attributes?.[format]).map(format => [format, true]))
        };
        const image = this.imageFiles.get(insert?.image);
        if (!image) throw new Error('请使用「插入图片」添加正文中的图片');
        return { image };
      });
      if (!content.some(part => part.image || part.text?.trim())) throw new Error('请填写消息正文');
      if (!this.messageId && !await confirm({ title: '发布系统消息？', content: '消息将以调酒实验室名义发送到全量用户的系统公告。', confirmText: '发布' })) return;
      await withLoading(this.messageId ? '正在保存修改' : '正在发布消息', () => cloud.call('saveSystemMessage', {
        id: this.messageId, version: this.version, requestId: this.requestId, title, cover: this.data.cover, content
      }));
      store.refreshNotices().catch(() => {});
      wx.navigateBack();
    } catch (error) { showError(error.message || '暂时无法保存系统消息', this); }
    finally { this.setData({ saving: false }); }
  }
});
