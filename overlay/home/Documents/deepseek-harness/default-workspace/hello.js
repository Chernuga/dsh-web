// Run me with the terminal:  node hello.js
const fs = require('node:fs');
const path = require('node:path');

console.log('Hello from DeepSeek Harness running in your browser!');
fs.writeFileSync(path.join(__dirname, 'hello-output.txt'), new Date().toISOString() + '\n');
