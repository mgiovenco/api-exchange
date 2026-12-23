import { request as httpsRequest } from 'node:https'
import { readFileSync } from 'node:fs'

// All outgoing HTTP is isolated here. Only explicitly entered headers are forwarded.
export const maxBytes = 1024 * 1024
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const managed = ['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'expect', 'trailer', 'keep-alive']

const template = name => readFileSync(new URL('./views/' + name + '.html', import.meta.url), 'utf8')
const login = template('login')
const workspace = template('workspace')
const histories = new WeakMap()

export function loginPage(initialized) {
  if (initialized) {
    return login
  }
  return login.replace('id="join"', 'id="join" hidden').replace('action="/login"', 'action="/setup"')
    .replace('>Sign in</h1>', '>Create your account</h1>')
    .replace('>Sign in</button>', '>Create account</button>')
    .replace('current-password', 'new-password')
    .replace('id="confirmGroup" hidden', 'id="confirmGroup"')
    .replace('id="repeat"', 'id="repeat" required')
    .replace('Sign in to your team workspace and private library.',
      'Choose a unique password of at least 12 characters. Forgotten passwords cannot be recovered.')
}

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function workspaceView(library, key, origin, action, data) {
  const groups = examplesFor(origin)
  const runs = histories.get(key) || []
  histories.set(key, runs)
  let id = data.id
  if (action === '/store') {
    const item = draft(data)
    if (!data.keepToken) {
      delete item.token
    }
    id = library.save(key, { ...item, id: data.id || undefined })
  } else if (action === '/discard') {
    library.remove(key, id)
    id = null
  } else if (action === '/workspace') {
    id = 'demo0'
  } else if (action === '/clear') {
    runs.length = 0
  }
  const saved = library.list(key)
  for (const [name, entries] of library.team?.groups().reverse() || []) {
    groups.unshift(['Team · ' + name, entries])
  }
  groups.push(['My requests', saved], ['Recent · origin only', runs])
  const result = { team: library.team?.settings(key), revision: library.team?.revision() }
  if (action === '/workspace') {
    result.html = workspace.replace('{{methods}}', methods.map(m => '<option>' + m + '</option>').join(''))
  }
  if (action !== '/refresh' && action !== '/clear') {
    let item = {}
    for (const [group, items] of groups) {
      const entry = items.find(row => row.id === id)
      if (entry) {
        const editable = items === saved
        item = { ...(editable ? library.read(key, id) : entry.shared ? library.team.read(id) : entry), group, editable }
        break
      }
    }
    result.item = item
  }
  result.entries = groups.map(([title, items]) => {
    if (!items.length) {
      return ''
    }
    const buttons = items.map(row =>
      `<button class="entry" data-version="${row.shared ? Number(row.version) : 0}" data-id="${escape(row.id)}" title="${escape(row.url)}"><b class="${escape(row.method)}">${escape(row.method)}</b><span>${escape(row.name)}</span></button>`
    ).join('')
    return `<h3 data-history="${items === runs}">${title}</h3>${buttons}`
  }).join('')
  return result
}

export function draft(data) {
  const url = new URL(data.url)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('Enter an HTTP(S) address without embedded credentials.')
  }
  if (!methods.includes(data.method)) {
    throw Error('Unknown method')
  }
  if (data.token && data.tokenOrigin !== url.origin) {
    throw Error('Re-enter your bearer token for this destination.')
  }
  return {
    name: data.name.trim() || url.hostname, method: data.method, url: url.href,
    body: ['GET', 'HEAD'].includes(data.method) ? '' : data.body,
    headers: data.headers, clientId: data.clientId.trim(), token: data.token, format: data.format
  }
}

export function prepare(data) {
  const item = draft(data)
  const headers = new Headers(item.headers)
  if (item.clientId) {
    headers.set('X-Client-ID', item.clientId)
  }
  if (item.token) {
    headers.set('Authorization', 'Bearer ' + item.token)
  }
  if (item.body && item.format === 'JSON') {
    JSON.parse(item.body)
  }
  if (item.body && !headers.has('content-type')) {
    headers.set('Content-Type', item.format === 'JSON' ? 'application/json' : 'text/plain')
  }
  return { url: item.url, method: item.method, body: item.body, headers: [...headers] }
}

// Connect only to the configured address. TLS still verifies the original hostname.
function pinnedRequest(url, options, pin) {
  return new Promise((resolve, reject) => {
    options.headers.set('accept-encoding', 'identity')
    const req = httpsRequest(url, {
      method: options.method, signal: options.signal, agent: false, family: 4,
      headers: Object.fromEntries(options.headers),
      lookup: (_host, _options, done) => done(null, pin.ip, 4)
    }, stream => resolve({
      status: stream.statusCode, statusText: stream.statusMessage,
      headers: Object.entries(stream.headers), body: stream
    }))
    req.on('error', reject)
    req.end(options.body)
  })
}

export async function sendRequest(input, signal, pin) {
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
      throw Error('Cannot override a transport header.')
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
    const options = {
      method, headers, body: body || undefined, redirect: 'manual',
      signal: AbortSignal.any([signal, timeout])
    }
    const response = pin ? await pinnedRequest(url, options, pin) : await fetch(url, options)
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

export function present(key, request, result, example) {
  const runs = histories.get(key)
  if (runs && !example) {
    const url = new URL(request.url).origin
    runs.unshift({ id: crypto.randomUUID(), method: request.method, url, name: result.status + ' · ' + url })
    runs.splice(40)
  }
  const { body, truncated } = result
  let pretty = body
  if (body && !truncated && body.length < 80000) {
    try {
      const value = JSON.parse(body)
      // Bound indentation cost for deeply nested JSON.
      let depth = 0
      for (const token of body.matchAll(/"(?:\\.|[^"\\])*"|[\[\]{}]/g)) {
        if (token[0].length === 1) {
          depth += '[{'.includes(token[0]) ? 1 : -1
          if (depth > 64) {
            return { ...result, pretty }
          }
        }
      }
      pretty = JSON.stringify(value, null, 2)
      if (pretty.length < 80000) {
        result.lines = pretty.split('\n').map(line => line.split(/("(?:\\.|[^"\\])*":?|true|false|null|-?[\d.eE+]+)/g)
          .map((text, i) => i % 2 ? [text, text.endsWith(':') ? 'key' : text.startsWith('"') ? 'string' : 'literal'] : text))
      }
    } catch {
      // Plain text and malformed JSON stay readable.
    }
  }
  return { ...result, pretty }
}

function examplesFor(origin) {
  const examples = [
    ['GET', 'Service status', 'status?region=us-east&code=200'],
    ['GET', 'List users', 'users'],
    ['POST', 'Echo JSON', 'echo'],
    ['GET', 'Unavailable service', 'status?code=503']
  ].map(([method, name, path], i) => ({
    method, name, id: 'demo' + i, url: origin + '/demo/' + path,
    headers: [['Accept', 'application/json']], format: 'JSON',
    body: method === 'POST' ? '{\n  "message": "Hello from API Exchange"\n}' : ''
  }))

  // Public examples are sent only when the user clicks Send.
  const live = [
    ['GitHub · Node.js', 'https://api.github.com/repos/nodejs/node'],
    ['NY Fed · Fed funds rate', 'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json']
  ].map(([name, url], i) => ({
    id: 'live' + i, method: 'GET', name, url,
    headers: [['Accept', 'application/json']], format: 'JSON', body: ''
  }))
  return [['Live APIs', live], ['Local examples', examples]]
}
