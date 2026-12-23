import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

export const digest = value => createHash('sha256').update(value).digest('hex')

// Store a separate key outside SQLite. Never replace a missing key for encrypted data.
export function sharedHistory(db, filename, seal, open, keyPath) {
  db.exec(`PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS key_check (id INTEGER PRIMARY KEY, verifier BLOB);
  `)
  const check = db.prepare('SELECT verifier FROM key_check WHERE id=1').get()
  const path = keyPath || filename + '.key'
  let key
  if (filename === ':memory:' && !keyPath) {
    key = randomBytes(32)
  } else {
    if (!check && !keyPath && !existsSync(path)) {
      writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
    }
    key = readFileSync(path)
  }
  if (key.length !== 32) {
    throw Error('Expected a 32-byte workspace key.')
  }
  function encode(id, version, snapshot, comment) {
    return seal(key, 'version:' + id + ':' + version, { snapshot, comment })
  }
  function decode(row) {
    if (!row) {
      return
    }
    return { ...row, ...open(key, 'version:' + row.id + ':' + row.version, row.snapshot) }
  }
  if (check) {
    open(key, 'workspace', check.verifier)
  } else {
    db.exec('BEGIN IMMEDIATE')
    try {
      const update = db.prepare("UPDATE versions SET snapshot=?, comment='' WHERE seq=?")
      for (const row of db.prepare('SELECT * FROM versions').all()) {
        update.run(encode(row.id, row.version, row.snapshot, row.comment), row.seq)
      }
      db.prepare('INSERT INTO key_check VALUES (1, ?)').run(seal(key, 'workspace', true))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return { encode, decode }
}

export function createAccess(db, user, owner, sessions, logout) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS permissions (
      username TEXT PRIMARY KEY, role TEXT NOT NULL, production INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY, time INTEGER, actor TEXT, event TEXT, subject TEXT
    );
    INSERT OR IGNORE INTO permissions SELECT username, 'Editor', 0 FROM members;
    DELETE FROM invites WHERE length(code) <> 64;
  `)
  function log(actor, event, subject = '') {
    db.prepare('INSERT INTO audit VALUES (NULL, ?, ?, ?, ?)').run(Date.now(), actor, event, subject)
  }
  function rights(name) {
    if (name === owner()?.username) {
      return { role: 'Admin', production: true }
    }
    return db.prepare('SELECT role, production FROM permissions WHERE username=?').get(name)
      || { role: 'Viewer', production: false }
  }
  function manage(key, path, data) {
    const actor = user(key)
    if (actor !== owner().username) {
      throw Object.assign(Error('Owner only.'), { status: 403 })
    }
    if (path === '/audit') {
      return db.prepare('SELECT * FROM audit ORDER BY seq DESC LIMIT 100').all()
    }
    if (path === '/cancel-invites') {
      db.exec('DELETE FROM invites')
      log(actor, 'Canceled pending invitations')
    }
    if (path === '/permissions') {
      const { username, role, production } = data
      if (!['Editor','Viewer','Disabled'].includes(role) || typeof production !== 'boolean' ||
          !db.prepare('SELECT 1 FROM members WHERE username=?').get(username)) {
        throw Error('Invalid member or role.')
      }
      const allowed = role !== 'Disabled' && production
      db.prepare('INSERT OR REPLACE INTO permissions VALUES (?, ?, ?)').run(username, role, Number(allowed))
      for (const [token, session] of sessions) {
        if (user(session.key) === username) {
          logout(token)
        }
      }
      log(actor, 'Set ' + role + (allowed ? ' with production' : ' without production'), username)
    }
    return db.prepare('SELECT username FROM members ORDER BY username').all()
      .map(({ username }) => ({ username, ...rights(username) }))
  }
  return { log, rights, manage }
}
