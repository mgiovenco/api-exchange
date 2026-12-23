import { isIPv4 } from 'node:net'
import { isAbsolute } from 'node:path'

// Hosted mode is opt-in. The HTTPS gateway must run on this host.
export function hostedConfig(env) {
  for (const name of ['PORT', 'PUBLIC_ORIGIN', 'WORKSPACE_KEY_FILE', 'API_TARGETS']) {
    if (!env[name]?.trim()) {
      throw Error('Missing ' + name)
    }
  }
  const origin = new URL(env.PUBLIC_ORIGIN)
  if (origin.protocol !== 'https:' || origin.origin !== env.PUBLIC_ORIGIN ||
      !isAbsolute(env.WORKSPACE_KEY_FILE) || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw Error('Check HTTPS origin, absolute key path and TLS verification.')
  }
  const targets = new Map()
  for (const { environment, origin: name, ip } of JSON.parse(env.API_TARGETS)) {
    const url = new URL(name)
    if (typeof ip !== 'string' || !['Development','QA','UAT','Production'].includes(environment) ||
        url.origin !== name || url.protocol !== 'https:' || url.origin === origin.origin ||
        targets.has(name) || !/^[a-z0-9.-]+$/.test(url.hostname) || isIPv4(url.hostname) ||
        !isIPv4(ip) || ip === '168.63.129.16' || /^(0|127|169\.254)\./.test(ip) || Number(ip.split('.')[0]) >= 224) {
      throw Error('Invalid API target. Use a unique HTTPS DNS origin and approved IPv4 address.')
    }
    targets.set(name, { environment, ip })
  }
  return { hosted: true, origin: origin.origin, keyPath: env.WORKSPACE_KEY_FILE, targets }
}
