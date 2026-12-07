import { Agent } from '../../_shared/agent';
import { gate } from '../../_shared/gates';
export class OrderRoom extends Agent {
 async complete(id:string):Promise<boolean> {
  // This independent object owns an admitted irreversible action even if the Workflow is terminated.
  if(!await this.allowed(id))return false;
  await this.env.DB.prepare('CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,run_id TEXT,completed INTEGER)').run();
  await this.env.DB.prepare('INSERT OR IGNORE INTO seams_effects(id,run_id,started) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=?)').bind(id+':notify',id,Date.now(),id).run();
  if(!await this.env.DB.prepare('SELECT id FROM seams_effects WHERE id=?').bind(id+':notify').first())return false;
  await gate(this.env,id,'notify');
  await this.env.DB.batch([
   this.env.DB.prepare('INSERT OR IGNORE INTO notifications VALUES(?,?,?)').bind(id+':notify',id,Date.now()),
   this.env.DB.prepare('UPDATE seams_effects SET completed=? WHERE id=?').bind(Date.now(),id+':notify')
  ]);
  await this.cancelResources(id);
  return true;
 }
}
