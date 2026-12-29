import 'server-only';
import WebSocket from 'ws';
import {z} from 'zod';
import {FIRST_PROJECT, isProjectId} from '@/lib/playground/projects';
import {captureRun, runCommand} from './run-session';
import {SYNC_ROOT} from '../sync-guest';
import {capturePreview, previewCommand} from './preview-session';
import {exchangeFiles, syncCommand} from './sync-session';
import {RuntimeError, type TerminalProvider, type RuntimeStatus} from '../types';

const API = 'https://api.sprites.dev/v1/sprites/';
const API_VERSION = '2026-12-01';
const MAX_RESPONSE = 64 * 1024;
const status = {
  cold: 'stopped', warm: 'stopped', running: 'running',
  suspended: 'suspended', deleting: 'deleting', error: 'error',
} as const satisfies Record<string, RuntimeStatus>;
const metadata = z.object({
  id: z.string(), name: z.string(), backend: z.literal('sprites_2'),
  status: z.enum(['cold', 'warm', 'running', 'suspended', 'deleting', 'error']),
});
// A fresh Sprite can have an authenticated route with no process attached.
// Reject extra services, commands, grants and public exposure.
const services = z.strictObject({
  http: z.strictObject({
    desired_state: z.literal('running'),
    endpoint: z.strictObject({port: z.literal(8080), protocol: z.literal('http')}),
    exposure: z.literal('authenticated'), grants: z.tuple([]), restart: z.literal('always'),
    internal_url: z.string().optional(), public_url: z.string().optional(),
  }).optional(),
});
const pilot = z.object({
  url_settings: z.object({auth: z.literal('sprite')}),
  services,
  config: z.object({
    // Fly omits unset idle overrides. The platform suspends after 30s by default.
    auto_idle: z.literal([true, 'warm', 'suspend']).optional(), ephemeral_disk: z.literal(false),
    idle_timeout_ms: z.int().min(10_000).max(60_000).nullish(),
  }),
  spend_limit: z.object({
    amount_cents: z.int().positive().max(400), month_spend_cents: z.int().nonnegative().nullable(), reached: z.boolean(),
  }),
});
// Fly gives exact domains precedence over the wildcard. Only allow the
// original offline policy or all three read-only registry exceptions.
// Address rules bypass the policy proxy, even on port 443.
const registries = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'] as const;
const readMethod = z.enum(['GET', 'HEAD']);
const rule = z.discriminatedUnion('action', [
  z.strictObject({domain: z.literal('*'), action: z.literal('deny')}),
  z.strictObject({
    domain: z.enum(registries), action: z.literal('allow'),
    methods: z.tuple([readMethod, readMethod]).refine(([a, b]) => a !== b),
  }),
]);
const egress = z.strictObject({
  rules: z.array(rule).refine(rules => {
    if (rules.length === 1) return rules[0].action === 'deny';
    return rules.length === registries.length + 1 && new Set(rules.map(r => r.domain)).size === rules.length;
  }),
});
// Registry traffic uses the Sprite's injected CA. The proxy allows GET/HEAD
// only, so skip npm's automatic audit POST. Keep packages out of text sync.
function shellCommand(suffix: string) {
  const root = SYNC_ROOT + suffix;
  return ['/bin/bash', '-c', [
    `mkdir -p -m 700 -- ${root} && test ! -L ${root} || exit 1`,
    'export npm_config_registry=https://registry.npmjs.org/ npm_config_audit=false',
    'export PIP_INDEX_URL=https://pypi.org/simple PIP_DISABLE_PIP_VERSION_CHECK=1',
    `venv=/home/sprite/.workspace-python${suffix}`,
    ...(suffix ? [`export HISTFILE=/home/sprite/.workspace-history${suffix} PYTHONUSERBASE="$venv-user"`] : []),
    'if test ! -L "$venv" && { test -x "$venv/bin/pip" || python3 -Im venv "$venv"; }; then',
    '  export VIRTUAL_ENV="$venv" PATH="$venv/bin:$PATH"',
    'else',
    '  export PIP_USER=1',
    'fi',
    `cd -- ${root} && exec /bin/bash -i`,
  ].join('\n')];
}
const result = z.object({
  type: z.literal('exec'), exit_status: z.int(), stdout: z.string().default(''), stderr: z.string().default(''),
  truncated: z.literal(false).optional(), lossy: z.literal(false).optional(),
});

