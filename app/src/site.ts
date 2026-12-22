// One build, two addresses. sorien.xyz is the public page. alpha.sorien.xyz is the terminal while it is still being worked on.
const h = location.hostname
export const ALPHA = h.startsWith('alpha.'), MAIN = h === 'sorien.xyz' || h === 'www.sorien.xyz'
/** Where the "Trade alpha" buttons lead. Anywhere else, such as a local copy, both halves live on one address. */
export const APP_URL = MAIN ? 'https://alpha.sorien.xyz/' : '#app'
export const HOME_URL = ALPHA ? 'https://sorien.xyz/' : '#home'
/** Passkeys belong to the parent domain, so one account opens on both addresses and still opens when the terminal moves. */
export const RP_ID = h === 'sorien.xyz' || h.endsWith('.sorien.xyz') ? 'sorien.xyz' : h
