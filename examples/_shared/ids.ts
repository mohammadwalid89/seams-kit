// copied from templates/stoppable-agent/src/index.ts at 42fdf3b
export function validId(id: unknown): id is string { return typeof id==='string' && id.length>0 && id.length<=100 && !/[:~]/.test(id); }
export function invalidId() {return Response.json({error:'reserved character or invalid ID',reason:': and ~ are reserved'},{status:400});}
