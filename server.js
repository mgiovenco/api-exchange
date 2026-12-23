import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { exchange } from './exchange.js'

const assets = new Map()
for (const [name, type] of Object.entries({
  'index.html': 'text/html', 'style.css': 'text/css', 'app.js': 'text/javascript'
})) {
  const bytes = readFileSync(new URL('./public/' + name, import.meta.url))
  assets.set(name === 'index.html' ? '/' : '/' + name, { type, bytes })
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

export function createApp() {
  return createServer(async (req, res) => {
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
      if (req.method !== 'POST' || url.pathname !== '/exchange') {
        return json(res, 404, { error: 'Not found' })
      }
      if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json' ||
          req.headers['x-exchange-client'] !== 'local') {
        return json(res, 403, { error: 'Only the local workspace may send requests.' })
      }
      const controller = new AbortController()
      res.on('close', () => controller.abort())
      const data = JSON.parse(await readBody(req))
      const result = await exchange(data, controller.signal)
      json(res, 200, result)
    } catch (error) {
      const status = error instanceof RangeError ? 413 : error.status || 400
      const message = error instanceof SyntaxError ? 'Invalid JSON' : error.message
      json(res, status, { error: message })
    }
  })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3010)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('PORT must be an integer from 1 to 65535')
  }
  createApp().listen(port, '127.0.0.1', () => console.log('API Exchange · http://127.0.0.1:' + port))
}
