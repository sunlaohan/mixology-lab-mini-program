const cloud = require('../../utils/cloud');
const nav = require('../../utils/nav');
const store = require('../../utils/store');
const { showError } = require('../../utils/feedback');
const { withLoading } = require('../../utils/loading');

const initialSize = 4;
const nextSize = 10;

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: { recipeId: String, initialReply: String },
  data: { items: [], loading: true, loadError: false, hasMore: false, loadingMore: false, input: '', replyTo: null, focus: false, submitting: false },
  lifetimes: {
    attached() {
      this.active = true;
      this.entryReply = this.data.initialReply;
      this.load();
    },
    detached() { this.active = false; this.request = null; }
  },
  methods: {
    async load(append = false) {
      if (append && (this.request || !this.data.hasMore)) return;
      const request = {};
      this.request = request;
      const limit = append ? nextSize : initialSize;
      const reply = append ? '' : this.entryReply;
      this.setData(append ? { loadingMore: true } : { loading: true, loadingMore: false, loadError: false });
      try {
        const legacy = append && this.legacyItems;
        const result = legacy ? { items: legacy } : await cloud.call('comments', {
          id: this.data.recipeId, limit,
          ...(append && this.cursor ? { before: this.cursor } : {}),
          ...(reply ? { reply } : {})
        });
        if (this.request !== request) return;

        const previous = append ? this.data.items : [];
        const paged = result.nextCursor !== undefined;
        // The earlier cloud function returns one unpaginated list.
        this.legacyItems = paged ? null : result.items.filter(item => item.status !== 'removed');
        this.cursor = paged ? result.nextCursor : null;
        const added = paged ? result.items : this.legacyItems.slice(previous.length, previous.length + limit);
        const seen = new Set(previous.map(item => item.id));
        const items = [...previous, ...added.filter(item => !seen.has(item.id))];
        const hasMore = paged ? !!this.cursor : items.length < this.legacyItems.length;
        const replyTo = reply && (paged ? result.replyTarget : this.findLegacyReply(reply));
        if (reply) this.entryReply = '';
        this.setData({ items, hasMore, ...(replyTo ? { replyTo, focus: true } : {}) });
      } catch (error) {
        if (this.request !== request) return;
        if (append) showError(error.message || '暂时无法加载更多评论');
        else this.setData({ loadError: true });
      } finally {
        if (this.request === request) {
          this.request = null;
          this.setData({ loading: false, loadingMore: false });
        }
      }
    },
    findLegacyReply(id) {
      const target = this.legacyItems.find(item => item.id === id);
      if (!target) return null;
      const root = this.legacyItems.find(item => item.id === (target.reply?.id || id) && item.status === 'approved');
      return root ? { id: root.id, name: root.name } : null;
    },
    retry() { return this.load(); },
    more() { return this.load(true); },
    input(event) { this.setData({ input: event.detail.value }); },
    reply(event) {
      const { id, name } = event.currentTarget.dataset;
      this.setData({ replyTo: { id, name }, focus: true });
    },
    unfocus() { if (this.data.focus) this.setData({ focus: false }); },
    clearReply() { this.setData({ replyTo: null, focus: false }); },
    submit() {
      const text = this.data.input.trim();
      if (this.data.submitting) return;
      if (!text) return showError('请填写制作心得');
      return nav.requireLogin(async () => {
        if (!this.active || this.data.submitting) return;
        const replyId = this.data.replyTo?.id || '';
        const pending = this.pendingComment;
        const requestId = pending?.text === text && pending.replyId === replyId ? pending.requestId : store.id();
        this.pendingComment = { text, replyId, requestId };
        this.setData({ submitting: true });
        try {
          await withLoading('正在发送评论', () => cloud.call('submitComment', { id: this.data.recipeId, text, replyId, requestId }));
          store.invalidateCatalog();
          if (!this.active) return;
          this.pendingComment = null;
          this.setData({ input: '', replyTo: null, focus: false });
          await this.load();
        } catch (error) {
          if (this.active) showError(error.message || '提交失败，请重试');
        } finally { if (this.active) this.setData({ submitting: false }); }
      });
    },
    async remove(event) {
      const { id } = event.currentTarget.dataset;
      const item = this.data.items.find(comment => comment.id === id);
      if (!item?.own || !this.active || this.removing) return;
      this.removing = true;
      try {
        const result = await wx.showModal({
          title: item.reply ? '删除这条回复？' : '删除这条评论？',
          ...(item.reply ? {} : { content: '这条评论下的所有回复也会一并删除。' }),
          confirmText: '删除', confirmColor: '#ff4c42'
        });
        if (!result.confirm || !this.active) return;
        await withLoading('正在删除评论', () => cloud.call('removeComment', { id }));
        store.invalidateCatalog();
        if (!this.active) return;
        if (this.data.replyTo?.id === id) this.clearReply();
        this.setData({ items: this.data.items.filter(comment => comment.id !== id && comment.reply?.id !== id) });
        await this.load();
      } catch (error) {
        if (this.active) showError(error.message || '暂时无法删除评论');
      } finally { this.removing = false; }
    }
  }
});
