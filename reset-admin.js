'use strict';
// Forgot the admin password? Run: node reset-admin.js  (then open the Admin panel to create a new one)
const db = require('./db');
db.prepare("DELETE FROM settings WHERE key = 'admin_hash'").run();
console.log('Admin password cleared. Open the Admin panel to set a new one.');
