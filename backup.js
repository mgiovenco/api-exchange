import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync, openSync, closeSync } from 'node:fs'

// Create a consistent SQLite copy. The shared history key must be backed up separately.
export function backup(source, folder) {
  if (!folder || !isAbsolute(folder)) {
    throw Error('Provide an absolute path to a restricted backup directory.')
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const destination = join(folder, 'exchange-' + Date.now() + '.sqlite')
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    closeSync(openSync(destination, 'wx', 0o600))
    db.prepare('VACUUM INTO ?').run(destination)
  } finally {
    db.close()
  }
  const copy = new DatabaseSync(destination, { readOnly: true })
  try {
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
      throw Error('Backup integrity check failed.')
    }
  } finally {
    copy.close()
  }
  return destination
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('Verified backup', backup(join(homedir(), '.api-exchange', 'workspace.sqlite'), process.argv[2]))
}
