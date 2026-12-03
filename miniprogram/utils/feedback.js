function currentPage() {
  if (typeof getCurrentPages !== 'function') return;
  const pages = getCurrentPages();
  return pages[pages.length - 1];
}

function showError(message, page = currentPage()) {
  if (!page || page !== currentPage()) return;
  const banner = page.selectComponent?.('#error-banner');
  if (banner) banner.show(message);
  else wx.nextTick(() => {
    if (page === currentPage()) page.selectComponent?.('#error-banner')?.show(message);
  });
}

function clearError(page) {
  page.selectComponent?.('#error-banner')?.reset();
}

module.exports = { currentPage, showError, clearError };
