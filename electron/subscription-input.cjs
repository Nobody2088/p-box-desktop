'use strict';
const {execFile} = require('node:child_process');
const {parseSubscriptionBody,normalizeNode,runtimeOutbound} = require('./config/nodes.cjs');
const agents = ['PBox-Desktop/1.0 (standalone)','clash-verge/v2.0.0','v2rayN','Stash/2.5.0'];
const LIMIT = 10 * 1024 * 1024;

// An isolated check needs no listeners, DNS rules, file or user state.
// Do not include source URLs, labels or core diagnostic text in public errors.
function check(bin, rows, signal) {
  const outbounds = rows.map((row,i)=>({...row.config,tag:'import-'+i}));
  return new Promise((resolve,reject)=>{
    const proc = execFile(bin,['check','-c','stdin'],{timeout:8000,windowsHide:true,signal},(err,out,stderr)=>{
      if (!err) return resolve(null);
      if (err.killed || typeof err.code!=='number') return reject(new Error('Core unavailable'));
      const match = (stderr+'\n'+out).match(/outbounds?\[(\d+)\]/);
      resolve(match ? Number(match[1]) : -1);
    });
    proc.stdin.on('error',()=>{}); // The core may reject a malformed input before EOF.
    proc.stdin.end(JSON.stringify({outbounds}));
  });
}
async function validated(text, bin, budget = {remaining:64,signal:AbortSignal.timeout(25000)}) {
  const parsed = parseSubscriptionBody(text, {retainShareUrl:true});
  const rows = [];
  function skip(type) {
    parsed.skipped++;
    if (parsed.errors.length<20) parsed.errors.push('Core rejected '+type);
  }
  for (const item of parsed.nodes) {
    try {
      const node = normalizeNode(item);
      rows.push({item,config:runtimeOutbound(node)});
    } catch { skip(item.type); }
  }
  const accepted = [];
  async function visit(group) {
    if (!group.length) return;
    if (--budget.remaining<0) throw new Error('Validation limit');
    const index = await check(bin,group,budget.signal);
    if (index===null) { accepted.push(...group.map(x=>x.item)); return; }
    if (group.length===1) { skip(group[0].item.type); return; }
    if (index>=0 && index<group.length) {
      skip(group[index].item.type);
      return visit(group.filter((_,i)=>i!==index));
    }
    // Old builds omit the index for some constructor failures.
    const mid = Math.floor(group.length/2);
    await visit(group.slice(0,mid));
    await visit(group.slice(mid));
  }
  await visit(rows);
  parsed.nodes = accepted;
  return parsed;
}

async function readBody(res) {
  if (Number(res.headers.get('content-length'))>LIMIT) {
    await res.body?.cancel();
    throw new Error('Body too large');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of res.body || []) {
    if ((bytes+=chunk.length)>LIMIT) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function candidate(parsed,agent,prior) {
  const types = new Set(parsed.nodes.map(n=>n.type));
  const missing = [...prior].filter(type=>!types.has(type)).length;
  return {parsed,agent,types,missing};
}
function better(a,b) {
  if (!b) return true;
  if (a.missing!==b.missing) return a.missing<b.missing;
  if (a.types.size!==b.types.size) return a.types.size>b.types.size;
  if (a.parsed.nodes.length!==b.parsed.nodes.length) return a.parsed.nodes.length>b.parsed.nodes.length;
  return a.parsed.errors.length<b.parsed.errors.length;
}
async function negotiate(url,bin,old=[],preferred,supplemental=[],cancel) {
  const prior = new Set(old.map(n=>n.type));
  const primary = agents.includes(preferred)?preferred:agents[0];
  const order = [...new Set([primary, ...supplemental.filter(a=>agents.includes(a)), ...agents.slice(1),agents[0]])];
  const deadline = AbortSignal.timeout(25000);
  const signal = cancel ? AbortSignal.any([cancel,deadline]) : deadline;
  const budget = {remaining:64,signal};
  const candidates = [];
  const coverage = new Set();
  let failed = false;
  let best, error = new Error('Empty response');
  for (let i=0;i<order.length;i++) {
    if (signal.aborted) { failed=true; break; }
    const agent = order[i];
    let parsed;
    try {
      const res = await fetch(url,{signal,redirect:'follow',credentials:'omit',headers:{'User-Agent':agent,Accept:'*/*'}});
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error('HTTP '+res.status);
      }
      const text = await readBody(res);
      parsed = await validated(text,bin,budget);
      if (i===0 && !preferred && /(?:^|[,{\n])\s*["']?proxies["']?\s*:/.test(text))
        [order[1],order[2]] = [order[2],order[1]];
    } catch (err) {
      if (!best) throw err;
      failed=true;
      break;
    }
    if (!parsed.nodes.length) {
      failed=true;
      if (parsed.errors.length) error = new Error(parsed.errors[0]);
      if (!parsed.errors.length && parsed.skipped) break;
      continue;
    }
    const next = candidate(parsed,agent,prior);
    candidates.push(next);
    for (const type of next.types) coverage.add(type);
    if (better(next,best)) best = next;
    const incomplete = [...prior].some(type=>!coverage.has(type)) || best.parsed.errors.length;
    const reduced = best.parsed.nodes.length<old.length && candidates.length===1;
    if (!incomplete && !reduced && (preferred || best.types.size>1 || i>0)) break;
  }
  if (!best) throw error;
  // Different client formats can omit a protocol or rotate credentials.
  // Adopt each whole protocol from exactly one valid response of this URL.
  const supplements = new Set();
  for (const type of coverage) {
    if (best.types.has(type)) continue;
    const alternatives = candidates.filter(c=>c.types.has(type));
    const rows = c=>c.parsed.nodes.filter(n=>n.type===type);
    const source = alternatives.reduce((a,b)=>rows(a).length>=rows(b).length?a:b);
    for (const item of rows(source)) best.parsed.nodes.push(item);
    supplements.add(source.agent);
  }
  if (failed && [...prior].some(type=>!coverage.has(type))) best.parsed.errors.unshift('Incomplete response');
  return {...best,supplemental:[...supplements]};
}
module.exports = {agents,validated,negotiate};