// Report only schema paths and allow-listed types in the private deployment
// log. Never log raw validation messages, credentials, project paths or data.
function misconfigured(stage: 'binding' | 'settings' | 'state' | 'network', input?: unknown, error?: z.ZodError): never {
  const issues = error?.issues.map(({path, code}) => {
    let field: unknown = input;
    for (const key of path) {
      field = field && typeof field === 'object' ? Reflect.get(field, key) : undefined;
    }
    const name = path.join('.');
    const kind = field === null ? 'null' : Array.isArray(field) ? 'array'
      : typeof field === 'boolean' || (typeof field === 'number' && name === 'config.idle_timeout_ms') ? String(field)
      : typeof field === 'string' && ['public', 'sprite', 'private', 'warm', 'suspend', 'cold', 'stop'].includes(field)
        ? field : typeof field;
    return name + '=' + kind + '(' + code + ')';
  });
  console.warn('Workspace server preflight:', stage, issues?.join(', ') ?? '');
  throw new RuntimeError('configuration');
}

function failure(event: unknown, httpStatus: number): never {
  const error = z.object({code: z.string().optional(), error: z.object({code: z.string()}).optional()}).safeParse(event);
  const code = error.data?.error?.code ?? error.data?.code;
  if (code === 'sprite_spend_limit_reached') throw new RuntimeError('budget');
  if (httpStatus === 429 || code === 'org_limit_exceeded' || code === 'rate_limited') throw new RuntimeError('busy');
  if (code === 'exec_timeout' || code === 'operation_timeout') throw new RuntimeError('timeout');
  if (httpStatus === 401 || httpStatus === 403) throw new RuntimeError('access');
  throw new RuntimeError('upstream');
}

// Fly can send an error as the last line of an HTTP 200 response. Bound the
// entire stream, including progress and errors, before parsing any guest data.
async function readReply(response: Response, streaming: boolean): Promise<unknown> {
  if (!response.body) return failure(null, response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE) throw new RuntimeError('upstream');
      body += decoder.decode(value, {stream: true});
    }
    body += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!response.ok) {
    let data: unknown;
    try { data = JSON.parse(body); } catch { /* A proxy may have sent HTML. */ }
    return failure(data, response.status);
  }
  if (!streaming) return JSON.parse(body);
  const lines = body.trim().split(/\r?\n/);
  const events = lines.map(line => JSON.parse(line));
  for (const event of events) {
    if (event?.type === 'error' || event?.error) failure(event, response.status);
  }
  return events[events.length - 1];
}

type Binding = {name: string; id: string; token: string};

