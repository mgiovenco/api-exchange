import { createAccess, digest } from './access.js'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, scrypt, createCipheriv, createDecipheriv } from 'node:crypto'
import { createTeam } from './team.js'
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

export function createSecurity(filename, options = {}) {
  const db = new DatabaseSync(filename)
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL, salt BLOB NOT NULL, verifier BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS members (
      username TEXT PRIMARY KEY, salt BLOB NOT NULL, verifier BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY, encrypted BLOB NOT NULL, modified INTEGER NOT NULL
    );
  `)
  const owner = () => db.prepare('SELECT * FROM owner').get()
  // Earlier databases belong to the original owner. Never publish those records.
  if (!db.prepare('PRAGMA table_info(requests)').all().some(column => column.name === 'username')) {
    db.exec("ALTER TABLE requests ADD COLUMN username TEXT NOT NULL DEFAULT ''")
  }
  if (owner()) {
    db.prepare("UPDATE requests SET username = ? WHERE username = ''").run(owner().username)
  }
  const users = new WeakMap()
  const user = key => users.get(key)
  const admin = key => owner().username === user(key)
  const sessions = new Map()
  const access = createAccess(db, user, owner, sessions, logout)
  let team
  try {
    team = createTeam(db, user, admin, seal, open, access, filename, options)
  } catch (error) {
    db.close()
    throw error
  }
  let failures = []
  let authenticating = false

  function logout(token) {
    sessions.get(token)?.key.fill(0)
    sessions.delete(token)
  }
  function expire() {
    for (const [token, session] of sessions) {
      if (Math.min(session.until, session.deadline) <= Date.now()) {
        logout(token)
      }
    }
  }
  const timer = setInterval(expire, 30000).unref()

  async function login({ username, password, invite }, setup) {
    failures = failures.filter(attempt => attempt.time > Date.now() - 60000)
    if (authenticating || failures.length >= 40 || failures.filter(a => a.name === String(username).trim()).length >= 5) {
      fail(429, 'Wait a minute before trying again.')
    }
    const first = owner()
    if (setup === Boolean(first)) {
      fail(409, 'Account setup changed. Please reload.')
    }
    if (typeof username !== 'string' || !username.trim() || username.length > 64 ||
        typeof password !== 'string' || password.length < 12 || password.length > 256) {
      fail(400, 'Enter a username and a password of 12 to 256 characters.')
    }
    username = username.trim()
    const account = first?.username === username ? first :
      db.prepare('SELECT * FROM members WHERE username = ?').get(username)
    const joining = !setup && Boolean(invite)
    if (joining && (account || !db.prepare('SELECT 1 FROM invites WHERE code = ? AND expires > ?').get(digest(invite), Date.now()))) {
      failures.push({ name: username, time: Date.now() })
      access.log('Unknown', 'Invitation denied')
      fail(400, 'Invalid invitation or username already taken.')
    }
    const salt = account?.salt ?? randomBytes(16)
    authenticating = true
    try {
      const key = await derive(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 })
      if (setup) {
        db.prepare('INSERT INTO owner VALUES (1, ?, ?, ?)').run(username.trim(), salt, seal(key, 'owner', true))
      } else if (joining) {
        if (!db.prepare('DELETE FROM invites WHERE code = ? AND expires > ?').run(digest(invite), Date.now()).changes) {
          fail(400, 'Invitation expired.')
        }
        db.prepare('INSERT INTO members VALUES (?, ?, ?)').run(username, salt, seal(key, 'member:' + username, true))
        db.prepare("INSERT INTO permissions VALUES (?, 'Viewer', 0)").run(username)
      } else {
        try {
          open(key, account === first ? 'owner' : 'member:' + username, account.verifier)
          if (account.username !== username || access.rights(username).role === 'Disabled') {
            throw Error()
          }
        } catch {
          key.fill(0)
          failures.push({ name: username, time: Date.now() })
          access.log(account ? username : 'Unknown', 'Sign-in denied')
          fail(401, 'Incorrect username or password.')
        }
      }
      failures = failures.filter(attempt => attempt.name !== username)
      access.log(username, setup ? 'Owner created' : joining ? 'Joined workspace' : 'Signed in')
      const token = randomBytes(32).toString('hex')
      users.set(key, username)
      const csrf = randomBytes(32).toString('hex')
      sessions.set(token, { key, csrf, until: Date.now() + idle, deadline: Date.now() + 8 * 3600000 })
      return { token, csrf }
    } finally {
      authenticating = false
    }
  }

  function unlock(token, touch = true) {
    expire()
    const session = sessions.get(token)
    if (!session) {
      fail(401, 'Sign in to continue.')
    }
    if (touch) {
      session.until = Date.now() + idle
    }
    return session.key
  }

  function read(key, id) {
    const row = db.prepare('SELECT encrypted FROM requests WHERE id = ? AND username = ?').get(id, user(key))
    if (!row) {
      fail(404, 'Request no longer exists.')
    }
    return open(key, id, row.encrypted)
  }

  function list(key) {
    return db.prepare('SELECT * FROM requests WHERE username = ? ORDER BY modified DESC').all(user(key)).map(row => {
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
    db.prepare('INSERT OR REPLACE INTO requests VALUES (?, ?, ?, ?)').run(id, encrypted, Date.now(), user(key))
    return id
  }

  return {
    access, team, login,
    denied: key => access.log(user(key), "Outbound request denied"),
    signOut(token) {
      access.log(user(unlock(token)), "Signed out")
      logout(token)
    },
    authenticate(token, csrf, touch) {
      const key = unlock(token, false)
      if (sessions.get(token).csrf !== csrf) {
        fail(401, 'Sign in again.')
      }
      return unlock(token, touch)
    }, unlock, logout, read, list, save,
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
    remove: (key, id) => db.prepare('DELETE FROM requests WHERE id = ? AND username = ?').run(id, user(key)),
    close() {
      clearInterval(timer)
      for (const token of sessions.keys()) {
        logout(token)
      }
      db.close()
    }
  }
}
