export function bridgeTarget(requestTarget, origin) {
  if(typeof requestTarget!=='string'||!requestTarget.startsWith('/')||requestTarget.startsWith('//')) throw Error('Invalid bridge request target');
  const url=new URL(requestTarget,origin);
  if(url.origin!==origin||url.username||url.password) throw Error('Bridge target origin mismatch');
  url.pathname='/direct'+url.pathname;
  return url;
}
