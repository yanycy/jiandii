// 首帧定主题：默认明亮，老用户存过 dark 的照旧，避免打开时先黑一下再变白
try {
  var t = localStorage.getItem('aab-theme');
  document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light';
} catch (e) {
  document.documentElement.dataset.theme = 'light';
}
