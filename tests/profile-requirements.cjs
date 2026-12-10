const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');

function load(path,deps={}){
 const mod={exports:{}};
 new Function('require','exports','module',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText)(
  name=>name in deps?deps[name]:name.endsWith('.css')?{}:require(name),mod.exports,mod);
 return mod.exports;
}
const profile=load('src/lib/profile.ts');

/* A member who has given the four things the dashboard actually needs. */
const MINIMAL={first_name:'Yogesh',phone:'8680895851',avatar_url:'https://files.test/y.jpg',occupation:'Facilitator'};

test('only first name, phone, photo and occupation are required',()=>{
 assert.deepEqual([...profile.REQUIRED_PROFILE_COLUMNS].sort(),
  ['avatar_url','first_name','occupation','phone']);
 for(const key of ['last_name','address','city','state','postal_code','country','organization'])
  assert.equal(profile.PROFILE_FIELDS[key].required,false,`${key} should be optional`);
});

test('a profile with no last name and no address is complete',()=>{
 assert.equal(profile.isProfileComplete(MINIMAL),true);
 assert.equal(profile.isProfileComplete({...MINIMAL,last_name:'',address:'',city:'',state:'',postal_code:'',country:''}),true);
 assert.equal(profile.profileCompletion(MINIMAL).percent,100);
 assert.deepEqual(profile.profileCompletion(MINIMAL).missing,[]);
});

test('each required field, and only those, still closes the gate on its own',()=>{
 for(const key of profile.REQUIRED_PROFILE_COLUMNS){
  const without={...MINIMAL};delete without[key];
  assert.equal(profile.isProfileComplete(without),false,`${key} should be required`);
  assert.equal(profile.isProfileComplete({...MINIMAL,[key]:'   '}),false,`blank ${key} should not count`);
  assert.equal(profile.profileGateRedirect('/dashboard',without),'/profile/edit');
 }
 for(const key of ['last_name','address','city','state','postal_code','country']){
  const without={...MINIMAL};delete without[key];
  assert.equal(profile.profileGateRedirect('/dashboard',without),null,`${key} should not hold anyone back`);
 }
});

test('the form refuses to save a required field left blank, and accepts an empty address',()=>{
 const blank=profile.validateProfile({first_name:'',phone:'',occupation:'',address:'',city:''});
 assert.equal(blank.errors.first_name,'First name is required.');
 assert.equal(blank.errors.phone,'Phone is required.');
 assert.equal(blank.errors.occupation,'Occupation is required.');
 assert.equal(blank.errors.address,undefined,'address is optional and must not block a save');
 assert.equal(blank.errors.city,undefined);
 /* An optional field left empty is stored as null, not as "". */
 assert.equal(blank.values.address,null);

 const filled=profile.validateProfile({first_name:'Yogesh',last_name:'',phone:'8680895851',occupation:'Facilitator',address:'',postal_code:''});
 assert.deepEqual(filled.errors,{});
 assert.equal(filled.values.last_name,null);

 /* Optional does not mean unchecked: a value given must still be valid. */
 assert.match(profile.validateProfile({postal_code:'!!'}).errors.postal_code,/valid postal code/i);
 assert.match(profile.validateProfile({phone:'abc'}).errors.phone,/valid phone number/i);
});

test('the hint names what is left, so nobody has to guess',()=>{
 const noPhoto={...MINIMAL};delete noPhoto.avatar_url;
 const completion=profile.profileCompletion(noPhoto);
 assert.equal(completion.total,4);
 assert.equal(completion.completed,3);
 assert.deepEqual(completion.missing.map(m=>m.label),['Profile photo']);
});

/* The notice a member is shown when the gate sends them to the form. */
function notice(member){
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const page=load('src/app/(member)/profile/edit/page.tsx',{
  react:React,
  'next/navigation':{useRouter:()=>({push(){}}),useSearchParams:()=>new URLSearchParams('reason=profile_incomplete')},
  'lucide-react':new Proxy({},{get:()=>function Icon(){return null;}}),
  '@/components/auth/AuthProvider':{useAuth:()=>({user:null,role:'member',refreshUser(){}})},
  '@/lib/useAsync':{useAsync:()=>({data:member,error:null,loading:false,reload(){}})},
  '@/lib/data/member':{getMyProfile(){},updateMyProfile(){},uploadAvatar(){}},
  '@/lib/data/errors':{toDataError:e=>e},
  '@/lib/profile':profile,
  '@/components/ui/PageHeader':new Proxy({},{get:()=>({children})=>React.createElement('div',null,children)}),
  '@/components/ui/States':new Proxy({},{get:()=>()=>null}),
  '@/components/ui/Form':new Proxy({},{get:()=>()=>null}),
  '@/components/ui/Button':new Proxy({},{get:()=>({children})=>React.createElement('button',null,children)}),
  '@/components/ui/Toast':{useToast:()=>()=>{}},
  '@/components/member/LinkButton':{LinkButton:()=>null},
  '@/components/member/MemberAvatar':{MemberAvatar:()=>null},
 });
 /* The whole page, so the notice is tested where a member meets it. */
 return renderToStaticMarkup(React.createElement(page.default,{profile:member}));
}

test('the gate notice names the missing fields and explains the photo',()=>{
 const html=notice({id:'m1',...MINIMAL,avatar_url:null});
 assert.match(html,/Complete your profile to continue/);
 assert.match(html,/3 of 4 required fields are filled in/);
 assert.match(html,/Still needed:/);
 assert.match(html,/profile photo/i);
 /* The photo has no text box, so the notice must say where to find it. */
 assert.match(html,/Upload photo/);
 assert.match(html,/2 MB/);
 assert.match(html,/screenshot/i,'tell people how to get under the size limit');
});

test('the notice never asks for a field that is no longer required',()=>{
 const html=notice({id:'m1',first_name:'Yogesh',phone:null,avatar_url:null,occupation:null,
  last_name:null,address:null,city:null,state:null,postal_code:null,country:null});
 assert.match(html,/1 of 4 required fields/);
 for(const word of ['last name','address','city','state','postal code','country'])
  assert.doesNotMatch(html,new RegExp(`Still needed:[^.]*${word}`,'i'),`the notice still demands ${word}`);
});

test('a complete profile is shown no gate notice at all',()=>{
 const html=notice({id:'m1',...MINIMAL});
 assert.doesNotMatch(html,/Complete your profile to continue/);
 assert.doesNotMatch(html,/Still needed/);
 /* The form itself is still there to edit. */
 assert.match(html,/Save Changes/);
});
