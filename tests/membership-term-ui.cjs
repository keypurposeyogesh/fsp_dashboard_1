const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

/* The term lives in app_settings and is served by public.membership_term_months()
   (migration 029). A screen that states a length in words can silently
   contradict it, so no screen is allowed to. */

function sources(dir,found=[]){
 for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  const full=path.join(dir,entry.name);
  if(entry.isDirectory())sources(full,found);
  else if(/\.(ts|tsx)$/.test(entry.name))found.push(full);
 }
 return found;
}
const files=sources('src').map(file=>({file:file.split(path.sep).join('/'),text:fs.readFileSync(file,'utf8')}));

test('no screen claims a membership length of its own',()=>{
 const offenders=[];
 for(const {file,text} of files) text.split(/\r?\n/).forEach((line,index)=>{
  if(/^\s*(\/\/|\*|\/\*)/.test(line))return;
  if(/\b(one[- ]year|1[- ]year|annual|yearly|twelve[- ]months?|12[- ]months?)\b/i.test(line)
     &&!/reports|preset|label:\s*"12 months"/i.test(line))
   offenders.push(`${file}:${index+1}: ${line.trim()}`);
 });
 assert.deepEqual(offenders,[],'state the term from membership_term_months() instead:\n'+offenders.join('\n'));
});

test('the membership page asks the database for the term and survives not getting it',()=>{
 const page=fs.readFileSync('src/app/(member)/membership/page.tsx','utf8');
 assert.match(page,/getMembershipTermMonths/,'the page must read the real term');
 /* No length is stated when the value is missing: an empty string, not a guess. */
 assert.match(page,/data\.termMonths\s*\?\s*` for \$\{data\.termMonths\} months`\s*:\s*""/);
 const member=fs.readFileSync('src/lib/data/member.ts','utf8');
 assert.match(member,/rpc\("membership_term_months"\)/);
 assert.match(member,/if \(res\.error\) return null;/);
});

test('the migration leaves nothing setting its own term',()=>{
 const sql=fs.readFileSync('database/migrations/029_membership_term_six_months.sql','utf8');
 assert.match(sql,/'\{"months": 6\}'/,'the stored term must be six months');
 /* It refuses to commit while any granting function still decides for itself. */
 assert.match(sql,/RAISE EXCEPTION 'These still set their own membership term/);
 for(const fn of ['review_application','review_enrollment_payment','admin_save_membership'])
  assert.ok(sql.includes(fn),`${fn} is not covered by the migration`);
 /* Existing members keep their dates: the file must not write to memberships. */
 assert.doesNotMatch(sql,/\b(UPDATE|DELETE FROM|INSERT INTO)\s+(public\.)?memberships\b/i,
  'existing memberships must not be rewritten');
});
