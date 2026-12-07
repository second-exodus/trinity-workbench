'use strict';
// Opens the AI Dashboard when trinity-memory/project/config.json has a dashboardUrl.
const fs = require('node:fs');
const { spawn } = require('node:child_process');

let url = '';
try { url = JSON.parse(fs.readFileSync('trinity-memory/project/config.json', 'utf8')).dashboardUrl || ''; } catch { /* none */ }
if (!/^https?:\/\//.test(url)) process.exit(0);
const [cmd, args] = process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
