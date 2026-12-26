'use strict';
/*
 * The hand-written half of Bentrix's JavaScript client: the connection and everything that does not
 * change when a capability is added (generated.js is the rest, from the catalogue). It speaks MCP
 * revision 2026-07-28 over Streamable HTTP with Node's own fetch (Node 18 and later): every request is
 * its own POST carrying the protocol version, the client's identity and its (empty) capabilities in
 * _meta - the same wire as the Python client's _runtime.py, field for field.
 *
 * connect() finds the running application through endpoint.json in Bentrix's agents folder, pairs with
 * it through local.secret under a name of this process, and connects with the token it gets.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROTOCOL_VERSION = '2026-07-28';
const CLIENT_NAME = 'bentrix-node-sdk';
const CLIENT_VERSION = '0.1.0';
const ENDPOINT_FILE = 'endpoint.json';
const SECRET_FILE = 'local.secret';
/** A signed-in Bentrix keeps its endpoint and secret in the account's own folder and says where in this file, in the folder above. */
const POINTER_FILE = 'agents-folder.json';
// **Busy, try again**: the JSON-RPC code Bentrix answers when it refused a request BEFORE doing
// anything with it — one program's 20 calls a second spent, too many connections or streams, a task
// it could not read in time. Nothing ran, so the same request is sent again after the wait the
// answer names (retryAfterMs, a second when none), at most BUSY_RETRIES times and each wait at most
// BUSY_WAIT_MAX_MS; then the refusal is thrown. An order is never sent twice by this.
const BUSY = -40001;
const BUSY_RETRIES = 10;
const BUSY_WAIT_MAX_MS = 5000;

function busyWaitMs(data) {
  const ms = data && typeof data.retryAfterMs === 'number' && data.retryAfterMs > 0 ? data.retryAfterMs : 1000;
  return Math.min(ms, BUSY_WAIT_MAX_MS);
}

class BentrixError extends Error {}
/** A JSON-RPC error: the request itself was refused. */
class RpcError extends BentrixError {
  constructor(code, message, data) {
    super(`[${code}] ${message}`);
    this.code = code;
    this.data = data;
  }
}
/**
 * A tool ran and answered isError: the product's own sentence, verbatim. `machine` is the server's
 * word for the kind (busy, expired, insufficient_scope...) when it gave one.
 */
class ToolError extends BentrixError {
  constructor(tool, message, machine) {
    super(`${tool}: ${message}`);
    this.tool = tool;
    this.machine = machine;
  }
}
/**
 * A stream's clock went back behind the cursor (a laboratory's rewind): what came after it will come
 * again. `watch` ends with this rather than handing those items twice as if new; `cursor` is where to
 * read on from (`after`).
 */
class Rewound extends BentrixError {
  constructor(uri, cursor) {
    super(`${uri}: the workbench's clock went back; read on from ${cursor}`);
    this.uri = uri;
    this.cursor = cursor;
  }
}
/** A stream's call answered with one of these is asked again, after a pause. */
const PASSING = ['busy', 'expired'];
const PASSING_TRIES = 5;
const PASSING_PAUSE_MS = 500;
/**
 * **A call ran out of time** (the client's timeout, or a job's allowance). The request may have left the socket, so it may have been carried
 * out: an order may be in the book. It is never sent again - read the book before sending an order again.
 */
class CallTimeout extends BentrixError {
  constructor(message) {
    super(message);
    this.name = 'TimeoutError';
  }
}
class NotRunning extends BentrixError {}
class PairingRefused extends BentrixError {}
class IncompatibleCatalogue extends BentrixError {}
class JobFailed extends BentrixError {}

/**
 * A call that asks the server to wait is given that long and 15 s more (found 2026-11-02: wait_for
 * beyond the client's own timeout ended in the client before the server could answer).
 */
const LONG_POLL_MARGIN_MS = 15000;
function requestTimeoutMs(base, args) {
  const wait = args && args.timeout_ms;
  return typeof wait === 'number' ? Math.max(base, wait + LONG_POLL_MARGIN_MS) : base;
}

/**
 * Leave out what is null or undefined, so the server's own default applies. A figure that is not a number is refused: JSON.stringify writes NaN and
 * an infinity as null, and an order whose stop came out NaN went out with no stop.
 */
