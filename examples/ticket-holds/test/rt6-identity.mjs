/** Proof observation captured before stop, independently of the release receipt. */
export function releaseMatchesPreStop(row, auditId, release, receipt) {
 const held=row.held_before_stop;
 const heldSeats=held?.seats?.filter(s=>s.owner===row.run_id&&s.state==='held').map(s=>s.id).sort((a,b)=>a-b);
 const releasedSeats=[...release.seat_ids].sort((a,b)=>a-b);
 return auditId===row.run_id&&release.hold_id===row.run_id&&release.event_id===row.event_id&&receipt.runId===row.run_id&&
  heldSeats?.length>0&&JSON.stringify(heldSeats)===JSON.stringify(releasedSeats)&&held?.holds?.some(h=>h.hold_id===row.run_id&&h.state==='held');
}
