const SECRET_KEY=/(authorization|token|secret|password|api[-_]?key|client_secret|stripe-signature|cookie|card|cvc|base64|image_data)/i;
const SECRET_VALUE=/(Bearer\\s+)[^\\s]+|(?:sk|rk|pk|whsec|r8)_[A-Za-z0-9_]+/gi;
function redact(value,key='',depth=0) {
  if(SECRET_KEY.test(key)) return '[REDACTED]';
  if(depth>5) return '[TRUNCATED]';
  if(typeof value==='string') return value.replace(SECRET_VALUE,'$1[REDACTED]').slice(0,1000);
  if(value instanceof Error) return {name:value.name,code:value.code||undefined};
  if(Array.isArray(value)) return value.slice(0,30).map(v=>redact(v,'',depth+1));
  if(value&&typeof value==='object') return Object.fromEntries(Object.entries(value).slice(0,40).map(([k,v])=>[k,redact(v,k,depth+1)]));
  return value;
}
function write(level,event,context={}) {
  const safe=redact(context);\n  const fields=safe&&typeof safe==='object'&&!Array.isArray(safe)?safe:{};\n  const record={timestamp:new Date().toISOString(),level,event:String(event||'application_event').slice(0,120),...fields};
  const method=level==='error'?'error':level==='warn'?'warn':'log';
  console[method](JSON.stringify(record));
}
module.exports={debug:(e,c)=>write('debug',e,c),info:(e,c)=>write('info',e,c),warn:(e,c)=>write('warn',e,c),error:(e,c)=>write('error',e,c),redact};
