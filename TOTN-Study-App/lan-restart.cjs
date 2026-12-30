const delay = Number(process.argv[2]) || 2000;
const lan = process.argv[3] === '1';
setTimeout(() => {
  try {
    const { spawn } = require('child_process');
    const path = require('path');
    const env = { ...process.env };
    if (lan) env.TOTN_LAN = '1';
    else delete env.TOTN_LAN;
    const child = spawn(process.execPath, [path.resolve(__dirname, 'server.mjs')], {
      env,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch (e) {}
}, delay);