function plain(args) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) if (v !== null && v !== undefined) out[k] = finite(k, v);
  return out;
}

/** `v`, every number in it a number. */
function finite(k, v) {
  if (typeof v === 'number' && !Number.isFinite(v)) throw new BentrixError(`${k} is not a number (${v})`);
  if (v !== null && typeof v === 'object') for (const [n, x] of Object.entries(v)) finite(Array.isArray(v) ? `${k}[${n}]` : `${k}.${n}`, x);
  return v;
}

/** A header value, or the standard Base64 sentinel when plain ASCII cannot carry it. */
function headerValue(v) {
  const safe = /^[\x20-\x7e]*$/.test(v) && v === v.trim() && !(v.startsWith('=?base64?') && v.endsWith('?='));
  return safe ? v : `=?base64?${Buffer.from(v, 'utf8').toString('base64')}?=`;
}

/**
 * A workbench's address stands for its three parts: `bench` given as a
 * `bentrix://<home>/<owner>/bench/<name>` address, or a workbench object (its `uri`), fills `home`, `owner` and
 * `bench`. Parts given as before are left as they are.
 */
function fromAddress(values) {
  const v = values.bench && typeof values.bench === 'object' ? values.bench.uri : values.bench;
  if (typeof v !== 'string' || !v.startsWith('bentrix://')) return values;
  const parts = v.slice('bentrix://'.length).split('/');
  if (parts.length < 4 || parts[2] !== 'bench') return values;
  return { ...values, home: parts[0], owner: parts[1], bench: parts[3] };
}

/** The RFC 6570 subset the catalogue uses: {name} and {?a,b}. A null optional is left out. */
function expandTemplate(template, vars) {
  const values = fromAddress(plain(vars));
  const scalar = (v) => (typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v));
  return template.replace(/\{([?&]?)([^}]+)\}/g, (_, op, names) => {
    if (op) {
      const pairs = names.split(',').filter((n) => n in values).map((n) => `${n}=${encodeURIComponent(scalar(values[n]))}`);
      return pairs.length ? op + pairs.join('&') : '';
    }
    if (!(names in values)) throw new Error(`the URI template ${template} needs ${names}`);
    return encodeURIComponent(scalar(values[names]));
  });
}

/** A long operation: wait() answers its result once it completes (the person may act first). */
/**
 * **An argument object under the wire's names**: the generated methods take JavaScript's own camelCase keys (`expiresMs`), and the wire's are what is sent
 * (`expires_ms`). The wire's own spelling is still accepted for one MINOR and warns once - a `DeprecationWarning` naming the new one.
 */
const warned = new Set();
function rekey(args, table) {
  if (args === null || args === undefined || typeof args !== 'object') return args;
  const wire = new Set(Object.values(table));
  const out = {};
  for (const [key, value] of Object.entries(args)) {
    if (Object.prototype.hasOwnProperty.call(table, key)) {
      out[table[key]] = value;
    } else {
      if (wire.has(key) && !warned.has(key)) {
        warned.add(key);
        const use = Object.keys(table).find((c) => table[c] === key);
        process.emitWarning(`the argument '${key}' is deprecated: use '${use}'`, 'DeprecationWarning', 'BENTRIX_ARGUMENT_NAME');
      }
      out[key] = value;
    }
  }
  return out;
}

/** The call's own deadline, and the caller's signal when it gave one: whichever comes first ends the request (a cancelled call may have been carried out and is never sent again). */
function withSignal(timeoutMs, signal) {
  const deadline = AbortSignal.timeout(timeoutMs);
  if (!signal) return deadline;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([deadline, signal]);
  const both = new AbortController();
  for (const s of [deadline, signal]) {
    if (s.aborted) both.abort(s.reason);
    else s.addEventListener('abort', () => both.abort(s.reason), { once: true });
  }
  return both.signal;
}

class Job {
  constructor(client, handle, result) {
    this._c = client;
    this.handle = handle;
    this._result = result;
  }

  async status() {
    return this.handle === null ? { status: 'completed' } : this._c.call('job_get', { job: this.handle });
  }

  async cancel() {
    if (this.handle !== null) await this._c.call('job_cancel', { job: this.handle });
  }

