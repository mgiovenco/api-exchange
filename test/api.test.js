import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createApp } from '../server.js'
import { maxBytes, loginPage, prepare, workspaceView, present } from '../api.js'

async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}

async function setup(t) {
  const origin = await listen(t, createApp())
  const headers = { origin, 'Content-Type': 'application/json', 'X-Exchange-Client': 'local' }
  const setup = await fetch(origin + '/setup', {
    method: 'POST', headers, body: JSON.stringify({ username: 'test', password: crypto.randomUUID() })
  })
  const { csrf } = await setup.json()
  const cookie = setup.headers.get('set-cookie').split(';')[0]
  async function send(fields, overrides) {
    const response = await fetch(origin + '/exchange', {
      method: 'POST',
      headers: { ...headers, cookie, 'X-CSRF': csrf, ...overrides },
      body: JSON.stringify({ method: 'GET', headers: [], body: '', ...fields })
    })
    return { code: response.status, data: await response.json() }
  }
  return { origin, send }
}

test('only workspace assets are served', async t => {
  const { origin } = await setup(t)
  assert.equal((await fetch(origin)).status, 200)
  assert.equal((await fetch(origin + '/server.js')).status, 404)
})

test('a foreign page or missing client header cannot dispatch a request', async t => {
  const { send } = await setup(t)
  assert.equal((await send({}, {origin: 'https://other.example'})).code, 403)
  assert.equal((await send({}, {'X-Exchange-Client': ''})).code, 403)
})

test('only supported methods, URLs and transport headers are accepted', async t => {
  const { origin, send } = await setup(t)
  for (const invalid of [
    { method: 'UNKNOWN' }, { url: 'file:///example' }, { body: 'GET body' },
    { url: 'https://user:pass@example.org' }, { headers: [['Host', 'other']] }
  ]) {
    assert.equal((await send({url: origin,...invalid})).code, 400)
  }
})

test('echo preserves duplicate parameters, body and HTTP method', async t => {
  const { send } = await setup(t)
  const origin = await listen(t, createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) {
      body += chunk
    }
    const query = [...new URL(req.url, origin).searchParams]
    res.end(JSON.stringify({ method: req.method, query, body: JSON.parse(body) }))
  }))
  for (const method of ['POST','PUT','PATCH','DELETE','OPTIONS']) {
    const { data } = await send({
      method, url: origin+'/echo?a=1&a=2',
      headers: [['Content-Type','application/json']], body: '{"ok":true}'
    })
    assert.deepEqual(JSON.parse(data.body), {method, query:[['a','1'],['a','2']], body:{ok:true}})
  }
})

test('upstream errors and HEAD are valid responses', async t => {
  const { send } = await setup(t)
  const url = await listen(t, createServer((req, res) => {
    res.writeHead(503)
    res.end('Unavailable')
  }))
  const { code, data } = await send({url})
  assert.equal(code, 200)
  assert.equal(data.status, 503)
  assert.equal((await send({url,method:'HEAD'})).data.size, 0)
})

test('forwards explicit headers and returns redirects without following them', async t => {
  const { send } = await setup(t)
  const url = await listen(t, createServer((req,res)=>{
    res.writeHead(302, {Location: '/elsewhere'})
    res.end(req.headers['x-example'])
  }))
  const {data} = await send({url,headers:[['X-Example','demo']]})
  assert.equal(data.status,302)
  assert.equal(data.body,'demo')
})

test('limits both directions', async t => {
  const { send } = await setup(t)
  const url = await listen(t, createServer((req,res)=>res.end('a'.repeat(maxBytes+100))))
  const {data} = await send({url})
  assert.equal(data.truncated,true)
  assert.equal(data.body.length,maxBytes)
  assert.equal((await send({url,method:'POST',body:'b'.repeat(maxBytes)})).code,413)
})

const origin = 'https://example.com'
const draft = {
  url: origin + '/users', method: 'POST', name: 'Example', headers: [],
  format: 'JSON', body: '{}', token: 'fixture', tokenOrigin: origin, clientId: 'demo'
}

test('login and setup pages omit workspace controls', () => {
  assert.match(loginPage(false), /action="\/setup"/)
  assert.match(loginPage(true), /action="\/login"/)
  assert.doesNotMatch(loginPage(true), /id="workspace"/)
})

test('prepare adds auth and media type and checks the destination', () => {
  const request = prepare(draft)
  const headers = new Headers(request.headers)
  assert.equal(headers.get('authorization'), 'Bearer fixture')
  assert.equal(headers.get('x-client-id'), 'demo')
  assert.equal(headers.get('content-type'), 'application/json')
  assert.throws(() => prepare({ ...draft, tokenOrigin: null }))
  assert.throws(() => prepare({ ...draft, body: '{' }))
  assert.equal(prepare({ ...draft, method: 'GET' }).body, '')
})

test('saved token is opt-in and library labels are escaped', () => {
  let saved
  const library = {
    list: () => [saved],
    save(key, item) {
      saved = { ...item, id: 'one' }
      return saved.id
    },
    read: () => saved
  }
  const result = workspaceView(library, {}, '/store', { ...draft, name: '<sample>' })
  assert.equal(result.item.token, undefined)
  assert.match(result.entries, /&lt;sample&gt;/)
  assert.equal(workspaceView(library, {}, '/store', { ...draft, keepToken: true }).item.token, 'fixture')
})

test('pretty view preserves the original response', () => {
  const result = present({}, draft, { body: '{"value":1}' })
  assert.equal(result.body, '{"value":1}')
  assert.equal(result.lines.length, 3)
})

test('a session requires both the cookie and matching CSRF proof', async t => {
  const { send, origin } = await setup(t)
  const request = { url: origin }
  assert.equal((await send(request, { cookie: '' })).code, 401)
  assert.equal((await send(request, { 'X-CSRF': '' })).code, 401)
})

test('workspace starts blank without any built-in requests', () => {
  const result = workspaceView({ list: () => [] }, {}, '/workspace', {})
  assert.deepEqual(result.item, {})
  assert.equal(result.entries, '')
})
