import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFile,readdir,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
const root=fileURLToPath(new URL("../",import.meta.url));
const gitRaw=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"});
const git=(...args)=>gitRaw(...args).trim();
const hash=value=>createHash("sha256").update(value).digest("hex");
const head=git("rev-parse","HEAD");
assert.equal(git("status","--porcelain"),"","Release candidate must have a clean tracked and untracked working tree");
const dir=join(root,"server","migrations");
const names=(await readdir(dir)).filter(name=>/^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
const migrations=[];
for(const [index,name] of names.entries()){
  assert.equal(Number(name.slice(0,3)),index+1,"Migration sequence must be continuous");
  const contents=(await readFile(join(dir,name),"utf8")).replace(/\r\n/g,"\n");
  migrations.push({version:index+1,name,sha256:hash(contents)});
}
const prior=process.env.RELEASE_BASE_TAG??"v1.0.0";
const oldNames=git("ls-tree","-r","--name-only",prior,"server/migrations").split("\n").filter(name=>name.endsWith(".sql"));
for(const path of oldNames){
  const old=gitRaw("show",`${prior}:${path}`).replace(/\r\n/g,"\n");
  const current=(await readFile(join(root,path),"utf8")).replace(/\r\n/g,"\n");
  assert.equal(current,old,`Applied release migration changed: ${path}`);
}
const locks={};
for(const name of ["server/package-lock.json","client/package-lock.json"]){
  const bytes=await readFile(join(root,name));locks[name]=hash(bytes.toString("utf8").replace(/\r\n/g,"\n"));
}
const report={commit:head,baseline:prior,cleanTree:true,previousMigrationPrefixPreserved:true,migrations,locks};
if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({commit:head,baseline:prior,migrations:migrations.length,cleanTree:true,previousMigrationPrefixPreserved:true},null,2));