  async wait({ timeoutMs, pollMs = 500 } = {}) {
    if (this.handle === null) return this._result;
    const deadline = timeoutMs === undefined ? null : Date.now() + timeoutMs;
    for (;;) {
      const st = await this.status();
      if (st.status === 'completed') return st.result ?? {};
      if (st.status === 'failed' || st.status === 'cancelled') throw new JobFailed(`job ${this.handle} ${st.status}: ${st.message ?? ''}`);
      if (deadline !== null && Date.now() >= deadline) throw new CallTimeout(`job ${this.handle} is still ${st.status}`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
}

function parseVersion(text) {
  const p = String(text).split('.');
  if (p.length !== 3 || !p.every((x) => /^\d+$/.test(x))) throw new IncompatibleCatalogue(`${text} is not a version major.minor.patch`);
  return p.map(Number);
}

/** One Bentrix endpoint. Subclassed by the generated Bentrix. */
class Client {
  constructor(url, token, { catalogueVersion, timeoutMs = 60000 } = {}) {
    this.url = url;
    this._token = token;
    this._timeoutMs = timeoutMs;
    this.catalogueVersion = catalogueVersion;
    this._id = 0;
  }

  // One request, sent again while Bentrix answers busy (BUSY): it ran nothing.
  async _rpc(method, params, name, timeoutMs, signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this._rpcOnce(method, params, name, timeoutMs, signal);
      } catch (e) {
        if (!(e instanceof RpcError) || e.code !== BUSY || attempt >= BUSY_RETRIES) throw e;
        await new Promise((r) => setTimeout(r, busyWaitMs(e.data)));
      }
    }
  }

  async _rpcOnce(method, params, name, timeoutMs, signal) {
    const body = {
      jsonrpc: '2.0',
      id: ++this._id,
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': PROTOCOL_VERSION,
          'io.modelcontextprotocol/clientInfo': { name: CLIENT_NAME, version: CLIENT_VERSION },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    };
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': PROTOCOL_VERSION,
      'Mcp-Method': method,
      Authorization: `Bearer ${this._token}`,
    };
    if (name !== undefined) headers['Mcp-Name'] = headerValue(name);
    const allowance = timeoutMs || this._timeoutMs;
    let resp;
    let text;
    try {
      resp = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal: withSignal(allowance, signal) });
      text = await resp.text();
    } catch (e) {
      // The caller's own signal is the caller's to read; the deadline is said in words.
      if (e && e.name === 'TimeoutError' && !(signal && signal.aborted)) {
        throw new CallTimeout(`${name === undefined ? method : `${method} ${name}`} did not answer in ${allowance / 1000} s; it may have been carried out - read the book`);
      }
      throw e;
    }
    let message;
    if ((resp.headers.get('content-type') || '').startsWith('text/event-stream')) {
      message = readSse(text, body.id);
    } else {
      try {
        message = JSON.parse(text);
      } catch (_) {
        throw new RpcError(resp.status, `HTTP ${resp.status} with no JSON-RPC body`);
      }
    }
    if (message.error) throw new RpcError(message.error.code ?? resp.status, message.error.message ?? '', message.error.data);
    return message.result;
  }

  /** A tool by its wire name; null and undefined arguments are left out. */
  async call(name, args, opts) {
    const a = plain(args);
    const res = await this._rpc('tools/call', { name, arguments: a }, name, requestTimeoutMs(this._timeoutMs, a), opts && opts.signal);
    if (res.resultType === 'input_required') throw new BentrixError(`${name} needs input this client cannot give; answer it in Bentrix's window`);
    const text = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (res.isError) throw new ToolError(name, text || 'the tool failed', (res._meta || {})['bentrix/machine']);
    if (res.structuredContent !== undefined && res.structuredContent !== null) return res.structuredContent;
    try {
      return text ? JSON.parse(text) : {};
    } catch (_) {
      return {};
    }
  }

  /** A long operation: a Job whether the server answered at once or with a handle. */
  async callJob(name, args, opts) {
    const raw = await this.call(name, args, opts);
    const keys = Object.keys(raw || {});
    return keys.length === 1 && keys[0] === 'job' && typeof raw.job === 'string' ? new Job(this, raw.job) : new Job(this, null, raw);
  }

  async _readUri(uri, signal) {
    const res = await this._rpc('resources/read', { uri }, uri, undefined, signal);
    const contents = res.contents || [];
    if (!contents.length || typeof contents[0].text !== 'string') throw new BentrixError(`${uri} answered no text content`);
    return JSON.parse(contents[0].text);
  }

  readResource(template, vars, opts) {
    return this._readUri(expandTemplate(template, vars), opts && opts.signal);
  }

  /** Every page of a cursor-paged resource: next is the URI of the following page. */
  async *readPages(template, vars, opts) {
    let uri = expandTemplate(template, vars);
    while (uri) {
      const page = await this._readUri(uri, opts && opts.signal);
      yield page;
      uri = page.next;
    }
  }

  /**
   * Items of a stream, forever: wait_for long-polls, a page is { items, next }. A call answered busy
   * or expired is asked again (five times, half a second apart); a page saying rewound ends the stream
   * with Rewound, carrying the cursor to read on from (the strict audit of 2026-11-04, S3/S4).
   */
  async *watch(template, vars, { after, timeoutMs = 30000, signal } = {}) {
    // The stream is read forever, so a wait that returns at once would ask the server again at once without end.
    if (!(timeoutMs >= 1)) throw new RangeError("a stream's wait of zero would ask Bentrix again at once and never rest: give timeoutMs of at least 1");
    const uri = expandTemplate(template, vars);
    let cursor = after;
    for (;;) {
      let page;
      for (let attempt = 0; ; attempt++) {
        try {
          page = await this.call('wait_for', { uri, timeout_ms: timeoutMs, after: cursor }, { signal });
          break;
        } catch (e) {
          if (!(e instanceof ToolError) || !PASSING.includes(e.machine) || attempt >= PASSING_TRIES - 1) throw e;
          await new Promise((r) => setTimeout(r, PASSING_PAUSE_MS));
        }
      }
      for (const item of page.items || []) yield item;
      if (page.next !== undefined && page.next !== null) cursor = page.next;
      if (page.rewound) throw new Rewound(uri, cursor);
    }
  }

  /** Refuse a server on another major line of the catalogue. */
  async verifyCatalogue() {
    const me = await this.call('agent_whoami', {});
    const server = me.catalogue_version;
    if (parseVersion(server)[0] !== parseVersion(this.catalogueVersion)[0]) {
      throw new IncompatibleCatalogue(`this SDK was generated from catalogue ${this.catalogueVersion}; the server's is ${server}`);
    }
    return server;
  }

  close() {}
}

