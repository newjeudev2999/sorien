// If a new deploy lands while this page is open or cached, its old file names stop existing.
// When a style or script fails to load, reload once with fresh files.
addEventListener('error', function (e) {
  var t = e.target; if (!t || (t.tagName !== 'LINK' && t.tagName !== 'SCRIPT')) return
  try { var k = 'sorien-reloaded', last = +sessionStorage.getItem(k) || 0; if (Date.now() - last < 30000) return; sessionStorage.setItem(k, Date.now()) } catch (_) {}
  var u = new URL(location.href); u.searchParams.set('r', Date.now()); location.replace(u.href)
}, true)
// The first page is already drawn when it arrives. If this visitor is headed somewhere else, it stays hidden until the right one is ready.
try {
  var d = document.documentElement.classList, h = location.hash
  if (localStorage.getItem('sorien.passkey') === '1') d.add('known')
  if (matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 600) d.add('phone')
  if (h === '#docs' || h === '#app' || h === '#home' && /^alpha\./.test(location.hostname) || sessionStorage.getItem('sorien.session')) d.add('elsewhere')
} catch (_) {}
