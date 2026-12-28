import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtemp,rm } from 'node:fs/promises';
import { resolve } from 'node:path';
const directory=await mkdtemp(resolve('.workspace-tests-'));
try{
  const entries=['tests/channel-workspace.test.ts','tests/episode-handoff.test.ts','tests/voice-preview.test.ts'];
  await build({entryPoints:entries,bundle:true,platform:'node',format:'esm',packages:'external',outdir:directory,outExtension:{'.js':'.mjs'}});
  const result=spawnSync(process.execPath,['--test',...entries.map(entry=>resolve(directory,entry.split('/').at(-1).replace('.ts','.mjs')))],{stdio:'inherit'});
  process.exitCode=result.status??1;
}finally{await rm(directory,{recursive:true,force:true});}
