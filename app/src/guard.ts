import { TOKEN } from './site'

type Named = { address: string; name: string; symbol: string }
export const isOurs = (c: Named) => !!TOKEN.ca && c.address.toLowerCase() === TOKEN.ca.toLowerCase()
/** Letters people swap to pass one name off as another, folded together: S0RI, SOR1, $ŞORI and Sorien Official all read the same here. */
const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[0оο]/g, 'o').replace(/[1l|!іι]/g, 'i').replace(/[5ѕ]/g, 's').replace(/[3еε]/g, 'e').replace(/[^a-z]/g, '')
const NAME = /^(the|reai|officiai)?sor+i(en?)?(token|coin|xyz|officiai|ai|app|fi|io|protocoi|terminai)?$/
/** A coin wearing our name that isn't ours. Sorien won't buy these, but anyone already holding one can still sell it. */
export const isFake = (c: Named) => !!TOKEN.ca && !isOurs(c) && (NAME.test(plain(c.symbol)) || NAME.test(plain(c.name)))
export const FAKE = 'This isn’t our $SORI. It’s using our name, so Sorien won’t buy it.'

/** How much worse than the market price a trade comes out, from 0 to 1. The pool's own fee is part of it. */
export function worse(buy: boolean, wei: bigint, out: bigint, price: number) {
  const a = Number(wei), b = Number(out); if (!(a > 0) || !(b > 0) || !(price > 0)) return null
  return Math.max(0, 1 - (buy ? (b * price) / a : b / (a * price)))
}
