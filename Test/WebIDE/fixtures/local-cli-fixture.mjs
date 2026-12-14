// Windows deterministic real-process fixture builder; all outputs stay in caller-owned temp directories.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
export async function buildLocalCliFixture(directory){
 if(process.platform!=='win32')throw Error('Native deterministic CLI acceptance currently requires Windows/.NET Framework csc; macOS is not claimed tested');
 const compiler=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
 if(!existsSync(compiler))throw Error('Fixture compiler not available: '+compiler);
 const executable=path.join(directory,'LocalCliFixture.exe');
 await promisify(execFile)(compiler,['/nologo','/r:System.Web.Extensions.dll','/out:'+executable,fileURLToPath(new URL('./LocalCliFixture.cs',import.meta.url))],{windowsHide:true,timeout:30000});
 return executable;
}
