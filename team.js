import { digest, sharedHistory } from './access.js'
import { randomUUID } from 'node:crypto'

const environments = ['Development', 'QA', 'UAT', 'Production']
const sensitive = /authorization|cookie|token|key|secret|pass|client.?id|credential|signature/i
const variable = /^\{\{(accessToken|clientId|apiKey|password)\}\}$/

function check(ok, message, status = 400) {
  if (!ok) {
    throw Object.assign(Error(message), { status })
  }
}

function text(value, limit = 200) {
  check(typeof value === 'string' && value.length <= limit, 'Invalid or oversized text field.')
  return value.trim()
}

// Include only fields intended for publication. Personal auth is resolved at send time.
function definition(data) {
  const name = text(data.name)
  const collection = text(data.collection)
  const url = text(data.url, 8192)
  const target = new URL(url.replace(/^\{\{baseUrl\}\}(?=\/|$)/, 'https://example.org'))
  check(name && collection && ['http:', 'https:'].includes(target.protocol) &&
    !target.username && !target.password, 'Enter a name, collection and HTTP(S) URL.')
  check(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(data.method) &&
    ['Text','JSON'].includes(data.format) && typeof data.body === 'string', 'Invalid request.')
  check(!data.token && !data.clientId, 'Clear personal Auth fields before publishing. Use header placeholders.')
  const headers = data.headers.map(pair => {
    const key = text(pair[0])
    const value = text(pair[1], 8192)
    const slot = value.replace(/^Bearer /i, '')
    check(!sensitive.test(key) || variable.test(slot), 'Use a credential placeholder for ' + key)
    return [key, value]
  })
  new Headers(headers)
  const body = ['GET','HEAD'].includes(data.method) ? '' : data.body
  check(![...target.searchParams.keys()].some(k => sensitive.test(k)) &&
    !/["']?(password|secret|api[_-]?key|access[_-]?token|client[_-]?secret|authorization)["']?\s*[:=]/i.test(body),
    'Remove credentials from query parameters and body before sharing.')
  return { collection, name, method: data.method, url, headers, format: data.format, body,
    documentation: text(data.documentation || '', 8000) }
}

export function createTeam(db, user, admin, seal, open, access, filename, options) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS versions (
      seq INTEGER PRIMARY KEY, id TEXT, version INTEGER, author TEXT, time INTEGER,
      comment TEXT, snapshot TEXT, archived INTEGER, UNIQUE(id, version)
    );
    CREATE TABLE IF NOT EXISTS environments (name TEXT PRIMARY KEY, base TEXT);
    CREATE TABLE IF NOT EXISTS credentials (
      username TEXT, environment TEXT, encrypted BLOB, PRIMARY KEY(username, environment)
    );
    CREATE TABLE IF NOT EXISTS executions (
      seq INTEGER PRIMARY KEY, author TEXT, time INTEGER, name TEXT, method TEXT,
      environment TEXT, status TEXT, duration INTEGER, version INTEGER
    );
  `)
  const { encode, decode } = sharedHistory(db, filename, seal, open, options.keyPath)
  function revision() {
    return db.prepare('SELECT max(seq) AS seq FROM versions').get().seq || 0
  }
  const latest = id => decode(db.prepare('SELECT * FROM versions WHERE id = ? ORDER BY version DESC LIMIT 1').get(id))
  const base = name => db.prepare('SELECT base FROM environments WHERE name = ?').get(name)?.base || ''
  const secretId = (key, env) => 'credentials:' + user(key) + ':' + env

  function settings(key) {
    return { username: user(key), ...access.rights(user(key)), admin: admin(key), environments: environments.map(name => ({
      name, base: base(name), configured: Boolean(db.prepare(
        'SELECT 1 FROM credentials WHERE username = ? AND environment = ?').get(user(key), name))
    })) }
  }

  function groups() {
    const rows = db.prepare(`SELECT id, version, snapshot FROM versions WHERE archived = 0 AND
      seq IN (SELECT max(seq) FROM versions GROUP BY id) ORDER BY seq DESC`).all()
    const collections = new Map()
    for (const row of rows) {
      const { collection, name, method, url } = JSON.parse(decode(row).snapshot)
      if (!collections.has(collection)) {
        collections.set(collection, [])
      }
      collections.get(collection).push({ id: row.id, version: row.version, name, method, url, shared: true })
    }
    return [...collections].sort(([a], [b]) => a.localeCompare(b))
  }

  function read(id) {
    const row = latest(id)
    check(row, 'Shared request missing.', 404)
    return { ...JSON.parse(row.snapshot), id, version: row.version, shared: true, archived: !!row.archived }
  }

  function publish(key, data) {
    const id = data.id || randomUUID()
    const previous = latest(id)
    check(!data.id || previous, 'Request missing.', 404)
    const version = previous?.version || 0
    check(version === (data.version || 0), 'A teammate saved a newer version. Compare your edits before saving.', 409)
    let snapshot
    let comment = text(data.comment || '', 500)
    if (data.restore) {
      const old = decode(db.prepare('SELECT * FROM versions WHERE id = ? AND version = ?').get(id, data.restore))
      check(old, 'Version missing.')
      snapshot = old.snapshot
      comment = 'Restored v' + data.restore
    } else if (data.archive && previous) {
      snapshot = previous.snapshot
      comment = 'Archived'
    } else {
      snapshot = JSON.stringify(definition(data))
    }
    // Catch accidental pastes of this user's configured secrets into shared fields.
    const records = db.prepare('SELECT * FROM credentials WHERE username = ?').all(user(key))
    for (const record of records) {
      const { base, ...values } = open(key, secretId(key, record.environment), record.encrypted)
      for (const value of Object.values(values)) {
        if (value.length >= 6 && (snapshot.includes(JSON.stringify(value).slice(1, -1)) || comment.includes(value))) {
          throw Error('Remove personal credential values before sharing.')
        }
      }
    }
    // Append only. The unique (id, version) also guards concurrent inserts.
    db.prepare('INSERT INTO versions VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)').run(
      id, version + 1, user(key), Date.now(), '', encode(id, version + 1, snapshot, comment), data.archive ? 1 : 0)
    return { id }
  }

  function action(key, path, data) {
    if (path === '/publish') {
      check(['Admin','Editor'].includes(access.rights(user(key)).role), 'Editor access required.', 403)
      const result = publish(key, data)
      access.log(user(key), data.archive ? 'Archived' : data.restore ? 'Restored' : 'Published', result.id)
      return result
    }
    if (path === '/redact') {
      check(admin(key), 'Owner only.', 403)
      const current = latest(data.id)
      check(current && current.version === data.version, 'Refresh versions before redacting.', 409)
      const removed = JSON.stringify({ collection: 'Removed', name: 'Redacted', method: 'GET',
        url: 'https://example.invalid/', headers: [], body: '', format: 'Text', documentation: '' })
      const rows = db.prepare('SELECT seq, version FROM versions WHERE id = ?').all(data.id)
      db.exec('BEGIN IMMEDIATE')
      try {
        const replace = db.prepare("UPDATE versions SET snapshot=?, comment='', archived=1 WHERE seq=?")
        for (const row of rows) {
          replace.run(encode(data.id, row.version, removed, 'Redacted'), row.seq)
        }
        db.prepare('INSERT INTO versions VALUES (NULL, ?, ?, ?, ?, ?, ?, 1)').run(
          data.id, current.version + 1, user(key), Date.now(), '',
          encode(data.id, current.version + 1, removed, 'History redacted'))
        access.log(user(key), 'Redacted request history', data.id)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return {}
    }
    if (path === '/versions') {
      return db.prepare('SELECT * FROM versions WHERE id = ? ORDER BY version DESC').all(data.id)
        .map(decode).map(({ snapshot, ...row }) => ({ ...row, item: JSON.parse(snapshot) }))
    }
    if (path === '/activity') {
      const offset = Math.max(0, Number(data.offset) || 0)
      if (data.runs) {
        return db.prepare('SELECT * FROM executions ORDER BY seq DESC LIMIT 51 OFFSET ?').all(offset)
      }
      return db.prepare('SELECT * FROM versions ORDER BY seq DESC LIMIT 51 OFFSET ?').all(offset)
        .map(decode).map(({ snapshot, ...row }) => ({ ...row, name: JSON.parse(snapshot).name }))
    }
    if (path === '/invite') {
      check(admin(key), 'Owner only.', 403)
      const code = randomUUID()
      db.prepare('INSERT INTO invites VALUES (?, ?)').run(digest(code), Date.now() + 86400000)
      access.log(user(key), 'Created invitation')
      return { code }
    }
    const env = data.environment
    check(environments.includes(env), 'Select an environment.')
    if (path === '/environment') {
      check(admin(key), 'Owner only.', 403)
      const url = new URL(data.base)
      check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
        'Enter an HTTPS base URL without credentials, query or fragment.')
      if (options.hosted) {
        check(options.targets.get(url.origin)?.environment === env, 'Origin not approved for this environment.', 403)
      }
      const value = url.href.replace(/\/$/, '')
      check(base(env) === data.previous, 'Environment changed. Refresh first.', 409)
      db.prepare('INSERT OR REPLACE INTO environments VALUES (?, ?)').run(env, value)
      access.log(user(key), 'Changed environment', env)
    } else if (path === '/credentials') {
      check(base(env) && base(env) === data.base, 'Configure or refresh the environment first.')
      const values = { base: data.base }
      for (const field of ['accessToken','apiKey','clientId','password']) {
        values[field] = text(data[field] || '', 8192)
      }
      access.log(user(key), data.clear ? 'Cleared credentials' : 'Replaced credentials', env)
      if (data.clear) {
        db.prepare('DELETE FROM credentials WHERE username = ? AND environment = ?').run(user(key), env)
      } else {
        db.prepare('INSERT OR REPLACE INTO credentials VALUES (?, ?, ?)').run(
          user(key), env, seal(key, secretId(key, env), values))
      }
    }
    return settings(key)
  }

  function resolve(key, data, origin) {
    const env = data.environment || environments[0]
    check(data.environment === undefined || environments.includes(data.environment), 'Unknown environment.')
    const root = base(env)
    const template = data.url.startsWith('{{baseUrl}}')
    if (template) {
      check(root && root === data.base, 'Configure or refresh the selected environment before sending.')
      check(/^\{\{baseUrl\}\}(\/|$)/.test(data.url), 'Use {{baseUrl}}/path.')
    }
    const url = new URL(template ? root + data.url.slice(11) : data.url)
    check(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password,
      'Use an HTTP(S) URL without embedded credentials.')
    const demo = url.origin === origin && url.pathname.startsWith('/demo/')
    const approved = environments.filter(name => base(name) && new URL(base(name)).origin === url.origin)
    const target = options.targets?.get(url.origin)
    const examples = ['https://api.github.com','https://markets.newyorkfed.org']
    const allowed = options.hosted
      ? target && approved.includes(target.environment)
      : approved.length || examples.includes(url.origin) || options.localOrigins?.has(url.origin)
    check(demo || allowed, 'Destination is not approved for this workspace.', 403)
    const production = env === 'Production' || approved.includes('Production') || target?.environment === 'Production'
    if (production && !demo) {
      check(env === 'Production', 'Select Production before sending to this destination.', 403)
    }
    if (production) {
      check(access.rights(user(key)).production, 'Production access required.', 403)
    }
    const headers = data.headers.map(([name, value]) => {
      check(typeof name === 'string' && typeof value === 'string', 'Invalid header.')
      const match = variable.exec(value.replace(/^Bearer /i, ''))
      if (!match) {
        return [name, value]
      }
      check(root && root === data.base && url.origin === new URL(root).origin,
        'Personal credentials require the selected environment origin.')
      const row = db.prepare('SELECT encrypted FROM credentials WHERE username = ? AND environment = ?')
        .get(user(key), env)
      check(row, 'Set your personal credentials for ' + env)
      const values = open(key, secretId(key, env), row.encrypted)
      check(values.base === root && values[match[1]], 'Update your credentials for ' + env)
      return [name, value.replace(match[0], () => values[match[1]])]
    })
    return { ...data, headers, url: url.href }
  }

  function record(key, data, request, status, duration) {
    const row = typeof data.sharedId === 'string' && Number.isInteger(data.sharedVersion)
      ? decode(db.prepare('SELECT * FROM versions WHERE id = ? AND version = ?').get(data.sharedId, data.sharedVersion))
      : null
    const name = row ? JSON.parse(row.snapshot).name : 'Personal request'
    db.prepare('INSERT INTO executions VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      user(key), Date.now(), name, request.method, data.environment || 'Direct', String(status),
      Math.round(duration), row?.version || null)
  }

  return { revision, settings, action, groups, read, resolve, record }
}