export function spritesProvider(binding: Binding, signal: AbortSignal, projectId = FIRST_PROJECT): TerminalProvider {
  // One owner and one machine, but independent working directories. Preserve
  // the original project in place. Additional IDs are validated UUIDs only.
  if (!isProjectId(projectId)) throw new RuntimeError('configuration');
  const suffix = projectId === FIRST_PROJECT ? '' : '-' + projectId;
  const directory = SYNC_ROOT + suffix;
  const cache = '/home/sprite/.workspace-vite' + suffix;
  const base = API + encodeURIComponent(binding.name);
  const headers = {Authorization: 'Bearer ' + binding.token, 'Sprites-Api-Version': API_VERSION};
  async function request(path: '' | '/policy/network' | '/start' | '/stop' | '/exec', payload?: object) {
    const deadline = AbortSignal.timeout(payload ? 38_000 : 6_000);
    try {
      const response = await fetch(base + path, {
        method: payload ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
        headers: {
          ...headers,
          ...(payload && {'Content-Type': 'application/json'}),
        },
        body: payload && JSON.stringify(payload), signal: AbortSignal.any([signal, deadline]),
      });
      return await readReply(response, !!payload);
    } catch (error) {
      if (error instanceof RuntimeError) throw error;
      // A lost response is ambiguous. Never replay a lifecycle change or command.
      throw new RuntimeError(deadline.aborted || signal.aborted ? 'timeout' : 'upstream');
    }
  }

  async function inspect() {
    const raw = await request('');
    const parsed = metadata.safeParse(raw);
    if (!parsed.success) return misconfigured('binding', raw, parsed.error);
    const {data} = parsed;
    if (data.id !== binding.id || data.name !== binding.name) return misconfigured('binding');
    return {raw, state: status[data.status]};
  }

  // Exec also wakes a stopped Sprite. Check the same safeguards on both paths.
  async function preflight() {
    const {raw, state} = await inspect();
    const settings = pilot.safeParse(raw);
    if (!settings.success) return misconfigured('settings', raw, settings.error);
    if (state === 'error' || state === 'deleting') return misconfigured('state');
    const limit = settings.data.spend_limit;
    if (limit.reached || (limit.month_spend_cents !== null && limit.month_spend_cents >= limit.amount_cents)) throw new RuntimeError('budget');
    const policy = await request('/policy/network');
    const network = egress.safeParse(policy);
    if (!network.success) return misconfigured('network', policy, network.error);
    return state;
  }

  function openSession(command: string[] | {id: string; offset: number}, tty: boolean) {
    signal.throwIfAborted();
    const url = new URL(base + '/exec');
    url.protocol = 'wss:';
    if (Array.isArray(command)) {
      for (const arg of command) url.searchParams.append('cmd', arg);
      url.searchParams.set('tty', String(tty));
      url.searchParams.set('stdin', 'true');
      if (tty) {
        url.searchParams.set('env', 'TERM=xterm-256color');
        url.searchParams.set('cols', '80');
        url.searchParams.set('rows', '24');
      }
    } else {
      // Reattach only. Never pass a command or create a fallback shell.
      url.searchParams.set('id', command.id);
      url.searchParams.set('output_offset', String(command.offset));
    }
    return new WebSocket(url, {
      headers, handshakeTimeout: 30_000, followRedirects: false,
      maxPayload: 256 * 1024, perMessageDeflate: false,
    });
  }

  return {
    async getStatus() { return (await inspect()).state; },
    async getOverview() {
      const {raw, state} = await inspect();
      const limit = pilot.safeParse(raw).data?.spend_limit;
      const budget = limit ? {
        limitCents: limit.amount_cents, spentCents: limit.month_spend_cents, reached: limit.reached,
      } : null;
      return {status: state, budget};
    },
    async runProject(workspace, root) {
      await preflight();
      return captureRun(openSession([...runCommand, directory, cache], false), workspace, root, signal);
    },
    async openTerminal(resume) {
      const state = await preflight();
      if (resume && state !== 'running') throw new RuntimeError('offline');
      return openSession(resume ?? shellCommand(suffix), true);
    },
    async syncFiles(changes) {
      // Only an explicit terminal connection should start a stopped VM.
      if (await preflight() !== 'running') throw new RuntimeError('offline');
      return exchangeFiles(openSession([...syncCommand, directory], false), changes, signal);
    },
    async preview() {
      if (await preflight() !== 'running') throw new RuntimeError('offline');
      return capturePreview(openSession([...previewCommand, directory], false), signal);
    },
    async start() {
      if (await preflight() === 'running') return;
      const event = await request('/start', {});
      if (!z.object({type: z.enum(['vm', 'sprite_resumed'])}).safeParse(event).success) throw new RuntimeError('upstream');
    },
    async stop() {
      // A changed budget or policy must not prevent the owner from stopping it.
      if ((await inspect()).state !== 'running') return;
      const event = await request('/stop', {});
      if (!z.object({type: z.literal('sprite_stopped')}).safeParse(event).success) throw new RuntimeError('upstream');
    },
    async exec(argv) {
      await preflight();
      const event = await request('/exec', {argv, stream: false, timeout_ms: 8_000, max_output_bytes: 4096});
      const command = result.safeParse(event).data;
      if (!command) throw new RuntimeError('upstream');
      return {exitCode: command.exit_status, stdout: command.stdout, stderr: command.stderr};
    },
  };
}
