// copied from templates/stoppable-agent/src/generations.ts at 42fdf3b
// These statements run in the same D1 transaction as run registration.
export const generationKeySQL = "CASE WHEN seams_outside_generations.gen=0 THEN seams_outside_generations.id ELSE seams_outside_generations.id||'~'||seams_outside_generations.gen END";
export function createStatements(db: D1Database, id: string, now: number) {
    return [
        db.prepare('DELETE FROM seams_receipts WHERE id=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?) AND EXISTS(SELECT 1 FROM seams_intents WHERE id=? AND block_until<=?)').bind(id, id, id, now),
        db.prepare('DELETE FROM seams_intents WHERE id=? AND block_until<=? AND NOT EXISTS(SELECT 1 FROM seams_runs WHERE id=?)').bind(id, now, id),
        db.prepare('INSERT OR IGNORE INTO seams_outside_generations(id) VALUES(?)').bind(id),
        db.prepare(`INSERT OR IGNORE INTO seams_runs(id) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM seams_blocks WHERE id=? AND until>?) AND NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=?)`).bind(id, id, now, id),
        // changes() refers to the immediately preceding registration: blocked or duplicate
        // creates must never advance the key of an existing run.
        db.prepare(`UPDATE seams_outside_generations SET gen=gen+1 WHERE id=? AND changes()=1 AND EXISTS(SELECT 1 FROM seams_outside_fences WHERE id=(${generationKeySQL}))`).bind(id),
        db.prepare('SELECT gen FROM seams_outside_generations WHERE id=?').bind(id)
    ];
}
