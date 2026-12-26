import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('dbcopy/game.db', { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
const count = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch (e) { return 'ERR ' + e.message; } };
const players = db.prepare('SELECT name,faction,level,loot,x,z,m7,admin,secret IS NOT NULL hasSecret FROM players ORDER BY last DESC LIMIT 12').all();
console.log(JSON.stringify({ tables, counts: Object.fromEntries(tables.map(t => [t, count(t)])), players }, null, 1));
