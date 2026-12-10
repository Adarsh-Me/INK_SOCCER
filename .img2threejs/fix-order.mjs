import {readFileSync,writeFileSync} from 'node:fs';
const p=process.argv[2];
const s=JSON.parse(readFileSync(p,'utf8'));
if(s.sculptPipeline) s.sculptPipeline.passOrder=s.buildPasses.map(x=>x.id);
writeFileSync(p,JSON.stringify(s,null,2));
console.log('passOrder synced: '+(s.sculptPipeline?s.sculptPipeline.passOrder.join(','):'no pipeline'));
