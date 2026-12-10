const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

/* public.members has more than one foreign key to public.users, so PostgREST
   refuses to guess which one an embed means and fails the whole query at
   runtime: "Could not embed because more than one relationship was found".
   The hint (users!members_user_id_fkey) is the only thing that prevents it,
   and a query without one looks perfectly fine until a person opens the page. */

function sources(dir,found=[]){
 for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  const full=path.join(dir,entry.name);
  if(entry.isDirectory())sources(full,found);
  else if(/\.(ts|tsx)$/.test(entry.name))found.push(full);
 }
 return found;
}
const files=sources('src').map(file=>({file:file.split(path.sep).join('/'),text:fs.readFileSync(file,'utf8')}));

test('every users embed names the foreign key it travels, so PostgREST never has to guess',()=>{
 const offenders=[];
 for(const {file,text} of files){
  text.split(/\r?\n/).forEach((line,index)=>{
   /* Prose about the relationships is not a query; only code can fail. */
   if(/^\s*(\/\/|\*|\/\*)/.test(line))return;
   /* `users(` or `users (` with no `users!` hint in front of it. */
   if(/(^|[\s,(`])users\s*\(/.test(line)&&!/users\s*!/.test(line))
    offenders.push(`${file}:${index+1}: ${line.trim()}`);
  });
 }
 assert.deepEqual(offenders,[],'add the !constraint hint, e.g. users!members_user_id_fkey(email):\n'+offenders.join('\n'));
});

test('the hints in use name real foreign key constraints',()=>{
 const hints=new Set();
 for(const {text} of files)
  for(const match of text.matchAll(/users!([a-z0-9_]+)/g)) hints.add(match[1]);
 assert.ok(hints.size>0,'expected at least one disambiguated embed');
 for(const hint of hints)
  assert.match(hint,/_fkey$/,`${hint} does not look like a foreign key constraint name`);
 assert.ok(hints.has('members_user_id_fkey'),'the members to users hint is the one that fails without it');
});
