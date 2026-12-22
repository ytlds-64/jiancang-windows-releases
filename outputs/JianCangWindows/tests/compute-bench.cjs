const fs=require('node:fs'), readline=require('node:readline'), {spawn}=require('node:child_process'),assert=require('node:assert/strict');
const {once}=require('node:events');
async function sample(n) {
  const bin=process.argv[2];
  const worker=spawn(bin,[],{stdio:['pipe','pipe','inherit']});
  try{
    const lines=readline.createInterface({input:worker.stdout});
    const ask=async value=>{
      const next=once(lines,'line');
      worker.stdin.write(JSON.stringify(value)+'\n');
      return JSON.parse((await next)[0]);
    };
    const docs=Array.from({length:n},(_,i)=>[i,((i%3?'春季':'秋天')+' 摄影 '+i+'\0 '+(i%9?'风景':'人像')+'\0abc '+i%109).normalize('NFKC').toLocaleLowerCase('zh-CN')]);
    const start=performance.now();
    assert.equal(await ask({op:'patch',entries:docs}),n);
    const prepare=performance.now()-start;
    await ask({op:'patch',entries:[[0,'春季 节日限定'],[8,null]]});
    docs[0][1]='春季 节日限定';docs[8][1]=null;
    const rows={};
    for(const terms of [[['春季',false]],[['春季',false],['摄影',true]],[['abc 53',false]],[['a',false],['风景',true]]]){
      const js=[],rust=[];
      for(let round=0;round<7;round++){
        const a=performance.now();
        const expected=docs.filter(([i,s])=>s!==null&&terms.every(([term,neg])=>s.includes(term)!==neg)).map(([i])=>i);
        const b=performance.now();
        const result=await ask({op:'query',terms});
        const c=performance.now();
        assert.deepEqual(expected,result);
        js.push(b-a);rust.push(c-b);
      }
      const stats=a=>[a.sort((a,b)=>a-b)[3],a[6]].map(v=>Math.round(v*100)/100);
      rows[JSON.stringify(terms)]={js:stats(js),rust:stats(rust)};
    }
    console.log(JSON.stringify({n,prepare,rows}));
  } finally {worker.stdin.end();worker.kill();}
}
(async()=>{for(const n of [1000,10000,100000]) await sample(n)})().catch(e=>{console.error(e);process.exitCode=1;});
