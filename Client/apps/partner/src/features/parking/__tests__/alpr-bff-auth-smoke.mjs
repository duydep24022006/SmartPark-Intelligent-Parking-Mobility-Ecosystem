// Production Next route authorization regression. Run from Client/apps/partner after next build.
// Stub-only loopback ports, synthetic signed/expired/revoked token fixtures and a 1px image.
// The stub models backend authorization outcomes; this is not testing backend JWT cryptography.
// No actual camera, auth service, OCR provider, gate action or real credentials.
import http from 'node:http';
import {spawn} from 'node:child_process';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const lot='11000000-0000-4000-8000-000000000001', other='11000000-0000-4000-8000-000000000002', disabled='11000000-0000-4000-8000-000000000003';
const origin='http://127.0.0.1:3417';
const timeoutLot='11000000-0000-4000-8000-000000000004', unavailable='11000000-0000-4000-8000-000000000005', redirectLot='11000000-0000-4000-8000-000000000006', malformed='11000000-0000-4000-8000-000000000007', wrongScope='11000000-0000-4000-8000-000000000008', wrongRole='11000000-0000-4000-8000-000000000009';
const syntheticSecret=Buffer.alloc(32,7);
const j=(portal,expiration,grants)=>{const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');const t=enc({alg:'HS256',typ:'JWT'})+'.'+enc({iss:'synthetic-audit-only',sub:'22000000-0000-4000-8000-000000000001',sid:'33000000-0000-4000-8000-000000000001',portal,exp:expiration,grants});return t+'.'+createHmac('sha256',syntheticSecret).update(t).digest('base64url');};
const at=Math.floor(Date.now()/1000), valid=j('PARTNER',at+360,[{role:'GUARD',lotId:lot},{role:'GUARD',lotId:disabled}]), expired=j('PARTNER',at-360,[{role:'GUARD',lotId:lot}]), go=j('GO',at+360,[{role:'DRIVER'}]), control=j('CONTROL',at+360,[{role:'SYS_ADMIN'}]), revoked=j('PARTNER',at+360,[{role:'OWNER',lotId:lot}]), forged=valid.slice(0,valid.lastIndexOf('.')+1)+'invalidSyntheticSignature';
let compute=0,backend=0,unknown=0;const records=[];
const stub=http.createServer((req,res)=>{const respond=(status,payload)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(payload));};const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{if(req.url==='/api/v1/alpr/recognize'&&req.method==='POST'){compute++;const body=JSON.parse(Buffer.concat(chunks));assert.deepEqual(Object.keys(body),['image']);assert.equal(req.headers.authorization,undefined);assert.equal(req.headers.cookie,undefined);assert.equal(req.headers['x-smartpark-staging-key'],undefined);assert.match(body.image,/^data:image\/png;base64,/);return respond(200,{detected:false,plate:null,confidence:null,elapsedMs:1});}if(req.url?.startsWith('/api/v1/partner/lots/')){backend++;assert.equal(req.method,'GET');assert.equal(req.headers.cookie,undefined);assert.equal(chunks.length,0);const requested=req.url.split('/')[5];if(req.headers.authorization!=='Bearer '+valid)return respond(req.headers.authorization==='Bearer '+go||req.headers.authorization==='Bearer '+control?403:401,{code:'SYNTH_DENIED'});if(requested===timeoutLot){setTimeout(()=>respond(200,{}),6500);return;}if(requested===unavailable)return respond(503,{code:'SYNTH_UNAVAILABLE'});if(requested===redirectLot){res.writeHead(302,{location:'/unexpected-redirect'});return res.end();}if(requested===malformed)return respond(200,[]);if(![lot,disabled,wrongScope,wrongRole].includes(requested))return respond(403,{code:'SYNTH_DENIED'});return respond(200,{lotId:requested===wrongScope?other:requested,actorRoles:requested===wrongRole?['MANAGER']:['GUARD'],enabledCapabilities:requested===disabled?['MANUAL_ENTRY']:['MANUAL_ENTRY','PHOTO_CAPTURE','ALPR'],allowedActions:['GATE_MANUAL_ENTRY','GATE_MANUAL_EXIT'],operatingMode:'AUTOMATED',configVersion:1});}unknown++;return respond(404,{code:'SYNTH_UNKNOWN'});});});
await new Promise((resolve,reject)=>{stub.once('error',reject);stub.listen(3418,'127.0.0.1',resolve);});
const next=spawn('./node_modules/.bin/next',['start','--hostname','127.0.0.1','--port','3417'],{env:{...process.env,SMARTPARK_ALPR_URL:'http://127.0.0.1:3418',SMARTPARK_API_URL:'http://127.0.0.1:3418',SMARTPARK_STAGING_GATE_ENABLED:'false'},stdio:['ignore','pipe','pipe']});
next.stdout.on('data',b=>process.stderr.write(b));next.stderr.on('data',b=>process.stderr.write(b));
try{
 let ready=false;for(let i=0;i<60;i++){try{if((await fetch(origin+'/login')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}assert(ready);
 const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=';
 const cases=[
 ['no credentials',{},lot,401,0],
 ['short invalid cookie',{cookie:'sp_refresh_partner=synthetic'},lot,401,0],
 ['cross-site valid synthetic token',{authorization:'Bearer '+valid,'sec-fetch-site':'cross-site'},lot,403,0],
 ['forged synthetic signature',{authorization:'Bearer '+forged},lot,401,0],
 ['expired synthetic bearer',{authorization:'Bearer '+expired},lot,401,0],
 ['revoked synthetic session',{authorization:'Bearer '+revoked},lot,401,0],
 ['wrong portal Go synthetic bearer',{authorization:'Bearer '+go},lot,403,0],
 ['wrong portal Control synthetic bearer',{authorization:'Bearer '+control},lot,403,0],
 ['arbitrary refresh-shaped synthetic cookie',{cookie:'sp_refresh_partner=synthetic-cookie-only-not-authorized'},lot,401,0],
 ['valid synthetic Partner wrong tenant',{authorization:'Bearer '+valid},other,403,0],
 ['valid synthetic Partner lot ALPR disabled',{authorization:'Bearer '+valid},disabled,403,0],
 ['authority times out',{authorization:'Bearer '+valid},timeoutLot,503,0],
 ['authority unavailable',{authorization:'Bearer '+valid},unavailable,503,0],
 ['authority redirect',{authorization:'Bearer '+valid},redirectLot,503,0],
 ['authority malformed',{authorization:'Bearer '+valid},malformed,503,0],
 ['authority wrong lot response',{authorization:'Bearer '+valid},wrongScope,503,0],
 ['authority wrong role response',{authorization:'Bearer '+valid},wrongRole,503,0],
 ['missing lot',{authorization:'Bearer '+valid},null,400,0],
 ['invalid role',{authorization:'Bearer '+valid},lot,400,0,'SYS_ADMIN'],
 ['valid synthetic Partner granted lot',{authorization:'Bearer '+valid},lot,200,1]
 ];
 for(const [name,headers,lotId,expectedStatus,expectedCompute,role="GUARD"] of cases){const c0=compute,b0=backend;const r=await fetch(origin+'/api/alpr',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({image:img,lotId,role})});const body=await r.json();const row={name,status:r.status,expectedStatus,upstreamCompute:compute-c0,expectedCompute,backendValidation:backend-b0,detected:body.detected,pass:r.status===expectedStatus&&compute-c0===expectedCompute};records.push(row);console.log(row.pass?'PASS':'CONFIRMED RED',JSON.stringify(row));}
 assert.equal(unknown,0);assert(records.every(r=>r.pass));if(process.env.AUDIT_REPORT)fs.writeFileSync(process.env.AUDIT_REPORT,JSON.stringify({records,compute,backend,unknown},null,2)+'\n');console.log(JSON.stringify({cases:records.length,expected:records.filter(r=>r.pass).length,unexpected:records.filter(r=>!r.pass).length,compute,backend,unknown}));
}finally{next.kill('SIGTERM');stub.close();}
