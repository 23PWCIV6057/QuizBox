'use strict';

const http = require('http');
const { handleRequest, getLanIps } = require('./lib/app');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';

const server = http.createServer((req, res) => {
  handleRequest(req, res);
});

server.listen(PORT, HOST, () => {
  const ips = getLanIps();
  const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
  console.log('\n=================================================');
  console.log('  QuizBox — Offline-First Classroom Quiz Server');
  console.log('=================================================');
  console.log(`  Teacher Admin : http://localhost:${PORT}/admin`);
  console.log(`  Student Join  : http://localhost:${PORT}/join`);
  if (ips.length > 0) {
    console.log('\n  LAN / Hotspot Addresses (share with students):');
    for (const item of ips) {
      console.log(`    • http://${item.ip}:${PORT}  (${item.iface})`);
    }
  }
  console.log(`\n  Dependencies  : 0 external npm packages`);
  console.log(`  Memory (RSS)  : ${rssMb} MB`);
  console.log('=================================================\n');
});
