import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = path.resolve(process.env.DATA_DIR || 'data');
const backupRoot = path.resolve(process.env.BACKUP_DIR || 'backups');
const stamp = new Date().toISOString().slice(0, 10);
const destDir = path.join(backupRoot, stamp);

fs.mkdirSync(destDir, { recursive: true });

function checkpointAndCopy(srcFile, dstFile) {
  if (!fs.existsSync(srcFile)) return;
  try {
    const db = new DatabaseSync(srcFile);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.close();
  } catch {
    // Fallback to direct copy if locked
  }
  fs.mkdirSync(path.dirname(dstFile), { recursive: true });
  fs.copyFileSync(srcFile, dstFile);
  console.log(`Backed up: ${path.relative(process.cwd(), srcFile)} -> ${path.relative(process.cwd(), dstFile)}`);
}

checkpointAndCopy(path.join(dataDir, 'auth.db'), path.join(destDir, 'auth.db'));
checkpointAndCopy(path.join(dataDir, 'store.db'), path.join(destDir, 'store.db'));

const usersDir = path.join(dataDir, 'users');
if (fs.existsSync(usersDir)) {
  for (const userId of fs.readdirSync(usersDir)) {
    const userDb = path.join(usersDir, userId, 'store.db');
    if (fs.existsSync(userDb)) {
      checkpointAndCopy(userDb, path.join(destDir, 'users', userId, 'store.db'));
    }
  }
}

console.log(`Backup complete: ${destDir}`);