// `using client = await connect()` (Node 20+, TypeScript 5.2+): the client holds nothing that waits, so closing is nothing to await.
if (typeof Symbol.dispose === 'symbol') Client.prototype[Symbol.dispose] = function dispose() { this.close(); };
if (typeof Symbol.asyncDispose === 'symbol') Client.prototype[Symbol.asyncDispose] = async function asyncDispose() { this.close(); };

/** The final response on a request-scoped event stream; notifications before it are ignored. */
function readSse(text, id) {
  let data = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === '') {
      if (data.length) {
        try {
          const msg = JSON.parse(data.join('\n'));
          if (msg.id === id && ('result' in msg || 'error' in msg)) return msg;
        } catch (_) {
          /* not ours */
        }
      }
      data = [];
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart());
    }
  }
  throw new BentrixError('the stream ended without a response');
}

/** The folder Bentrix writes its endpoint and secret into - user_dir(Data, "agents"), as the application has it. */
function agentsDir() {
  if (process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, 'BENTRIX', 'agents');
  if (process.env.HOME) return path.join(process.env.HOME, '.local', 'share', 'bentrix', 'agents');
  return 'bentrix-agents';
}

/**
 * The agents folder of the running application: the folder its pointer names, else agentsDir(). A signed-in Bentrix keeps
 * endpoint.json and local.secret in the account's own folder and writes agents-folder.json {folder, pid} (no secret) at the
 * well-known folder; the pointer is followed only while its process lives and the folder holds an endpoint file.
 */
function currentAgentsDir() {
  const wellKnown = agentsDir();
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(wellKnown, POINTER_FILE), 'utf8'));
    if (typeof doc.folder === 'string' && doc.folder && Number.isInteger(doc.pid) && fs.statSync(path.join(doc.folder, ENDPOINT_FILE)).isFile()) {
      try {
        process.kill(doc.pid, 0);
      } catch (e) {
        if (e.code === 'ESRCH') return wellKnown;
      }
      return doc.folder;
    }
  } catch (_) {
    /* no pointer, or one that does not read */
  }
  return wellKnown;
}

