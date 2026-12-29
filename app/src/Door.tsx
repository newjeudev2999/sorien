// The way in: a painted doorway shaped like a fingerprint. It lives in the small first file, so it is on screen while the terminal is still downloading.
import { HOME_URL } from './site'
import { Seal, Wordmark } from './brand'
import wide from './art/door.webp'
import tall from './art/door-phone.webp'

type Props = { back: boolean; busy?: '' | 'new' | 'in'; off?: boolean; opening?: boolean; notes?: React.ReactNode; gift?: string; go: (kind: 'new' | 'in') => void }
export function Door({ back, busy = '', off, opening, notes, gift, go }: Props) {
  const has = /^\/gift\/?$/.test(location.pathname) // someone sent them here with ETH waiting
  const main = back ? 'in' : 'new', other = back ? 'new' : 'in'
  return <div className={opening ? 'door opening' : 'door'} aria-hidden={opening || undefined}>
    <div className="door-art" aria-hidden="true"><picture><source media="(max-width:900px)" srcSet={tall} /><img src={wide} alt="" fetchPriority="high" /></picture><i /></div>
    <a className="brand" href={HOME_URL} aria-label="Sorien home"><Seal s={38} /><Wordmark h={20} /></a>
    <main>
      <h1>{has ? gift === 'none' ? <>Nothing here<br />yet.</> : gift === 'gone' ? <>Someone got<br />here first.</> : gift ? <><span className="nb">{gift} ETH</span><br />is yours.</> : <>Someone left<br />you ETH.</> : back ? <>Welcome<br />back.</> : <>You are<br />the key.</>}</h1>
      <p>{has && gift === 'none' ? 'The gift may still be on its way, or part of the link is missing. This page keeps checking.' : has && gift === 'gone' ? 'This gift has already been opened. You can still make an account and look around.' : has ? 'It’s waiting inside. Your face or fingerprint opens it, with no email, no seed phrase and no wallet to connect.' : back ? 'Your face, fingerprint or device code opens the door.' : 'No email, no seed phrase, no wallet to connect. Your face or fingerprint opens the door.'}</p>
      <button className="go" disabled={!!busy || (off && !back)} onClick={() => go(main)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a7 7 0 0 0-7 7v3m14 0v-3a7 7 0 0 0-3-5.700M8.500 20.500c.9-2 1.200-4 1.200-6.500V10.500a2.300 2.300 0 0 1 4.600 0V14c0 2.500-.3 4.800-1.200 7" /></svg>{busy === main ? 'Waiting for your passkey' : has && gift !== 'gone' && gift !== 'none' ? 'Open it with a passkey' : back ? 'Sign in with passkey' : 'Create with passkey'}</button>
      <button className="quiet" disabled={!!busy || (off && back)} onClick={() => go(other)}>{busy === other ? 'Waiting for your passkey' : back ? 'Make a new account instead' : 'I already have one'}</button>
      {notes}
    </main>
    <p className="door-note">Keep this passkey. It's the only way back in. Sorien is an unaudited alpha, so start small.</p>
  </div>
}
