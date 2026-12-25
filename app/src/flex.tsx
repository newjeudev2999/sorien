import { useEffect, useRef, useState } from 'react'
import { WORD } from './brand'

/** What a card may say. Never a wallet, a balance, an amount or an exact gain: an exact gain and a time are enough to find the trade in the vault. */
export type Flex = { symbol: string; pct: number }
/** Rounded towards zero, so a card is vague on purpose and never claims more than you made. */
export function rough(pct: number) {
  const a = Math.abs(pct)
  if (pct >= 100) { const x = 1 + pct / 100; return x < 10 ? `${Math.floor(x * 2) / 2}x` : `${Math.floor(x)}x` }
  if (a < 5) return 'Even'
  return `${pct > 0 ? '+' : '−'}${Math.floor(a / 5) * 5}%`
}
const kind = (pct: number) => (pct >= 200 ? 'big' : pct <= -5 ? 'loss' : 'win')
const LOOK = { win: { ink: '#2a101c', say: 'Nobody saw this.' }, big: { ink: '#ffeef3', say: 'Nobody saw this.' }, loss: { ink: '#ffd9e4', say: 'Nobody saw that.' } }
const F = '"Funnel Display Variable", sans-serif'

async function draw(cv: HTMLCanvasElement, f: Flex, name: boolean) {
  const k = kind(f.pct), look = LOOK[k], img = new Image()
  img.src = `/flex-${k}.webp`
  await Promise.all([img.decode(), document.fonts.load(`700 100px ${F}`)])
  const g = cv.getContext('2d')!, big = rough(f.pct), X = 84, room = 690
  g.clearRect(0, 0, 1600, 900); g.drawImage(img, 0, 0, 1600, 900)
  g.fillStyle = look.ink; g.globalAlpha = .93; g.textBaseline = 'alphabetic'; g.fontKerning = 'normal'
  const fit = (t: string, size: number, wt: number, ls: number) => { do { g.font = `${wt} ${size}px ${F}`; g.letterSpacing = `${(size * ls).toFixed(1)}px`; size -= 2 } while (g.measureText(t).width > room && size > 24); return size }
  const size = fit(big, 330, 700, -.05), base = 470
  g.fillText(big, X - size * .04, base)
  if (name) { fit(f.symbol, 84, 700, -.03); g.fillText(f.symbol, X, base - size * .74 - 48) }
  fit(look.say, 78, 600, -.035); g.fillText(look.say, X, base + 122)
  g.save(); g.translate(X, 756); g.scale(.2, .2); g.fill(new Path2D(WORD), 'evenodd'); g.restore()
  g.globalAlpha = 1; g.letterSpacing = '0px'
}
const blob = (cv: HTMLCanvasElement) => new Promise<Blob>((ok, no) => cv.toBlob(b => (b ? ok(b) : no(new Error('No picture'))), 'image/png'))

export function FlexCard({ flex, close }: { flex: Flex; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null), cv = useRef<HTMLCanvasElement>(null), png = useRef<Blob | null>(null)
  const [name, setName] = useState(true), [ready, setReady] = useState(false), [say, setSay] = useState('')
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  // The picture is made ahead of time, because phones only open the share menu straight from a tap.
  useEffect(() => { let on = true; setReady(false); setSay(''); void (async () => { try { const c = cv.current!; await draw(c, flex, name); const b = await blob(c); if (on) { png.current = b; setReady(true) } } catch { if (on) setSay('The picture didn’t load. Close this and try again.') } })(); return () => { on = false } }, [flex, name])
  const file = () => new File([png.current!], 'sorien.png', { type: 'image/png' })
  const canShare = typeof navigator.canShare === 'function' && matchMedia('(pointer:coarse)').matches && navigator.canShare({ files: [new File([], 'sorien.png', { type: 'image/png' })] })
  const share = async () => { try { await navigator.share({ files: [file()] }) } catch (e) { if ((e as Error).name !== 'AbortError') setSay('Sharing didn’t work. Save the picture instead.') } }
  const copyPic = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.current! })]); setSay('Copied. Paste it into your post.') } catch { setSay('Copying didn’t work. Save the picture instead.') } }
  const save = () => { const u = URL.createObjectURL(png.current!), a = document.createElement('a'); a.href = u; a.download = 'sorien.png'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 4000); setSay('Saved.') }
  return <dialog ref={box} className="flex-card" aria-label="Share this trade" onClose={close} onClick={e => { if (e.target === box.current) close() }}>
    <div>
      <canvas ref={cv} width={1600} height={900} role="img" aria-label={`${name ? `${flex.symbol} ` : ''}${rough(flex.pct)}. ${LOOK[kind(flex.pct)].say}`} />
      <label><input type="checkbox" checked={name} onChange={e => setName(e.target.checked)} /> Show the coin’s name</label>
      <p>Your wallet, balance and exact gain are never on the card. If you post right after a trade, someone could still guess which one was yours. Leaving the name off makes that harder.</p>
      <div className="flex-do">{canShare ? <button className="go" disabled={!ready} onClick={() => void share()}>Share</button> : <button className="go" disabled={!ready} onClick={() => void copyPic()}>Copy picture</button>}<button disabled={!ready} onClick={save}>Save</button><button onClick={close}>Close</button></div>
      <p className="flex-say" role="status">{say}</p>
    </div>
  </dialog>
}
