import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, scrypt, createCipheriv, createDecipheriv } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const idle = 30 * 60 * 1000

function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

// Authenticate the record ID too, so records cannot be swapped between rows.
function seal(key, id, value) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(id))
  const bytes = cipher.update(JSON.stringify(value), 'utf8')
  return Buffer.concat([nonce, bytes, cipher.final(), cipher.getAuthTag()])
}

function open(key, id, bytes) {
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(bytes.subarray(-16))
  const text = Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()])
  return JSON.parse(text.toString())
}

export function createSecurity(filename) {
  const db = new DatabaseSync(filename)
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL, salt BLOB NOT NULL, verifier BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY, encrypted BLOB NOT NULL, modified INTEGER NOT NULL
    );
  `)
  const owner = () => db.prepare('SELECT * FROM owner').get()
  const sessions = new Map()
  let failures = []
  let authenticating = false

  function logout(token) {
    sessions.get(token)?.key.fill(0)
    sessions.delete(token)
  }
  function expire() {
    for (const [token, session] of sessions) {
      if (session.until <= Date.now()) {
        logout(token)
      }
    }
  }
  const timer = setInterval(expire, 30000).unref()

  async function login({ username, password }, setup) {
    failures = failures.filter(time => time > Date.now() - 60000)
    if (authenticating || failures.length >= 5) {
      fail(429, 'Wait a minute before trying again.')
    }
    const account = owner()
    if (setup === Boolean(account)) {
      fail(409, 'Account setup changed. Please reload.')
    }
    if (typeof username !== 'string' || !username.trim() || username.length > 64 ||
        typeof password !== 'string' || password.length < 12 || password.length > 256) {
      fail(400, 'Enter a username and a password of 12 to 256 characters.')
    }
    const salt = account?.salt ?? randomBytes(16)
    authenticating = true
    try {
      const key = await derive(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 })
      if (setup) {
        db.prepare('INSERT INTO owner VALUES (1, ?, ?, ?)').run(username.trim(), salt, seal(key, 'owner', true))
      } else {
        try {
          open(key, 'owner', account.verifier)
          if (account.username !== username.trim()) {
            throw Error()
          }
        } catch {
          key.fill(0)
          failures.push(Date.now())
          fail(401, 'Incorrect username or password.')
        }
      }
      failures = []
      const token = randomBytes(32).toString('hex')
      sessions.set(token, { key, until: Date.now() + idle })
      return { token }
    } finally {
      authenticating = false
    }
  }

  function unlock(token) {
    expire()
    const session = sessions.get(token)
    if (!session) {
      fail(401, 'Sign in to continue.')
    }
    session.until = Date.now() + idle
    return session.key
  }

  function read(key, id) {
    const row = db.prepare('SELECT encrypted FROM requests WHERE id = ?').get(id)
    if (!row) {
      fail(404, 'Request no longer exists.')
    }
    return open(key, id, row.encrypted)
  }

  function list(key) {
    return db.prepare('SELECT * FROM requests ORDER BY modified DESC').all().map(row => {
      const { name, method, url } = open(key, row.id, row.encrypted)
      return { id: row.id, name, method, url: new URL(url).origin }
    })
  }

  function save(key, item) {
    const url = new URL(item.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.headers) ||
        !['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(item.method) ||
        typeof item.body !== 'string' || !['Text', 'JSON'].includes(item.format)) {
      fail(400, 'Invalid saved request.')
    }
    new Headers(item.headers)
    if (item.id) {
      read(key, item.id)
    }
    const id = item.id || randomUUID()
    const encrypted = seal(key, id, { ...item, id })
    db.prepare('INSERT OR REPLACE INTO requests VALUES (?, ?, ?)').run(id, encrypted, Date.now())
    return id
  }

  return {
    login, unlock, logout, read, list, save,
    importAll(key, items) {
      db.exec('BEGIN')
      try {
        for (const item of items) {
          save(key, { ...item, id: undefined })
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    initialized: () => Boolean(owner()),
    remove: id => db.prepare('DELETE FROM requests WHERE id = ?').run(id),
    close() {
      clearInterval(timer)
      for (const token of sessions.keys()) {
        logout(token)
      }
      db.close()
    }
  }
}
