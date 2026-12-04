const { themedPage } = require('../../utils/theme');
const cloud = require('../../utils/cloud');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const media = require('../../utils/media');
const { showError } = require('../../utils/feedback');
const { withLoading, clearLoading } = require('../../utils/loading');

const formats = ['bold', 'italic', 'underline'];
const confirm = options => new Promise(resolve => wx.showModal({
  ...options, success: result => resolve(result.confirm), fail: () => resolve(false)
}));

themedPage({
  data: {
    allowed: false, authorized: false, mode: '', title: '',
    messages: [], messageTitle: '', cover: '', coverUrl: '', loadError: false
  },
  onLoad(options) {
    const mode = options.mode === 'message' ? 'message' : 'messages';
    this.messageId = options.id || '';
    this.requestId = store.id();
    this.imageFiles = new Map();
    const title = mode === 'messages' ? '系统消息管理' : this.messageId ? '编辑系统消息' : '新建系统消息';
    this.setData({ allowed: true, mode, title, messageId: this.messageId });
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
      const authorized = await store.refreshSystemAdmin();
      this.setData({ authorized });
      if (!authorized) return;
      if (this.data.mode === 'messages') {
        await this.loadMessages();
      } else if (this.messageId) {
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
      this.setData({ contentReady: true });
    } catch (error) {
      this.setData({ loadError: true });
      showError(error.message || '暂时无法加载，请重试', this);
    } finally { this.setData({ loading: false }); }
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
