#!/usr/bin/env node
/**
 * Minimal client for the Blender MCP addon (blender-mcp) on 127.0.0.1:9876.
 *
 * The `blender` MCP server is not exposed as a tool in this session, but the
 * addon's transport is plain JSON over TCP, so we speak it directly.
 *
 * Wire format (from C:\blender_mcp\addon\blender_mcp_addon\mcp_to_blender_server.py):
 *   request  = {"type": "execute", "code": "...", "strict_json": true|false}
 *   framing  = json + "\0"   (NULL byte, NOT newline)
 *   response = json + "\0"
 *
 * Usage:
 *   node harness/blender-mcp.mjs ping
 *   node harness/blender-mcp.mjs code "import bpy; print(len(bpy.data.objects))"
 *   node harness/blender-mcp.mjs code-file harness/character/10_build.py
 *
 * Read-only unless the code you send mutates the scene. NEVER save the user's
 * open .blend from here — their session is live and may hold unsaved work.
 */
import net from 'node:net';
import { readFileSync } from 'node:fs';

const HOST = '127.0.0.1';
const PORT = 9876;

export function blenderExecute(code, { timeoutMs = 900000, strictJson = false } = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: HOST, port: PORT });
    let buf = '';
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('blender-mcp timeout after ' + timeoutMs + 'ms')); }, timeoutMs);
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(JSON.stringify({ type: 'execute', code, strict_json: strictJson }) + '\0'));
    sock.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\0');
      if (i >= 0) {
        clearTimeout(timer);
        sock.destroy();
        try { resolve(JSON.parse(buf.slice(0, i))); } catch (e) { reject(new Error('bad json: ' + buf.slice(0, 300))); }
      }
    });
    sock.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

/** Pretty-print whatever the addon sent back, and exit non-zero on an error status. */
export function report(res) {
  const text = JSON.stringify(res, null, 1);
  console.log(text.length > 20000 ? text.slice(0, 20000) + '\n… truncated' : text);
  if (res && res.status && res.status !== 'ok' && res.status !== 'success') process.exitCode = 1;
  return res;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const [cmd, arg] = process.argv.slice(2);
  (async () => {
    if (!cmd || cmd === 'ping') {
      report(await blenderExecute('import bpy; print("ALIVE", bpy.app.version_string, bpy.data.filepath)'));
    } else if (cmd === 'code') {
      report(await blenderExecute(arg));
    } else if (cmd === 'code-file') {
      report(await blenderExecute(readFileSync(arg, 'utf8'), { timeoutMs: 1800000 }));
    } else {
      console.error('usage: blender-mcp.mjs [ping|code <src>|code-file <path>]');
      process.exit(2);
    }
  })().catch((e) => { console.error('ERR', e.message); process.exit(1); });
}
