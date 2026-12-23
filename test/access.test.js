import { backup } from '../backup.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { hostedConfig } from '../config.js'
import { createSecurity } from '../security.js'

const owner = { username: 'Owner', password: randomUUID() }
const viewer = { username: 'Reader', password: randomUUID() }
const prod = { environment: 'Production', base: 'https://prod.example.org' }
const sample = { method: 'GET', url: prod.base + '/report', headers: [], format: 'Text',
  body: '', name: 'Report', collection: 'Finance', comment: randomUUID() }

test('roles, production access, revocation, and owner-only audit', async t => {
  const targets = new Map([[prod.base, { environment: 'Production', ip: '10.1.2.3' }]])
  const app = createSecurity(':memory:', { hosted: true, targets })
  t.after(() => app.close())
  const key = app.unlock((await app.login(owner, true)).token)
  assert.throws(() => app.team.resolve(key, { ...sample, environment: 'Production' }), { status: 403 })
  app.team.action(key, '/environment', { ...prod, previous: '' })
  assert.throws(() => app.team.resolve(key, { ...sample, environment: 'QA' }), { status: 403 })
  const { code } = app.team.action(key, '/invite', {})
  const { token, csrf } = await app.login({ ...viewer, invite: code }, false)
  const reader = app.authenticate(token, csrf, true)
  assert.throws(() => app.authenticate(token, '', true), { status: 401 })
  assert.throws(() => app.team.action(reader, '/publish', sample), { status: 403 })
  assert.throws(() => app.team.resolve(reader, { ...sample, environment: 'Production' }), { status: 403 })
  assert.throws(() => app.access.manage(reader, '/audit', {}), { status: 403 })
  const change = { username: viewer.username, role: 'Viewer', production: true }
  app.access.manage(key, '/permissions', change)
  assert.throws(() => app.unlock(token), { status: 401 })
  const session = await app.login(viewer, false)
  assert.equal(app.team.resolve(app.unlock(session.token), { ...sample, environment: 'Production' }).url, sample.url)
  app.access.manage(key, '/permissions', { ...change, role: 'Disabled' })
  assert.throws(() => app.unlock(session.token), { status: 401 })
  await assert.rejects(app.login(viewer, false), { status: 401 })
  const audit = app.access.manage(key, '/audit', {})
  assert.ok(audit.some(row => row.event.includes('Disabled')))
  for (const secret of [viewer.password, code, token, csrf]) {
    assert.ok(!JSON.stringify(audit).includes(secret))
  }
})

test('legacy history migrates, rejects missing and incorrect keys, and supports redaction', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sqlite')
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE versions(seq INTEGER PRIMARY KEY, id TEXT, version INTEGER, author TEXT, time INTEGER, comment TEXT, snapshot TEXT, archived INTEGER, UNIQUE(id, version))')
  db.prepare("INSERT INTO versions VALUES(1,'test',1,'Owner',1,?,?,0)").run(sample.comment, JSON.stringify(sample))
  db.close()
  const app = createSecurity(file)
  try {
    const key = app.unlock((await app.login(owner, true)).token)
    assert.equal(app.team.read('test').name, 'Report')
    assert.ok(!readFileSync(file).includes(sample.comment))
    assert.throws(() => createSecurity(file, { keyPath: join(dir, 'absent') }))
    const wrong = join(dir, 'wrong')
    writeFileSync(wrong, randomBytes(32))
    assert.throws(() => createSecurity(file, { keyPath: wrong }))
    app.team.action(key, '/redact', { id: 'test', version: 1 })
    const history = app.team.action(key, '/versions', { id: 'test' })
    assert.ok(history.every(row => row.item.name === 'Redacted' && row.archived))
  } finally {
    app.close()
  }
})

test('hosted configuration requires explicit HTTPS origins, environment and pinned targets', () => {
  const env = { PORT: '3010', PUBLIC_ORIGIN: 'https://team.example.org',
    WORKSPACE_KEY_FILE: join(tmpdir(), 'example.key'),
    API_TARGETS: JSON.stringify([{ environment: 'QA', origin: 'https://qa.example.org', ip: '192.0.2.10' }]) }
  assert.equal(hostedConfig(env).targets.get('https://qa.example.org').ip, '192.0.2.10')
  for (const key of Object.keys(env)) {
    assert.throws(() => hostedConfig({ ...env, [key]: '' }))
  }
  assert.throws(() => hostedConfig({ ...env, PUBLIC_ORIGIN: 'http://team.example.org' }))
})

test('a verified backup restores shared history and private records with the original key', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'restore-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.sqlite')
  const app = createSecurity(file)
  let restored
  try {
    const key = app.unlock((await app.login(owner, true)).token)
    const privateId = app.save(key, sample)
    const { id } = app.team.action(key, '/publish', sample)
    const copy = backup(file, join(dir, 'copies'))
    restored = createSecurity(copy, { keyPath: file + '.key' })
    const session = restored.unlock((await restored.login(owner, false)).token)
    assert.equal(restored.read(session, privateId).name, sample.name)
    assert.equal(restored.team.action(session, '/versions', { id })[0].comment, sample.comment)
  } finally {
    restored?.close()
    app.close()
  }
})

test('public website drafts need no environment in either mode', async t => {
  const local = createSecurity(':memory:')
  const hosted = createSecurity(':memory:', { hosted: true, targets: new Map() })
  t.after(() => {
    local.close()
    hosted.close()
  })
  const localKey = local.unlock((await local.login(owner, true)).token)
  const hostedKey = hosted.unlock((await hosted.login(owner, true)).token)
  for (const url of ['http://www.cnn.com/', 'https://www.cnn.com/news']) {
    const data = { url, headers: [] }
    assert.equal(local.team.resolve(localKey, data).url, url)
    assert.equal(hosted.team.resolve(hostedKey, data).url, url)
  }
})
