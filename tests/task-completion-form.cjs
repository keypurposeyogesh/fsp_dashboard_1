const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),React=require('react');
function load(path,deps={}){const mod={exports:{}};new Function('require','exports','module',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText)(name=>name in deps?deps[name]:name.endsWith('.css')?{}:require(name),mod.exports,mod);return mod.exports;}
/* The real points schedule, so the button's promise is checked against it. */
const points=load('src/lib/challenge-points.ts');
function harness({busy=false,dayNumber=1,submit=async()=>true}={}){let cursor=0;const state=[];const guard={current:false};const mockReact={...React,useState(initial){const i=cursor++;if(!(i in state))state[i]=initial;return[state[i],value=>state[i]=value];},useRef(){return guard;}};const form=load('src/components/member/TaskCompletionForm.tsx',{react:mockReact,'@/lib/challenge-points':points});function render(){cursor=0;return form.TaskCompletionForm({busy,dayNumber,onSubmit:submit});}return{state,render,fill(){render();state[0]='I practiced listening with my colleagues today.';},send(){return render().props.onSubmit({preventDefault(){}});}};}
function text(node){if(node==null)return'';if(typeof node==='string')return node;if(typeof node==='number')return String(node);if(Array.isArray(node))return node.map(text).join(' ');return text(node.props?.children);}
test('short reflections never call completion and explain the requirement',async()=>{let calls=0;const h=harness({submit:async()=>{calls++;return true;}});await h.send();assert.equal(calls,0);assert.match(h.state[2],/20 to 2,000/);});
test('one submit sends a single trimmed explanation and explicit sharing choice',async()=>{let received;const h=harness({submit:async value=>{received=value;return true;}});h.fill();h.state[0]=' '+h.state[0]+' ';await h.send();assert.equal(received.share,true);assert.equal(received.reflection,h.state[0].trim());assert.equal('learning' in received,false);assert.match(text(h.render()),/All signed-in FSP members/);});
test('private submission is clearly labeled and sends share false',async()=>{let received;const h=harness({submit:async value=>{received=value;return true;}});h.fill();h.state[1]=false;assert.match(text(h.render()),/Mark done privately/);await h.send();assert.equal(received.share,false);});
test('double clicking during a request submits once',async()=>{let calls=0,release;const pending=new Promise(resolve=>release=resolve);const h=harness({submit:async()=>{calls++;await pending;return true;}});h.fill();const first=h.send();await h.send();assert.equal(calls,1);release();await first;});
test('failed completion keeps the draft available for retry',async()=>{const h=harness({submit:async()=>false});h.fill();const original=[...h.state];await h.send();assert.equal(h.state[0],original[0]);assert.equal(h.state[0],original[0]);});
test('the button promises this task day exact rate, never a flat figure',()=>{
 for(const day of [1,10,11,20]) assert.match(text(harness({dayNumber:day}).render()),/\+50 points/,`day ${day}`);
 for(const day of [21,25,30]) assert.match(text(harness({dayNumber:day}).render()),/\+100 points/,`day ${day}`);
 assert.doesNotMatch(text(harness({dayNumber:1}).render()),/\+100 points/);
 // text() joins JSX children with spaces, so allow the extra whitespace.
 assert.match(text(harness({dayNumber:1}).render()),/its\s+50\s+points together/);
 // Private and shared submissions quote the same figure.
 const private_=harness({dayNumber:30});private_.render();private_.state[1]=false;
 assert.match(text(private_.render()),/Mark done privately \+100 points/);
 assert.match(text(harness({dayNumber:1}).render()),/confirmed at task 10, 20 and 30/);
});
test('completion form contains exactly one explanation textarea',()=>{const h=harness();function count(node){if(!node||typeof node!=='object')return 0;if(Array.isArray(node))return node.reduce((sum,child)=>sum+count(child),0);return (node.type==='textarea'?1:0)+count(node.props?.children);}assert.equal(count(h.render()),1);assert.match(text(h.render()),/Explain how you completed this task/);assert.doesNotMatch(text(h.render()),/What did you learn/);});
