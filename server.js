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

export function createApp(filename = ':memory:') {
  const library = createSecurity(filename)
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    const host = '127.0.0.1:' + req.socket.localPort
    // A webpage on another origin must never use this local client as its proxy.
    if (req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//')) {
      return json(res, 403, { error: 'Use http://' + host })
    }
    try {
      const url = new URL(req.url, 'http://' + host)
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
      if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json' ||
          req.headers['x-exchange-client'] !== 'local') {
        return json(res, 403, { error: 'Only the local workspace may send requests.' })
      }
      const token = req.headers['x-session']
      if (path === '/logout') {
        library.logout(token)
        return json(res, 200, {})
      }
      const data = JSON.parse(await readBody(req))
      if (path === '/login' || path === '/setup') {
        if (path === '/setup' && 'repeat' in data && data.password !== data.repeat) {
          throw Error('The two passwords do not match.')
        }
        return json(res, 200, await library.login(data, path === '/setup'))
      }
      const key = library.unlock(token, path !== '/changes')
      if (path === '/changes') {
        const revision = library.team.revision()
        if (revision === data.revision) {
          return json(res, 200, { revision })
        }
        return json(res, 200, workspaceView(library, key, 'http://' + host, '/refresh', {}))
      }
      if (['/publish','/versions','/activity','/invite','/credentials','/environment'].includes(path)) {
        return json(res, 200, library.team.action(key, path, data))
      }
      if (['/workspace', '/select', '/store', '/discard', '/refresh', '/clear'].includes(path)) {
        return json(res, 200, workspaceView(library, key, 'http://' + host, path, data))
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
      const resolved = library.team.resolve(key, data, 'http://' + host)
      const request = path === '/send' ? prepare(resolved) : resolved
      const started = performance.now()
      let result
      try {
        result = await sendRequest(request, controller.signal)
      } finally {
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
  const port = Number(process.env.PORT ?? 3010)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('PORT must be an integer from 1 to 65535')
  }
  const dir = join(homedir(), '.api-exchange')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  createApp(join(dir, 'workspace.sqlite')).listen(port, '127.0.0.1', () => console.log('API Exchange · http://127.0.0.1:' + port))
}