function readEndpoint(folder) {
  const file = path.join(folder, ENDPOINT_FILE);
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    throw new NotRunning(`Bentrix is not running: there is no readable ${ENDPOINT_FILE} in ${folder}`);
  }
  if (typeof doc.url !== 'string' || !doc.url.startsWith('http://127.0.0.1:') || !Number.isInteger(doc.pid)) throw new NotRunning(`Bentrix is not running: ${file} is not an endpoint file`);
  try {
    process.kill(doc.pid, 0);
  } catch (e) {
    if (e.code === 'ESRCH') throw new NotRunning(`Bentrix is not running: ${file} is stale (process ${doc.pid} has ended)`);
  }
  return doc;
}

function readSecret(folder) {
  let secret;
  try {
    secret = fs.readFileSync(path.join(folder, SECRET_FILE), 'utf8').trim();
  } catch (_) {
    throw new PairingRefused(`there is no readable ${SECRET_FILE} in ${folder}: Bentrix writes it at every start`);
  }
  if (!secret) throw new PairingRefused(`${SECRET_FILE} is empty`);
  return secret;
}

/** The name this process pairs under: BENTRIX_AGENT_NAME, else the script's name. */
function defaultName() {
  if ((process.env.BENTRIX_AGENT_NAME || '').trim()) return process.env.BENTRIX_AGENT_NAME.trim();
  const script = process.argv[1] ? path.basename(process.argv[1]) : '';
  return script ? `${CLIENT_NAME} (${script})` : CLIENT_NAME;
}

/** Present the secret to <url>/pair and answer the token. The secret travels in this one body. */
async function pair(url, secret, name) {
  const resp = await fetch(url.replace(/\/$/, '') + '/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, client: { name } }) });
  let doc = {};
  try {
    doc = await resp.json();
  } catch (_) {
    /* no body */
  }
  if (!resp.ok) {
    const code = doc.error?.code ?? '';
    if (code === 'wrong_secret') throw new PairingRefused('Bentrix refused the secret in the secret file: it writes a new secret at every start');
    throw new PairingRefused(`Bentrix answered the pairing request with HTTP ${resp.status} ${code}: ${doc.error?.message ?? ''}`);
  }
  if (typeof doc.token !== 'string' || !doc.token) throw new PairingRefused('Bentrix answered the pairing request with no token');
  return doc.token;
}

/** The key to present, if there is one: `key` if it is not blank, else BENTRIX_AGENT_KEY. A key is the bearer itself: nothing is paired and local.secret is not read. */
function keyOf(key) {
  const given = typeof key === 'string' ? key.trim() : '';
  return given || (process.env.BENTRIX_AGENT_KEY || '').trim();
}

/** Whether a key is for an agent on another computer (`bxr_...`): the engine library carries it over the sealed link, and it is never presented as a bearer. */
function isRemoteKey(key) {
  return keyOf(key).startsWith('bxr_');
}

/** Find the running application and get a token: { url, token }. With a key (given, or BENTRIX_AGENT_KEY) the key is the token and nothing is paired; a key for another
 * computer (`bxr_...`) goes through the engine library's link (`bx_link_open`), and the answer is the loopback door of that link. */
async function discover({ agentsFolder, name, key } = {}) {
  if (isRemoteKey(key)) return require('../index.js')._linkOpen(keyOf(key));
  const folder = agentsFolder || currentAgentsDir();
  const { url } = readEndpoint(folder);
  const presented = keyOf(key);
  if (presented) return { url, token: presented };
  return { url, token: await pair(url, readSecret(folder), name || defaultName()) };
}

module.exports = {
  Client, Job, plain, rekey, expandTemplate, agentsDir, currentAgentsDir, readEndpoint, readSecret, pair, discover, defaultName,
  BentrixError, RpcError, ToolError, CallTimeout, Rewound, NotRunning, PairingRefused, IncompatibleCatalogue, JobFailed,
  PROTOCOL_VERSION, ENDPOINT_FILE, SECRET_FILE, POINTER_FILE, BUSY, BUSY_RETRIES, BUSY_WAIT_MAX_MS,
};
