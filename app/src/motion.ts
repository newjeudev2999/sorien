// The landing page's motion, laid over the page as it is. Nothing here changes what the page says or where things sit.
// Everything starts from a class on the root, so a browser that asks for less motion gets the still page.
import Lenis from 'lenis'

const clamp = (x: number) => Math.min(1, Math.max(0, x))
const HEX = '0123456789abcdef'

export function startMotion(root: HTMLElement, still: boolean) {
  if (still) { root.classList.add('still'); return () => {} }
  root.classList.add('m')
  const off: (() => void)[] = [], fine = matchMedia('(hover: hover) and (pointer: fine)').matches
  const ready = setTimeout(() => root.classList.add('ready'), 700); off.push(() => clearTimeout(ready))

  // Weighted scrolling on desktop only. Phones keep their own, which is already right.
  if (fine) {
    const lenis = new Lenis({ lerp: .1, anchors: true }); let r = requestAnimationFrame(function f(t) { lenis.raf(t); r = requestAnimationFrame(f) })
    off.push(() => { cancelAnimationFrame(r); lenis.destroy() })
  }

  // A headline arrives the way things look through ribbed glass: cut into shifted strips that settle into place.
  const map = root.querySelector('#reed feDisplacementMap')
  function settle(el: HTMLElement) {
    if (!map) return
    el.style.filter = 'url(#reed)'; const t0 = performance.now()
    requestAnimationFrame(function f(now) { const k = clamp((now - t0) / 1200); map.setAttribute('scale', (70 * (1 - k) ** 3).toFixed(1)); if (k < 1) requestAnimationFrame(f); else el.style.filter = '' })
  }
  /** The answer decodes out of hash digits, then holds. */
  function decode(b: HTMLElement, wait: number) {
    const text = b.textContent ?? '', t0 = performance.now() + wait; b.style.minWidth = `${b.offsetWidth}px`; b.style.textAlign = 'center'
    requestAnimationFrame(function f(now) {
      const k = (now - t0) / 560; if (k >= 1) { b.textContent = text; return }
      b.textContent = [...text].map((c, i) => (k > 0 && i < k * text.length ? c : HEX[(Math.random() * 16) | 0])).join(''); requestAnimationFrame(f)
    })
  }
  const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) {
    const el = e.target as HTMLElement; el.classList.add('lit'); io.unobserve(el)
    if (el.tagName === 'H2') settle(el)
    if (el.classList.contains('perm') || el.classList.contains('nones')) el.querySelectorAll<HTMLElement>('b').forEach((b, i) => decode(b, 250 + i * 130))
  } }, { rootMargin: '0px 0px -14% 0px' })
  root.querySelectorAll('h2, .rv, .perm, .nones, .mv, .sw, .faq details, .band').forEach(e => io.observe(e)); off.push(() => io.disconnect())

  // One scroll reader drives everything tied to position.
  const hero = root.querySelector<HTMLElement>('.hero'), moves = root.querySelector<HTMLElement>('.moves'), band = root.querySelector<HTMLElement>('.band')
  let raf = 0, last = scrollY
  const fit = () => root.classList.toggle('stick', !!hero && hero.offsetHeight <= innerHeight)
  function read() {
    raf = 0; const y = scrollY, vh = innerHeight
    if (hero) root.style.setProperty('--h', clamp(y / hero.offsetHeight).toFixed(3))
    if (moves) { const r = moves.getBoundingClientRect(); root.style.setProperty('--m', clamp((vh * .78 - r.top) / (r.height * .9 + vh * .1)).toFixed(3)) }
    if (band) { const r = band.getBoundingClientRect(); if (r.bottom > 0 && r.top < vh) band.style.setProperty('--b', `${((r.top - vh) * .35).toFixed(1)}px`) }
    root.classList.toggle('away', y > last && y > 400); last = y
  }
  const on = () => { raf ||= requestAnimationFrame(read) }, size = () => { fit(); on() }
  fit(); read(); addEventListener('scroll', on, { passive: true }); addEventListener('resize', size)
  off.push(() => { removeEventListener('scroll', on); removeEventListener('resize', size); cancelAnimationFrame(raf) })

  // Buttons lean toward the pointer.
  if (fine) for (const b of root.querySelectorAll<HTMLElement>('.go')) {
    const move = (e: PointerEvent) => { const r = b.getBoundingClientRect(); b.style.transform = `translate(${((e.clientX - r.left) / r.width - .5) * 10}px, ${((e.clientY - r.top) / r.height - .5) * 8}px)` }, leave = () => { b.style.transform = '' }
    b.addEventListener('pointermove', move); b.addEventListener('pointerleave', leave); off.push(() => { b.removeEventListener('pointermove', move); b.removeEventListener('pointerleave', leave) })
  }
  return () => off.forEach(f => f())
}
