const test=require('node:test');
const assert=require('node:assert/strict');
const {ApiError,ERROR_DEFINITIONS,normalizeError,toErrorResponse}=require('../lib/apiErrors');
const {redact}=require('../lib/logger');

test('catalogue contains valid status, severity and safe message for every code',()=>{
 for(const [code,item] of Object.entries(ERROR_DEFINITIONS)){
  assert.ok(item.status>=400&&item.status<=599,code);
  assert.ok(['debug','info','warn','error'].includes(item.severity),code);
  assert.ok(item.message.length>0,code);
 }
});
test('ApiError serializes stable code and request ID',()=>{
 const response=toErrorResponse(new ApiError('INSUFFICIENT_CREDITS'),'req-1');
 assert.equal(response.success,false);
 assert.equal(response.error.code,'INSUFFICIENT_CREDITS');
 assert.equal(response.error.requestId,'req-1');
});
test('unknown exception never exposes internal message',()=>{
 const response=toErrorResponse(normalizeError(new Error('private database connection string')));
 assert.equal(response.error.code,'INTERNAL_ERROR');
 assert.equal(JSON.stringify(response).includes('private database'),false);
});
test('provider and timeout errors are classified',()=>{
 assert.equal(normalizeError({name:'StripeError'}).code,'STRIPE_ERROR');
 assert.equal(normalizeError({name:'ReplicateError'}).code,'REPLICATE_ERROR');
 assert.equal(normalizeError({name:'AbortError'}).code,'SERVICE_UNAVAILABLE');
});
test('redaction removes auth, provider secrets, passwords and image payload fields',()=>{
 const output=JSON.stringify(redact({authorization:'Bearer abc123',stripeKey:'sk_live_secret',image_base64:'private-image',note:'Bearer abc123 and sk_live_secret',nested:{password:'pass'}}));
 for(const secret of ['abc123','sk_live_secret','private-image','pass']) assert.equal(output.includes(secret),false);
});
