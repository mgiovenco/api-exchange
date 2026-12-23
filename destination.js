import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

// Conservative exclusions based on the IANA special-purpose registries.
const blocked = new BlockList()
for (const subnet of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8',
  '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '192.175.48.0/24', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/3', '168.63.129.16/32',
  '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3fff::/20'
]) {
  const [address, prefix] = subnet.split('/')
  blocked.addSubnet(address, Number(prefix), isIP(address) === 4 ? 'ipv4' : 'ipv6')
}

function deny() {
  throw Object.assign(Error('This destination is restricted in hosted mode.'), { status: 403 })
}

function publicAddress(address) {
  if (isIP(address) === 4) {
    return !blocked.check(address)
  }
  // Only IPv6 global unicast (2000::/3). Do not accept mapped or scoped addresses.
  return isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address) &&
    !address.includes('%') && !blocked.check(address, 'ipv6')
}

const hostname = url => url.hostname.replace(/\.$/, '').replace(/^\[|\]$/g, '')

// Called after environment and production authorization. A named target never
// falls back to public routing, even under another scheme, port or DNS alias.
export async function destination(url, config, resolve = lookup, signal) {
  const target = config.targets.get(url.origin)
  if (target) {
    return target
  }
  const name = hostname(url)
  const reserved = new BlockList()
  if (name === hostname(new URL(config.origin))) {
    deny()
  }
  for (const [origin, { ip }] of config.targets) {
    if (name === hostname(new URL(origin))) {
      deny()
    }
    reserved.addAddress(ip)
  }
  for (const iface of Object.values(networkInterfaces()).flat()) {
    reserved.addAddress(iface.address, iface.family.toLowerCase())
  }

  let addresses
  if (isIP(name)) {
    addresses = [{ address: name }]
  } else {
    if (!name.includes('.') || /\.(localhost|local|internal|home\.arpa)$/i.test(name)) {
      deny()
    }
    signal?.throwIfAborted()
    addresses = await new Promise((accept, reject) => {
      const cancel = () => reject(signal.reason)
      signal?.addEventListener('abort', cancel, { once: true })
      resolve(name, { all: true, order: 'ipv4first' }).then(accept, reject)
        .finally(() => signal?.removeEventListener('abort', cancel))
    })
  }
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address) ||
      reserved.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6'))) {
    deny()
  }
  return { ip: addresses[0].address }
}
