/**
 * One-time Google sign-in that lets the Worker store photos in YOUR Google Drive.
 * Run on your own computer (needs a browser). No packages needed.
 *
 *   node worker-api/scripts/google-auth.mjs <CLIENT_ID> <CLIENT_SECRET>
 *
 * It opens Google's consent page (scope: drive.file = only files this app creates), catches the reply on
 * http://127.0.0.1:<port>, and prints the three `wrangler secret put` commands to run. Nothing is saved to disk.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';

const [clientId, clientSecret] = process.argv.slice(2);
if (!clientId || !clientSecret) {
  console.error('Usage: node worker-api/scripts/google-auth.mjs <CLIENT_ID> <CLIENT_SECRET>');
  console.error('Create them in Google Cloud Console > APIs & Services > Credentials > OAuth client ID > "Desktop app".');
  process.exit(1);
}

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const state = crypto.randomBytes(16).toString('hex');
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/') { res.writeHead(404); res.end(); return; }
  const done = (msg) => { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg); server.close(); };
  if (url.searchParams.get('state') !== state) return done('State mismatch. Run the script again.');
  if (url.searchParams.get('error')) return done(`Google returned: ${url.searchParams.get('error')}`);

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: url.searchParams.get('code') || '',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier
    })
  });
  const body = await tokenRes.json();
  if (!body.refresh_token) {
    console.error('No refresh token returned:', body.error || body);
    return done('Failed: no refresh token. See the terminal.');
  }
  done('Done. You can close this tab and go back to the terminal.');
  console.log('\nSuccess. Now run these from the worker-api folder (paste each value when asked):\n');
  console.log('  npx wrangler secret put GOOGLE_CLIENT_ID');
  console.log('  npx wrangler secret put GOOGLE_CLIENT_SECRET');
  console.log('  npx wrangler secret put GOOGLE_REFRESH_TOKEN\n');
  console.log('GOOGLE_REFRESH_TOKEN value (keep it secret, do not commit it):\n');
  console.log(body.refresh_token + '\n');
});

let redirectUri = '';
server.listen(0, '127.0.0.1', () => {
  redirectUri = `http://127.0.0.1:${server.address().port}`;
  const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  });
  console.log('Opening Google sign-in. If no browser opens, paste this link into one:\n\n' + authUrl + '\n');
  const opener = process.platform === 'win32' ? `start "" "${authUrl}"` : process.platform === 'darwin' ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
  exec(opener, () => {});
});
