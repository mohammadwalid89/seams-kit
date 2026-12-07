import { stop } from '@seams/stop';
import { adapters } from '../../_shared/d1-store';
import { Agent } from '../../_shared/agent';
import { gate } from '../../_shared/gates';
import { publishAvailability } from './availability';
interface Hold {[key:string]:string|number;hold_id:string;seats:string;expires_at:number;state:string}
export class EventInventory extends Agent {
 constructor(ctx:DurableObjectState,env:ConstructorParameters<typeof Agent>[1]){
  super(ctx,env);
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS seats(id INTEGER PRIMARY KEY,owner TEXT,state TEXT NOT NULL)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS holds(hold_id TEXT PRIMARY KEY,seats TEXT,expires_at INTEGER,state TEXT)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS releases(hold_id TEXT PRIMARY KEY,seat_ids TEXT,released_at TEXT,availability_before INTEGER,availability_after INTEGER)');
 }
 async resetEvent(){
  this.ctx.storage.transactionSync(()=>{this.ctx.storage.sql.exec('DELETE FROM holds');this.ctx.storage.sql.exec('DELETE FROM seats');this.ctx.storage.sql.exec('DELETE FROM releases');});
  for(const s of this.sockets)if(s.socket.readyState===1)s.socket.close(1000,'test reset');
  await this.ctx.storage.put('expiry_alarm_runs',[]);await this.rearm();
 }
 async init(capacity:number,event:string){
  if(this.ctx.storage.sql.exec('SELECT id FROM seats LIMIT 1').toArray().length)return {error:'already initialized'};
  this.ctx.storage.transactionSync(()=>{for(let n=1;n<=capacity;n++)this.ctx.storage.sql.exec("INSERT INTO seats VALUES(?,NULL,'available')",n);});
  await this.ctx.storage.put('event',event);await this.rearm();return this.snapshot();
 }
 async reserve(id:string,count:number,ttl:number){
  // No await inside the seat transaction: concurrent reservations cannot share a seat.
  if(!await this.allowed(id))return {error:'fenced'};
  const result=this.ctx.storage.transactionSync(()=>{
   if(this.hold(id))return {error:'duplicate'};
   const seats=this.ctx.storage.sql.exec<{id:number}>("SELECT id FROM seats WHERE state='available' ORDER BY id LIMIT ?",count).toArray().map(s=>s.id);
   if(seats.length!==count)return {error:'insufficient capacity'};
   const expires=Date.now()+ttl;
   this.ctx.storage.sql.exec("INSERT INTO holds VALUES(?,?,?,'held')",id,JSON.stringify(seats),expires);
   for(const seat of seats)this.ctx.storage.sql.exec("UPDATE seats SET owner=?,state='held' WHERE id=?",id,seat);
   return {seats,expires_at:expires};
  });
  await this.rearm();return result;
 }
 hold(id:string){return this.ctx.storage.sql.exec<Hold>('SELECT * FROM holds WHERE hold_id=?',id).toArray()[0];}
 async getHold(id:string){return this.hold(id)??null;}
 async snapshot(){
  const capacity=Number(this.ctx.storage.sql.exec<{n:number}>('SELECT COUNT(*) AS n FROM seats').one().n);
  const counts={available:0,held:0,sold:0};
  for(const row of this.ctx.storage.sql.exec<{state:string;n:number}>('SELECT state,COUNT(*) AS n FROM seats GROUP BY state').toArray())counts[row.state as keyof typeof counts]=Number(row.n);
  return {capacity,...counts,seats:this.ctx.storage.sql.exec('SELECT * FROM seats ORDER BY id').toArray(),holds:this.ctx.storage.sql.exec('SELECT * FROM holds').toArray(),last_release:this.ctx.storage.sql.exec('SELECT * FROM releases ORDER BY released_at DESC LIMIT 1').toArray()[0]??null,alarm_at:await this.ctx.storage.getAlarm(),alarm_runs:await this.ctx.storage.get<number[]>('expiry_alarm_runs')??[]};
 }
 async rearm(){
  const row=this.ctx.storage.sql.exec<{next:number|null}>("SELECT MIN(expires_at) AS next FROM holds WHERE state='held'").one();
  // Keep the shared alarm armed even with no live holds; never delete another hold's expiry timer.
  await this.ctx.storage.setAlarm(Math.max(Date.now()+1,row.next??Date.now()+86400000));
 }
 async arm(_id:string,_chase=false){await this.rearm();}
 transition(id:string,state:'released'|'expired'|'voided'){
  return this.ctx.storage.transactionSync(()=>{
   const h=this.hold(id);if(!h||!(h.state==='held'||state==='voided'&&h.state==='sold'))return false;
   this.ctx.storage.sql.exec("UPDATE seats SET owner=NULL,state='available' WHERE owner=?",id);
   this.ctx.storage.sql.exec('UPDATE holds SET state=? WHERE hold_id=?',state,id);return true;
  });
 }
 async releaseHeld(id:string){
  const event_id=String(await this.ctx.storage.get('event')??'');
  const release=this.ctx.storage.transactionSync(()=>{
   const h=this.hold(id);if(!h||h.state!=='held')return null;
   const seat_ids=JSON.parse(h.seats) as number[];
   const availability_before=Number(this.ctx.storage.sql.exec<{n:number}>("SELECT COUNT(*) AS n FROM seats WHERE state='available'").one().n);
   const availability_after=availability_before+seat_ids.length;
   const released_at=new Date().toISOString();
   this.ctx.storage.sql.exec("UPDATE seats SET owner=NULL,state='available' WHERE owner=?",id);
   this.ctx.storage.sql.exec("UPDATE holds SET state='released' WHERE hold_id=?",id);
   this.ctx.storage.sql.exec('INSERT INTO releases VALUES(?,?,?,?,?)',id,JSON.stringify(seat_ids),released_at,availability_before,availability_after);
   return {event_id,hold_id:id,seat_ids,released_at,availability_before,availability_after};
  });
  if(release)return {release,changed:true};
  const prior=this.ctx.storage.sql.exec<{seat_ids:string;released_at:string;availability_before:number;availability_after:number}>('SELECT * FROM releases WHERE hold_id=?',id).toArray()[0];
  return {release:prior?{event_id,hold_id:id,seat_ids:JSON.parse(prior.seat_ids) as number[],released_at:prior.released_at,availability_before:prior.availability_before,availability_after:prior.availability_after}:null,changed:false};
 }
 async cancelResources(id:string){
  await this.stall('/cancel33');
  const before=this.env.TEST_HOOKS==='1'&&id.startsWith('RT6-')?await this.env.DB.prepare('SELECT document FROM seams_publication WHERE id=1').first<{document:string}>():null;
  const {release,changed}=await this.releaseHeld(id);
  for(const s of this.sockets.filter(s=>s.task.startsWith(id+':')))if(s.socket.readyState===1)s.socket.close(1000,'released');
  await this.rearm();
  if(changed){
   await publishAvailability(this.env);
   if(before&&release){
    const after=await this.env.DB.prepare('SELECT document FROM seams_publication WHERE id=1').first<{document:string}>();
    await this.env.DB.prepare('INSERT OR REPLACE INTO release_audit(id,release,before_document,after_document) VALUES(?,?,?,?)').bind(id,JSON.stringify(release),before.document,after?.document??'').run();
   }
  }
  return {ok:true,...(release?{release}:{})};
 }
 async resourceInventory(id:string){
  await this.stall('/inventory32');
  return {alarm_scheduled:this.hold(id)?.state==='held',sockets:this.sockets.filter(s=>s.task.startsWith(id+':')).map(s=>({readyState:s.socket.readyState})),rpc_sessions:0};
 }
 async complete(id:string):Promise<boolean>{
  const h=await this.ctx.blockConcurrencyWhile(async()=>{
   if(!await this.allowed(id))return null;
   const h=this.hold(id);if(!h||!['held','issuing','sold'].includes(h.state))return null;
   await this.env.DB.prepare('INSERT OR IGNORE INTO seams_effects(id,run_id,started) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM seams_intents WHERE id=?)').bind(id+':issue',id,Date.now(),id).run();
   if(!await this.env.DB.prepare('SELECT id FROM seams_effects WHERE id=?').bind(id+':issue').first())return null;
   if(h.state==='held')this.ctx.storage.sql.exec("UPDATE holds SET state='issuing' WHERE hold_id=?",id);
   return h;
  });
  if(!h)return false;
  await this.rearm();
  await gate(this.env,id,'issue');
  this.ctx.storage.transactionSync(()=>{
   if(this.hold(id)?.state!=='issuing')return;
   this.ctx.storage.sql.exec("UPDATE seats SET state='sold' WHERE owner=?",id);
   this.ctx.storage.sql.exec("UPDATE holds SET state='sold' WHERE hold_id=?",id);
  });
  await this.env.DB.prepare('CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,hold_id TEXT,event_id TEXT,seats TEXT,voided INTEGER DEFAULT 0)').run();
  await this.env.DB.batch([
   this.env.DB.prepare('INSERT OR IGNORE INTO tickets(id,hold_id,event_id,seats) VALUES(?,?,?,?)').bind(id+':issue',id,await this.ctx.storage.get('event')??'',h.seats),
   this.env.DB.prepare("UPDATE seams_effects SET completed=?,revision='void_tickets' WHERE id=?").bind(Date.now(),id+':issue')
  ]);
  await publishAvailability(this.env);return true;
 }
 async revert(id:string){
  const changed=this.transition(id,'voided');
  if(changed)await this.env.DB.prepare('UPDATE tickets SET voided=1 WHERE hold_id=?').bind(id).run();
  await this.rearm();if(changed)await publishAvailability(this.env);return {ok:true,changed};
 }
 async alarm(){
  await this.ctx.storage.put('fires',(await this.ctx.storage.get<number>('fires')??0)+1);
  const now=Date.now();
  await this.ctx.storage.put('expiry_alarm_runs',[...(await this.ctx.storage.get<number[]>('expiry_alarm_runs')??[]).slice(-100),now]);
  const expired=this.ctx.storage.sql.exec<Hold>("SELECT * FROM holds WHERE state='held' AND expires_at<=?",now).toArray();
  for(const h of expired)this.transition(h.hold_id,'expired');
  await this.rearm();if(expired.length)await publishAvailability(this.env);
  await Promise.all(expired.map(h=>stop(adapters(this.env),h.hold_id)));
 }
}
