import { hostedConfig } from './config.js'
import { loginPage, workspaceView, prepare, sendRequest, present } from './api.js'
import { createSecurity } from './security.js'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const assets = new Map()
for (const [name, type] of Object.entries({
  'favicon.svg': 'image/svg+xml', 'style.css': 'text/css', 'ui.js': 'text/javascript'
})) {
  const bytes = readFileSync(new URL('./public/' + name, import.meta.url))
  assets.set('/' + name, { type, bytes })
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1024 * 1024) {
      throw new RangeError('Request exceeds 1 MiB')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString()
}

// A local sample API lets you exercise the client without an internet connection.
async function demo(req, res, url) {
  const path = url.pathname.slice(6)
  res.setHeader('X-Source', 'API Exchange demo')
  if (path === 'status') {
    const code = Number(url.searchParams.get('code'))
    const status = [200, 404, 503].includes(code) ? code : 200
    return json(res, status, {
      service: 'exchange-api',
      status: status === 200 ? 'operational' : 'unavailable',
      region: url.searchParams.get('region') || 'local',
      version: '1.0.0',
      checks: { database: 'connected', cache: 'ready' },
      timestamp: new Date().toISOString()
    })
  }
  if (path === 'users') {
    return json(res, 200, [{ id: 1, name: 'Alex', role: 'editor' }, { id: 2, name: 'Sam', role: 'reader' }])
  }
  if (path === 'echo') {
    let body = await readBody(req)
    if (body && req.headers['content-type']?.includes('application/json')) {
      body = JSON.parse(body)
    }
    return json(res, 200, { method: req.method, query: [...url.searchParams], body })
  }
  return json(res, 404, { error: 'Unknown sample endpoint' })
}

