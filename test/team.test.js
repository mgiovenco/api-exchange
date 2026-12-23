import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createSecurity } from '../security.js'

const sample = {
  name: 'List accounts', collection: 'Bank / Accounts', method: 'GET',
  url: '{{baseUrl}}/accounts', format: 'JSON', body: '',
  headers: [['Authorization', 'Bearer {{accessToken}}']]
}

async function setup(t, file = ':memory:') {
  const app = createSecurity(file)
  if (file === ':memory:') {
    t.after(() => app.close())
  }
  const owner = app.unlock((await app.login({ username: 'Owner', password: randomUUID() }, true)).token)
  const { code } = app.team.action(owner, '/invite', {})
  const account = { username: 'Editor', password: randomUUID() }
  await app.login({ ...account, invite: code }, false)
  app.access.manage(owner, '/permissions', { username: 'Editor', role: 'Editor', production: false })
  const editor = app.unlock((await app.login(account, false)).token)
  return { app, owner, editor, code, account, team: app.team }
}

test('invitations are single use and personal requests stay private', async t => {
  const { app, owner, editor, code, team } = await setup(t)
  await assert.rejects(app.login({ username: 'Another', password: randomUUID(), invite: code }, false))
  assert.throws(() => team.action(editor, '/invite', {}), { status: 403 })
  assert.throws(() => team.action(editor, '/environment', { environment: 'QA' }), { status: 403 })
  const id = app.save(owner, { ...sample, url: 'https://example.org' })
  assert.deepEqual(app.list(editor), [])
  assert.throws(() => app.read(editor, id), { status: 404 })
  app.remove(editor, id)
  assert.equal(app.read(owner, id).name, sample.name)
})

test('concurrent changes, archive, and restore keep previous snapshots', async t => {
  const { team, owner, editor } = await setup(t)
  const { id } = team.action(owner, '/publish', sample)
  const draft = team.read(id)
  assert.equal(team.groups()[0][0], sample.collection)
  team.action(editor, '/publish', { ...draft, name: 'New name', comment: 'Rename' })
  assert.throws(() => team.action(owner, '/publish', draft), { status: 409 })
  team.action(owner, '/publish', { id, version: 2, archive: true })
  assert.deepEqual(team.groups(), [])
  team.action(editor, '/publish', { id, version: 3, restore: 1 })
  const history = team.action(owner, '/versions', { id })
  assert.equal(history.length, 4)
  assert.equal(history[1].archived, 1)
  assert.equal(history[2].author, 'Editor')
  assert.equal(history[2].comment, 'Rename')
  assert.equal(team.read(id).name, sample.name)
})

test('credentials are personal, encrypted and bound to the environment', async t => {
  const { team, owner, editor } = await setup(t)
  const env = { environment: 'QA', base: 'https://example.org/api' }
  team.action(owner, '/environment', { ...env, previous: '' })
  const accessToken = randomUUID()
  team.action(editor, '/credentials', { ...env, accessToken })
  const data = { ...sample, ...env }
  const sent = team.resolve(editor, data)
  assert.equal(sent.url, env.base + '/accounts')
  assert.equal(sent.headers[0][1], 'Bearer ' + accessToken)
  assert.throws(() => team.resolve(owner, data))
  assert.throws(() => team.resolve(editor, { ...data, url: 'https://different.example/' }))
  assert.throws(() => team.action(editor, '/publish', { ...sample, headers: sent.headers }))
  assert.throws(() => team.action(editor, '/publish', { ...sample, documentation: accessToken }))
  assert.throws(() => team.action(editor, '/publish', { ...sample, token: accessToken }))
  assert.ok(!JSON.stringify(team.settings(editor)).includes(accessToken))
  team.action(owner, '/environment', { ...env, previous: env.base, base: 'https://next.example' })
  assert.throws(() => team.resolve(editor, data))
})

test('versions and execution metadata survive restart without recording payloads', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'team-'))
  const file = join(dir, 'test.sqlite')
  const { team, editor, account, owner, app } = await setup(t, file)
  const { id } = team.action(owner, '/publish', sample)
  const secret = randomUUID()
  const env = { environment: 'QA', base: 'https://example.org' }
  team.action(owner, '/environment', { ...env, previous: '' })
  team.action(editor, '/credentials', { ...env, accessToken: secret })
  team.record(editor, { sharedId: id, sharedVersion: 1, environment: 'QA' },
    { method: 'GET', headers: [['Authorization', secret]], body: secret }, 200, 31)
  app.close()
  const reopened = createSecurity(file)
  t.after(() => {
    reopened.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const key = reopened.unlock((await reopened.login(account, false)).token)
  const [event] = reopened.team.action(key, '/activity', { runs: true })
  assert.equal(event.author, 'Editor')
  assert.equal(event.status, '200')
  assert.equal(event.name, sample.name)
  assert.equal(reopened.team.read(id).version, 1)
  assert.ok(!readFileSync(file).includes(secret))
})

test('upgrading an owner-only database preserves encrypted requests without sharing them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'upgrade-'))
  const file = join(dir, 'test.sqlite')
  const account = { username: 'Owner', password: randomUUID() }
  let app = createSecurity(file)
  try {
    const key = app.unlock((await app.login(account, true)).token)
    const id = app.save(key, { ...sample, url: 'https://example.org' })
    app.close()
    const legacy = new DatabaseSync(file)
    legacy.exec('ALTER TABLE requests DROP COLUMN username')
    legacy.close()
    app = createSecurity(file)
    const owner = app.unlock((await app.login(account, false)).token)
    assert.equal(app.read(owner, id).name, sample.name)
    assert.deepEqual(app.team.groups(), [])
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
