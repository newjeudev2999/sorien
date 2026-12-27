// The way in: a painted doorway shaped like a fingerprint. It lives in the small first file, so it is on screen while the terminal is still downloading.
import { useState } from 'react'
import { HOME_URL } from './site'
import { Seal, Wordmark } from './brand'
import wide from './art/door.webp'
import tall from './art/door-phone.webp'

/** On phones the way in is closed for now. Someone who already has an account on this phone can still open it, because their money is in there. */
export function PhoneSoon({ known, open }: { known: boolean; open: () => void }) {
  const [ok, set] = useState(false)
  const copy = () => void navigator.clipboard?.writeText('https://alpha.sorien.xyz').then(() => { set(true); setTimeout(() => set(false), 1800) })
  return <div className="door">
    <div className="door-art" aria-hidden="true"><img src={tall} alt="" fetchPriority="high" /><i /></div>
    <a className="brand" href={HOME_URL} aria-label="Sorien home"><Seal s={38} /><Wordmark h={20} /></a>
    <main>
      <h1>Phones<br />are next.</h1>
      <p>Sorien is open on computers today. We're still fitting it to small screens, and it's coming soon.</p>
      <button className="go" onClick={copy}><span aria-live="polite">{ok ? 'Link copied' : 'Copy link for your computer'}</span></button>
      {known && <button className="quiet" onClick={open}>Have money in here? Open it</button>}
    </main>
  </div>
}

type Props = { back: boolean; busy?: '' | 'new' | 'in'; off?: boolean; opening?: boolean; notes?: React.ReactNode; go: (kind: 'new' | 'in') => void }
export function Door({ back, busy = '', off, opening, notes, go }: Props) {
  const main = back ? 'in' : 'new', other = back ? 'new' : 'in'
  return <div className={opening ? 'door opening' : 'door'} aria-hidden={opening || undefined}>
    <div className="door-art" aria-hidden="true"><picture><source media="(max-width:900px)" srcSet={tall} /><img src={wide} alt="" fetchPriority="high" /></picture><i /></div>
    <a className="brand" href={HOME_URL} aria-label="Sorien home"><Seal s={38} /><Wordmark h={20} /></a>
    <main>
      <h1>{back ? <>Welcome<br />back.</> : <>You are<br />the key.</>}</h1>
      <p>{back ? 'Your face, fingerprint or device code opens the door.' : 'No email, no seed phrase, no wallet to connect. Your face or fingerprint opens the door.'}</p>
      <button className="go" disabled={!!busy || (off && !back)} onClick={() => go(main)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a7 7 0 0 0-7 7v3m14 0v-3a7 7 0 0 0-3-5.700M8.500 20.500c.9-2 1.200-4 1.200-6.500V10.500a2.300 2.300 0 0 1 4.600 0V14c0 2.500-.3 4.800-1.200 7" /></svg>{busy === main ? 'Waiting for your passkey' : back ? 'Sign in with passkey' : 'Create with passkey'}</button>
      <button className="quiet" disabled={!!busy || (off && back)} onClick={() => go(other)}>{busy === other ? 'Waiting for your passkey' : back ? 'Make a new account instead' : 'I already have one'}</button>
      {notes}
    </main>
    <p className="door-note">Keep this passkey. It's the only way back in. Sorien is an unaudited alpha, so start small.</p>
  </div>
}
