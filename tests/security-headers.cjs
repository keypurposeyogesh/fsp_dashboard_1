const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const mod={exports:{}};new Function('exports','module',ts.transpileModule(fs.readFileSync('src/lib/content-security-policy.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(mod.exports,mod);
const {contentSecurityPolicy}=mod.exports;
test('production scripts require a nonce and connect only to the configured backend',()=>{
  const policy=contentSecurityPolicy('test-nonce','https://project.supabase.co');
  assert.match(policy,/script-src 'self' 'nonce-test-nonce' 'strict-dynamic'/);
  assert.match(policy,/connect-src 'self' https:\/\/project.supabase.co wss:\/\/project.supabase.co;/);
  assert.match(policy,/frame-ancestors 'none'/);assert.match(policy,/object-src 'none'/);
  const scripts=policy.split(';').find(part=>part.trim().startsWith('script-src'));
  assert.doesNotMatch(scripts,/unsafe-inline|unsafe-eval/);
});
test('development eval is explicit and invalid backend configuration cannot inject directives',()=>{
  assert.match(contentSecurityPolicy('n','http://localhost:54321',true),/'unsafe-eval'/);
  assert.doesNotMatch(contentSecurityPolicy('n','https://example.com; script-src *'),/script-src \*/);
});
