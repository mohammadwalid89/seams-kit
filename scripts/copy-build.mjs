import {cpSync} from 'node:fs';
for (const n of ['stop','parity','telemetry','readers']) cpSync(`dist/packages/${n}/src`, `packages/${n}/dist`, {recursive:true});
