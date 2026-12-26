import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
const count = (t) => { try { return db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch (e) { return 'ERR'; } };
const players = db.prepare('SELECT name,faction,level,loot,m7,admin,(secret IS NOT NULL) hs FROM players ORDER BY last DESC LIMIT 10').all();
console.log(JSON.stringify({ tables, counts: Object.fromEntries(tables.map(t => [t, count(t)])), players }));
