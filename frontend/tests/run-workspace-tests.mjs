import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtemp,rm } from 'node:fs/promises';
import { resolve } from 'node:path';
const directory=await mkdtemp(resolve('.workspace-tests-'));
try{
  const out=resolve(directory,'channel-workspace.test.mjs');
  await build({entryPoints:['tests/channel-workspace.test.ts'],bundle:true,platform:'node',format:'esm',packages:'external',outfile:out});
  const result=spawnSync(process.execPath,['--test',out],{stdio:'inherit'});
  process.exitCode=result.status??1;
}finally{await rm(directory,{recursive:true,force:true});}
