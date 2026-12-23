// All outgoing HTTP is isolated here. Only explicitly entered headers are forwarded.
export const maxBytes = 1024 * 1024
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const managed = ['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'expect', 'trailer', 'keep-alive']

export async function exchange(input, signal) {
  if (!input || !methods.includes(input.method) || typeof input.url !== 'string' || !Array.isArray(input.headers)) {
    throw Error('Invalid request')
  }
  const url = new URL(input.url)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('Use an HTTP or HTTPS URL without embedded credentials.')
  }
  const headers = new Headers()
  for (const [name, value] of input.headers) {
    if (managed.includes(name.toLowerCase()) || name.toLowerCase().startsWith('proxy-')) {
      throw Error('Cannot override transport header: ' + name)
    }
    headers.append(name, value)
  }
  const { method, body } = input
  if (typeof body !== 'string' || (body && ['GET', 'HEAD'].includes(method))) {
    throw Error('Invalid body for this method.')
  }

  const started = performance.now()
  const timeout = AbortSignal.timeout(15000)
  try {
    const response = await fetch(url, {
      method, headers, body: body || undefined, redirect: 'manual',
      signal: AbortSignal.any([signal, timeout])
    })
    const chunks = []
    let size = 0
    let truncated = false
    if (response.body) {
      for await (const chunk of response.body) {
        const take = Math.min(chunk.length, maxBytes - size)
        chunks.push(chunk.subarray(0, take))
        size += take
        if (take < chunk.length) {
          truncated = true
          break
        }
      }
    }
    return {
      status: response.status, reason: response.statusText,
      headers: [...response.headers], body: Buffer.concat(chunks).toString(),
      size, truncated, ms: Math.round(performance.now() - started)
    }
  } catch (error) {
    const message = timeout.aborted ? 'Timed out after 15 seconds' : error.cause?.message || error.message
    throw Object.assign(Error(message), { status: timeout.aborted ? 504 : 502 })
  }
}
