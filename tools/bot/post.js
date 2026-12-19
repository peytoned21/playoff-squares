#!/usr/bin/env node
// Post one message as The Last Digit bot (the morning "issue is out" post). Text from $TEXT, bot id from $GROUPME_BOT_ID.
const https = require('https');
const text = String(process.env.TEXT || '').trim().slice(0, 990), bot = String(process.env.GROUPME_BOT_ID || '').trim();
if (!text || !bot) { console.error('TEXT and GROUPME_BOT_ID are required'); process.exit(1); }
const body = JSON.stringify({ bot_id: bot, text });
const q = https.request('https://api.groupme.com/v3/bots/post', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
  r => { r.resume(); r.on('end', () => { console.log('GroupMe', r.statusCode); if (r.statusCode >= 300) process.exitCode = 1; }); });
q.on('error', e => { console.error(e.message); process.exitCode = 1; }); q.end(body);
