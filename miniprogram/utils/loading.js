const requests = new Set();
const delay = 300;
let visible = null;

function currentPage() {
  const pages = getCurrentPages();
  return pages[pages.length - 1];
}

function update() {
  const page = currentPage();
  const ready = [...requests].filter(request => request.ready && request.page === page);
  const next = ready.find(request => request.mask) || ready[0] || null;
  if (next === visible) return;
  visible = next;
  if (next) wx.showLoading({ title: next.title, mask: next.mask });
  else wx.hideLoading({ noConflict: true });
}

async function withLoading(title, task, { mask = true } = {}) {
  const request = { page: currentPage(), title, mask, ready: false };
  requests.add(request);
  request.timer = setTimeout(() => {
    request.ready = true;
    update();
  }, delay);
  try {
    return await task();
  } finally {
    clearTimeout(request.timer);
    if (requests.delete(request)) update();
  }
}

function clearLoading(page) {
  for (const request of requests) {
    if (request.page !== page) continue;
    clearTimeout(request.timer);
    requests.delete(request);
  }
  update();
}

module.exports = { withLoading, clearLoading };
