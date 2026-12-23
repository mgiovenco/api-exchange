import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createApp } from '../server.js'

async function start(file) {
  const server = createApp(file).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const tokens = new Map()
  return {
    async post(path, data, token = '') {
      const response = await fetch(origin + path, {
        method: 'POST',
        headers: { origin, 'X-Exchange-Client': 'local', Cookie: tokens.get(token) || '', 'X-CSRF': token, 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
      const result = await response.json()
      if (result.csrf) {
        const cookie = response.headers.get('set-cookie')
        assert.match(cookie, /HttpOnly; SameSite=Strict/)
        assert.equal(result.token, undefined)
        tokens.set(result.csrf, cookie.split(';')[0])
        result.token = result.csrf
      }
      return { status: response.status, result }
    },
    async close() {
      if (!server.listening) {
        return
      }
      server.close()
      await once(server, 'close')
    }
  }
}

test('account setup, access control, encryption, restart and sign-out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'api-exchange-'))
  const file = join(dir, 'test.sqlite')
  const owner = { username: 'test', password: randomUUID() }
  const request = {
    name: randomUUID(), method: 'POST', url: 'https://example.org/?q=' + randomUUID(),
    headers: [['X-API-Key', randomUUID()]], clientId: randomUUID(), token: randomUUID(),
    body: randomUUID(), format: 'Text'
  }
  let app = await start(file)
  try {
    for (const path of ['/library','/exchange','/save','/delete','/open','/import']) {
      assert.equal((await app.post(path, {})).status, 401)
    }
    const { token } = (await app.post('/setup', owner)).result
    assert.ok(token)
    assert.equal((await app.post('/setup', owner)).status, 409)
    const { id } = (await app.post('/save', request, token)).result
    assert.ok(id)
    await app.close()
    const bytes = readFileSync(file)
    for (const secret of [owner.password, token, request.name, request.clientId, request.token,
      request.body, request.url, request.headers[0][1]]) {
      assert.equal(bytes.includes(secret), false)
    }
    app = await start(file)
    assert.equal((await app.post('/library', {}, token)).status, 401)
    assert.equal((await app.post('/login', { ...owner, password: randomUUID() })).status, 401)
    const session = (await app.post('/login', owner)).result.token
    assert.deepEqual((await app.post('/library', {}, session)).result, [
      { id, method: request.method, name: request.name, url: 'https://example.org' }
    ])
    assert.deepEqual((await app.post('/open', {id}, session)).result, { ...request, id })
    await app.post('/save', { ...request, id, name: 'Changed' }, session)
    assert.equal((await app.post('/open', {id}, session)).result.name, 'Changed')
    await app.post('/delete', {id}, session)
    assert.equal((await app.post('/open', {id}, session)).status, 404)
    assert.equal((await app.post('/import', [request, {}], session)).status, 400)
    assert.deepEqual((await app.post('/library', {}, session)).result, [])
    await app.post('/logout', {}, session)
    assert.equal((await app.post('/library', {}, session)).status, 401)
  } finally {
    if (app) {
      await app.close()
    }
    rmSync(dir, { recursive: true, force: true })
  }
})
