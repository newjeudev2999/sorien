// If a new deploy lands while this page is open or cached, its old file names stop existing.
// When a style or script fails to load, reload once with fresh files.
addEventListener('error', function (e) {
  var t = e.target; if (!t || (t.tagName !== 'LINK' && t.tagName !== 'SCRIPT')) return
  try { var k = 'sorien-reloaded', last = +sessionStorage.getItem(k) || 0; if (Date.now() - last < 30000) return; sessionStorage.setItem(k, Date.now()) } catch (_) {}
  var u = new URL(location.href); u.searchParams.set('r', Date.now()); location.replace(u.href)
}, true)
