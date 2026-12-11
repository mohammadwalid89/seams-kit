import {cpSync} from 'node:fs';
for (const n of ['stop','parity','telemetry','readers','think']) cpSync(`dist/packages/${n}/src`, `packages/${n}/dist`, {recursive:true});