export function createApp(filename = ':memory:', options = {}) {
  const library = createSecurity(filename, options)
  if (options.hosted && !library.initialized()) {
    library.close()
    throw Error('Create the owner locally before starting hosted mode.')
  }
  const active = new WeakMap()
  let total = 0
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'none'")
    res.setHeader('Referrer-Policy', 'no-referrer')
    const local = 'http://127.0.0.1:' + req.socket.localPort
    const origin = options.origin || local
    const host = new URL(origin).host
    const internalDemo = req.headers.host === new URL(local).host && req.url.startsWith('/demo/')
    if (options.hosted) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    }
    // A webpage on another origin must never use this local client as its proxy.
    if ((req.headers.host !== host && !internalDemo) || !req.url.startsWith('/') || req.url.startsWith('//')) {
      return json(res, 403, { error: 'Unexpected host' })
    }
    try {
      const url = new URL(req.url, origin)
      if (internalDemo && !url.pathname.startsWith('/demo/')) {
        return json(res, 403, { error: 'Unexpected path' })
      }
      const asset = assets.get(url.pathname)
      if (asset && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' })
        return res.end(asset.bytes)
      }
      if (url.pathname.startsWith('/demo/')) {
        return await demo(req, res, url)
      }
      const path = url.pathname
      if (path === '/' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        return res.end(loginPage(library.initialized()))
      }
      if (path === '/account' && req.method === 'GET') {
        return json(res, 200, { initialized: library.initialized() })
      }
      if (req.method !== 'POST') {
        return json(res, 404, { error: 'Not found' })
      }
      if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json' ||
          req.headers['x-exchange-client'] !== 'local') {
        return json(res, 403, { error: 'Only the local workspace may send requests.' })
      }
      const cookie = options.hosted ? '__Host-exchange' : 'exchange_' + req.socket.localPort
      const token = (req.headers.cookie || '').split(/; */).find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1)
      function setSession(value) {
        const flags = '; Path=/; HttpOnly; SameSite=Strict' + (options.hosted ? '; Secure' : '')
        res.setHeader('Set-Cookie', cookie + '=' + value + flags + (value ? '' : '; Max-Age=0'))
      }
      const data = JSON.parse(await readBody(req))
      if (path === '/login' || path === '/setup') {
        if (path === '/setup' && 'repeat' in data && data.password !== data.repeat) {
          throw Error('The two passwords do not match.')
        }
        const session = await library.login(data, path === '/setup')
        library.logout(token)
        setSession(session.token)
        return json(res, 200, { csrf: session.csrf })
      }
      const key = library.authenticate(token, req.headers['x-csrf'], path !== '/changes')
      if (path === '/logout') {
        library.signOut(token)
        setSession('')
        return json(res, 200, {})
      }
      if (['/members','/permissions','/audit','/cancel-invites'].includes(path)) {
        return json(res, 200, library.access.manage(key, path, data))
      }
      if (path === '/changes') {
        const revision = library.team.revision()
        if (revision === data.revision) {
          return json(res, 200, { revision })
        }
        return json(res, 200, workspaceView(library, key, origin, '/refresh', {}))
      }
      if (['/publish','/redact','/versions','/activity','/invite','/credentials','/environment'].includes(path)) {
        return json(res, 200, library.team.action(key, path, data))
      }
      if (['/workspace', '/select', '/store', '/discard', '/refresh', '/clear'].includes(path)) {
        return json(res, 200, workspaceView(library, key, origin, path, data))
      }
      if (path === '/library') {
        return json(res, 200, library.list(key))
      }
      if (path === '/open') {
        return json(res, 200, library.read(key, data.id))
      }
      if (path === '/import') {
        library.importAll(key, data)
        return json(res, 200, {})
      }
      if (path === '/save') {
        return json(res, 200, { id: library.save(key, data) })
      }
      if (path === '/delete') {
        library.remove(key, data.id)
        return json(res, 200, {})
      }
      if (path !== '/exchange' && path !== '/send') {
        return json(res, 404, { error: 'Not found' })
      }
      const controller = new AbortController()
      res.on('close', () => controller.abort())
      let resolved
      try {
        resolved = library.team.resolve(key, data, origin)
      } catch (error) {
        if (error.status === 403) {
          library.denied(key)
        }
        throw error
      }
      const request = path === '/send' ? prepare(resolved) : resolved
      const target = new URL(request.url)
      const demoRequest = target.origin === origin && target.pathname.startsWith('/demo/')
      const pin = options.targets?.get(target.origin)
      if (options.hosted && !demoRequest && !pin) {
        return json(res, 403, { error: 'Unapproved destination' })
      }
      const count = active.get(key) || 0
      if (count >= 4 || total >= 32) {
        return json(res, 429, { error: 'Too many active requests.' })
      }
      const started = performance.now()
      active.set(key, count + 1)
      total++
      let result
      try {
        const outgoing = demoRequest ? { ...request, url: local + target.pathname + target.search } : request
        result = await sendRequest(outgoing, controller.signal, pin)
      } finally {
        total--
        active.set(key, active.get(key) - 1)
        library.team.record(key, data, request, result?.status || (controller.signal.aborted ? 'Canceled' : 'Failed'),
          performance.now() - started)
      }
      json(res, 200, path === '/send' ? present(key, request, result, data.example) : result)
    } catch (error) {
      const status = error instanceof RangeError ? 413 : error.status || 400
      const message = error instanceof SyntaxError ? 'Invalid JSON' : error.message
      json(res, status, { error: message })
    }
  })
  server.on('close', () => library.close())
  return server
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = process.argv.includes('--hosted') ? hostedConfig(process.env) : {}
  if (!options.hosted && (process.env.PUBLIC_ORIGIN || process.env.WORKSPACE_KEY_FILE || process.env.API_TARGETS)) {
    throw Error('Hosted settings detected. Use npm run hosted.')
  }
  const port = Number(process.env.PORT ?? 3010)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('PORT must be an integer from 1 to 65535')
  }
  const dir = join(homedir(), '.api-exchange')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  createApp(join(dir, 'workspace.sqlite'), options).listen(port, '127.0.0.1', () => console.log('API Exchange · ' + (options.origin || 'http://127.0.0.1:' + port)))
}
