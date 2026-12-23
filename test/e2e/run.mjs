#!/usr/bin/env node
/**
 * Installs the packed package in real n8n instances and uses it end to end.
 *
 *   npm run build && npm run test:e2e          every setup below, side by side
 *   node test/e2e/run.mjs --only n8n-3         one of them
 *   node test/e2e/run.mjs --only n8n-3 --keep  leave it running afterwards
 *
 * Needs Docker and openssl. The FlightByte API and Slack are replaced by a stub
 * (stub.mjs) that answers as api.flightbyte.dev inside the test network, so no
 * account, key or credit is involved. Events are signed the way FlightByte does.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const SETUPS = {
	'n8n-2': { image: 'docker.n8n.io/n8nio/n8n:2.50.18' },
	'n8n-3': { image: 'docker.n8n.io/n8nio/n8n:3.7.4' },
	// Postgres, Redis, a worker, and a separate process that takes the webhooks.
	queue: { image: 'docker.n8n.io/n8nio/n8n:3.7.4', queue: true },
};

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const only = process.argv.includes('--only') && process.argv[process.argv.indexOf('--only') + 1];
const keep = process.argv.includes('--keep');

if (!only) {
	const results = await Promise.all(
		Object.keys(SETUPS).map(
			(name) =>
				new Promise((done) => {
					const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--only', name]);
					let output = '';
					child.stdout.on('data', (chunk) => (output += chunk));
					child.stderr.on('data', (chunk) => (output += chunk));
					child.on('close', (code) => {
						console.log(output);
						done(code);
					});
				}),
		),
	);
	process.exit(results.some(Boolean) ? 1 : 0);
}

const { image, queue } = SETUPS[only];
const run = promisify(execFile);
const docker = async (...args) => (await run('docker', args, { maxBuffer: 1e8 })).stdout.trim();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const tag = `fb-n8n-e2e-${only}-${process.pid}`;
const work = mkdtempSync(join(tmpdir(), 'fb-n8n-e2e-'));
const API_KEY = `fb_test_${randomBytes(12).toString('hex')}`;
const SECRET = `whsec_${randomBytes(24).toString('hex')}`;
const PREVIOUS = `whsec_${randomBytes(24).toString('hex')}`;
const PUBLIC_URL = 'https://n8n.example.com';
const FLIGHTBYTE = '@flightbyte/n8n-nodes-flightbyte.';

// ── Workflows: the shipped examples, with a webhook to start them and the stub as Slack

const example = (name) => JSON.parse(readFileSync(join(root, 'examples', `${name}.json`), 'utf8'));
const credential = (id) => ({ flightByteApi: { id, name: id } });
const startNode = (path) => ({
	name: 'Start',
	type: 'n8n-nodes-base.webhook',
	typeVersion: 2,
	position: [0, 0],
	webhookId: randomUUID(),
	parameters: {
		httpMethod: 'POST',
		path,
		responseMode: 'lastNode',
		responseData: 'allEntries',
		options: {},
	},
});

function prepare(workflow, key) {
	for (const node of workflow.nodes) {
		node.id ??= randomUUID();
		if (node.type.startsWith(FLIGHTBYTE)) node.credentials ??= credential('good');
		if (node.type === 'n8n-nodes-base.slack') {
			Object.assign(node, { type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2 });
			node.parameters = {
				method: 'POST',
				url: 'https://api.flightbyte.dev/capture',
				sendBody: true,
				specifyBody: 'json',
				jsonBody: `={{ JSON.stringify({ node: ${JSON.stringify(node.name)}, text: ${node.parameters.text
					.slice(1)
					.split(/(\{\{.*?\}\}(?!\}))/s)
					.map((part) => (part.startsWith('{{') ? `(${part.slice(2, -2)})` : JSON.stringify(part)))
					.join(' + ')} }) }}`,
				options: {},
			};
		}
	}
	return { ...workflow, name: `e2e ${key}` };
}

const alerts = prepare(example('flight-alerts-to-slack'), 'alerts');
const hook = alerts.nodes.find(({ type }) => type.endsWith('flightByteTrigger')).webhookId;
const HOOK_URL = `${PUBLIC_URL}/webhook/${hook}/webhook`;

const listExample = example('watch-flights-from-a-list');
listExample.nodes = listExample.nodes
	.filter(({ name }) => name !== 'Run once')
	.concat(startNode('list'));
listExample.connections.Start = listExample.connections['Run once'];
delete listExample.connections['Run once'];
const create = listExample.nodes.find(({ name }) => name === 'Watch each flight');
create.parameters.webhookUrl = HOOK_URL;
const list = prepare(listExample, 'list');

/** Every other operation in one line, each on the watch the first one lists. */
const WATCH = { __rl: true, mode: 'id', value: "={{ $('Get many').first().json.id }}" };
const steps = [
	[
		'Get flight',
		{
			resource: 'flight',
			operation: 'get',
			carrier: 'TK',
			flightNumber: '1',
			date: '2027-03-14',
			simplify: true,
			additionalFields: { origin: 'IST' },
		},
	],
	[
		'Timeline',
		{
			resource: 'flight',
			operation: 'getTimeline',
			carrier: 'TK',
			flightNumber: '1',
			date: '2027-03-14',
			additionalFields: {},
		},
	],
	[
		'Get many',
		{
			resource: 'watch',
			operation: 'getAll',
			returnAll: true,
			simplify: true,
			filters: { status: 'active' },
		},
	],
	['Get', { resource: 'watch', operation: 'get', watchId: WATCH, simplify: false }],
	[
		'Update',
		{
			resource: 'watch',
			operation: 'update',
			watchId: WATCH,
			updateFields: { delayThresholdMinutes: 15, changeTypes: ['flight.cancelled'] },
		},
	],
	['Pause', { resource: 'watch', operation: 'pause', watchId: WATCH }],
	['Resume', { resource: 'watch', operation: 'resume', watchId: WATCH }],
	['Test', { resource: 'watch', operation: 'sendTestEvent', watchId: WATCH }],
	['Events', { resource: 'watch', operation: 'getEvents', watchId: WATCH, logLimit: 10 }],
	['Deliveries', { resource: 'watch', operation: 'getDeliveries', watchId: WATCH, logLimit: 10 }],
	['Delete', { resource: 'watch', operation: 'delete', watchId: WATCH }],
];
const line = (names) =>
	Object.fromEntries(
		names
			.slice(1)
			.map((name, i) => [names[i], { main: [[{ node: name, type: 'main', index: 0 }]] }]),
	);
const flightByteNode = ([name, parameters], more = {}) => ({
	name,
	type: `${FLIGHTBYTE}flightByte`,
	typeVersion: 1,
	position: [0, 0],
	executeOnce: true,
	parameters,
	...more,
});
const operations = prepare(
	{
		nodes: [startNode('operations'), ...steps.map((step) => flightByteNode(step))],
		connections: line(['Start', ...steps.map(([name]) => name)]),
		settings: { executionOrder: 'v1' },
	},
	'operations',
);
const badKey = prepare(
	{
		nodes: [
			startNode('bad-key'),
			flightByteNode(['Get flight', steps[0][1]], {
				credentials: credential('wrong'),
				onError: 'continueRegularOutput',
			}),
		],
		connections: line(['Start', 'Get flight']),
		settings: { executionOrder: 'v1' },
	},
	'bad key',
);
/** A trigger whose credential has no signing secret. It must not go live. */
const noSecret = prepare(
	{
		nodes: [
			{
				name: 'Trigger',
				type: `${FLIGHTBYTE}flightByteTrigger`,
				typeVersion: 1,
				position: [0, 0],
				webhookId: randomUUID(),
				parameters: {},
				credentials: credential('wrong'),
			},
			{
				name: 'End',
				type: 'n8n-nodes-base.noOp',
				typeVersion: 1,
				position: [200, 0],
				parameters: {},
			},
		],
		connections: line(['Trigger', 'End']),
		settings: { executionOrder: 'v1' },
	},
	'no secret',
);

const CREDENTIALS = {
	good: { apiKey: API_KEY, webhookSecret: SECRET, previousWebhookSecret: PREVIOUS },
	wrong: { apiKey: 'fb_wrong_key', webhookSecret: '' },
};
const OWNER = {
	email: 'e2e@example.com',
	firstName: 'E',
	lastName: 'E',
	password: `Aa1${randomBytes(12).toString('hex')}`,
};

// ── Containers

const containers = [];
let api; // the editor's REST API, and test URLs
let hooks; // where production webhooks go
let control; // the stub's control port

const port = async (name, inner) =>
	`http://${await docker('port', name, String(inner)).then((out) => out.split('\n')[0])}`;

async function start() {
	const [{ filename }] = JSON.parse(
		execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', work], {
			cwd: root,
			stdio: ['ignore', 'pipe', 'ignore'],
		}),
	);
	writeFileSync(
		join(work, 'nodes-package.json'),
		JSON.stringify({
			name: 'installed-nodes',
			private: true,
			dependencies: { '@flightbyte/n8n-nodes-flightbyte': '0.1.0' },
		}),
	);
	copyFileSync(join(here, 'stub.mjs'), join(work, 'stub.mjs'));
	copyFileSync(join(root, 'test/fixtures/tk1-snapshot.json'), join(work, 'snapshot.json'));

	const openssl = (...args) => execFileSync('openssl', args, { cwd: work, stdio: 'ignore' });
	openssl(
		'req',
		'-x509',
		'-newkey',
		'rsa:2048',
		'-nodes',
		'-days',
		'2',
		'-keyout',
		'ca.key',
		'-out',
		'ca.crt',
		'-subj',
		'/CN=FlightByte e2e',
	);
	openssl(
		'req',
		'-newkey',
		'rsa:2048',
		'-nodes',
		'-keyout',
		'api.key',
		'-out',
		'api.csr',
		'-subj',
		'/CN=api.flightbyte.dev',
	);
	writeFileSync(join(work, 'san.cnf'), 'subjectAltName=DNS:api.flightbyte.dev');
	openssl(
		'x509',
		'-req',
		'-in',
		'api.csr',
		'-CA',
		'ca.crt',
		'-CAkey',
		'ca.key',
		'-CAcreateserial',
		'-days',
		'2',
		'-out',
		'api.crt',
		'-extfile',
		'san.cnf',
	);
	execFileSync('chmod', ['-R', 'a+rX', work]);

	await docker('network', 'create', tag);
	await docker('volume', 'create', tag);

	const env = {
		N8N_ENCRYPTION_KEY: randomBytes(16).toString('hex'),
		WEBHOOK_URL: `${PUBLIC_URL}/`,
		N8N_DIAGNOSTICS_ENABLED: 'false',
		N8N_PERSONALIZATION_ENABLED: 'false',
		N8N_SECURE_COOKIE: 'false',
		N8N_RUNNERS_ENABLED: 'true',
		NODE_EXTRA_CA_CERTS: '/work/ca.crt',
		...(queue
			? {
					EXECUTIONS_MODE: 'queue',
					QUEUE_BULL_REDIS_HOST: 'redis',
					DB_TYPE: 'postgresdb',
					DB_POSTGRESDB_HOST: 'postgres',
					DB_POSTGRESDB_USER: 'n8n',
					DB_POSTGRESDB_PASSWORD: 'n8n',
					DB_POSTGRESDB_DATABASE: 'n8n',
				}
			: {}),
	};
	const shared = [
		'--network',
		tag,
		'-v',
		`${tag}:/home/node/.n8n`,
		'-v',
		`${work}:/work:ro`,
		...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
	];
	const service = async (name, args, command = []) => {
		const container = `${tag}-${name}`;
		containers.push(container);
		await docker('run', '-d', '--name', container, ...args, ...command);
		return container;
	};

	const stub = await service(
		'stub',
		[
			'--network',
			tag,
			'--network-alias',
			'api.flightbyte.dev',
			'-p',
			'127.0.0.1::8080',
			'-v',
			`${work}:/work:ro`,
			'-e',
			`API_KEY=${API_KEY}`,
			'--user',
			'root',
			'--entrypoint',
			'node',
		],
		[image, '/work/stub.mjs'],
	);
	control = await port(stub, 8080);
	if (queue) {
		await service('redis', ['--network', tag, '--network-alias', 'redis'], ['redis:7-alpine']);
		const postgres = await service(
			'postgres',
			[
				'--network',
				tag,
				'--network-alias',
				'postgres',
				'-e',
				'POSTGRES_USER=n8n',
				'-e',
				'POSTGRES_PASSWORD=n8n',
			],
			['postgres:16-alpine'],
		);
		// The image restarts Postgres once after its first setup; wait for the second start.
		await until('Postgres', async () => {
			await docker(
				'exec',
				postgres,
				'sh',
				'-c',
				'cat /proc/1/comm | grep -q postgres && pg_isready -U n8n -h 127.0.0.1',
			);
			return true;
		});
	}

	// Where n8n puts packages installed from its Community Nodes screen.
	const target = '/home/node/.n8n/nodes/node_modules/@flightbyte/n8n-nodes-flightbyte';
	await docker(
		'run',
		'--rm',
		'--entrypoint',
		'sh',
		...shared,
		image,
		'-c',
		[
			`mkdir -p ${target}`,
			`tar xzf /work/${filename.replace(/^@/, '').replace('/', '-')} -C ${target} --strip-components 1`,
			'cp /work/nodes-package.json /home/node/.n8n/nodes/package.json',
		].join(' && '),
	);

	const main = await service('main', ['-p', '127.0.0.1::5678', ...shared], [image]);
	api = hooks = await port(main, 5678);
	if (queue) {
		await until('n8n', async () => (await fetch(`${api}/healthz/readiness`)).ok);
		const [, processor] = await Promise.all([
			service('worker', shared, [image, 'worker']),
			service('webhook', ['-p', '127.0.0.1::5678', ...shared], [image, 'webhook']),
		]);
		hooks = await port(processor, 5678);
	}
	await until('n8n', async () => (await fetch(`${api}/healthz/readiness`)).ok);
	await until('the owner', async () => (await rest('POST', '/owner/setup', OWNER)).status === 200);
	const ids = {};
	for (const [name, data] of Object.entries(CREDENTIALS)) {
		ids[name] = (await rest('POST', '/credentials', { name, type: 'flightByteApi', data })).data.id;
	}
	for (const workflow of [alerts, list, operations, badKey, noSecret]) {
		for (const { credentials } of workflow.nodes) {
			if (credentials) credentials.flightByteApi.id = ids[credentials.flightByteApi.name];
		}
		const { data, status } = await rest('POST', '/workflows', workflow);
		if (status !== 200) throw new Error(`Saving ${workflow.name}: ${JSON.stringify(data)}`);
		Object.assign(workflow, { id: data.id, versionId: data.versionId });
		await activate(workflow);
	}
	// Live once the trigger itself turns an unsigned request away.
	await until(
		'the trigger',
		async () => (await post(`${hooks}/webhook/${hook}/webhook`, '{}')).status === 401,
	);
}

async function until(what, ready, seconds = 120) {
	const deadline = Date.now() + seconds * 1000;
	while (Date.now() < deadline) {
		if (await ready().catch(() => false)) return;
		await sleep(400);
	}
	throw new Error(`${what} was not ready within ${seconds} seconds`);
}

async function cleanUp() {
	if (keep) {
		console.log(
			`Still running: ${api}, sign in as ${OWNER.email} with ${OWNER.password} (remove with docker rm -f ${containers.join(' ')}; docker volume rm ${tag}; docker network rm ${tag})`,
		);
		return;
	}
	await docker('rm', '-f', '-v', ...containers).catch(() => {});
	await Promise.all([docker('volume', 'rm', tag), docker('network', 'rm', tag)]).catch(() => {});
	rmSync(work, { recursive: true, force: true });
}

// ── Requests

const post = (url, body, headers = {}) =>
	fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
		body,
	});

const flight = JSON.parse(readFileSync(join(root, 'test/fixtures/tk1-snapshot.json'), 'utf8'));
const event = (over = {}) => ({
	id: `evt_${randomUUID()}`,
	type: 'flight.updated',
	createdAt: new Date().toISOString(),
	subscriptionId: 'sub_e2e0001',
	flightKey: 'TK1:2027-03-14@IST-JFK',
	flight,
	changes: [
		{
			type: 'departure.gate.changed',
			path: 'departure.gate',
			from: 'A11',
			to: 'A22',
			message: 'Departure gate changed from A11 to A22',
		},
	],
	metadata: { bookingRef: 'BK-1042 İstanbul ✈' },
	...over,
});

/** Posts an event the way FlightByte does; `sent` replaces the bytes after signing. */
function deliver(
	value,
	{ secret = SECRET, age = 0, sent, base = `${hooks}/webhook`, headers } = {},
) {
	const raw = JSON.stringify(value);
	const t = Math.floor(Date.now() / 1000) - age;
	const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
	return post(
		`${base}/${hook}/webhook`,
		sent ?? raw,
		headers ?? { 'x-flightbyte-signature': `t=${t},v1=${v1}` },
	);
}

const seen = async () => (await fetch(control)).json();

/** What reached the stub once `count` messages are in, plus a moment for any extra one. */
async function messages(count) {
	const all = [];
	await until(
		'Slack',
		async () => {
			all.push(...(await seen()));
			return all.filter(({ path }) => path === '/capture').length >= count;
		},
		20,
	).catch(() => {});
	await sleep(count === 0 ? 1500 : 700);
	all.push(...(await seen()));
	return all.filter(({ path }) => path === '/capture').map(({ body }) => body);
}

let failures = 0;
function check(label, ok, detail) {
	if (!ok) failures += 1;
	console.log(
		`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : `\n      ${JSON.stringify(detail)?.slice(0, 900)}`}`,
	);
}

let cookie = '';
async function rest(method, path, body) {
	const response = await fetch(`${api}/rest${path}`, {
		method,
		headers: { 'content-type': 'application/json', cookie, 'browser-id': 'e2e' },
		body: body && JSON.stringify(body),
	});
	cookie ||= (response.headers.getSetCookie() ?? []).map((value) => value.split(';')[0]).join('; ');
	const text = await response.text();
	let json;
	try {
		json = JSON.parse(text);
	} catch {
		json = { text };
	}
	return { status: response.status, data: json.data ?? json };
}

async function activate({ id, name, versionId }) {
	const { status, data } = await rest('POST', `/workflows/${id}/activate`, { versionId });
	if (status !== 200) throw new Error(`Activating ${name}: ${JSON.stringify(data)}`);
}

// ── Checks

async function actions() {
	await seen();
	const first = await (await post(`${hooks}/webhook/list`, '{}')).json();
	let requests = await seen();
	const created = requests.filter(({ method }) => method === 'POST');
	check(
		'creates one watch per flight, all for the same trigger',
		created.length === 2 && created.every(({ body }) => body.webhookUrl === HOOK_URL),
		created,
	);
	check(
		'signs them with the secret of the credential',
		created.every(({ body }) => body.secret === SECRET),
	);
	check(
		'sends the key, the leg and the booking',
		created.every(({ headers }) => headers['x-api-key'] === API_KEY) &&
			created[0]?.body.origin === 'ATH' &&
			created[0]?.body.metadata.bookingRef === 'BK-1042',
		created[0],
	);
	check(
		'never puts the key or the secret in workflow data',
		first.length === 2 &&
			![API_KEY, SECRET, SECRET.slice(0, 11)].some((text) => JSON.stringify(first).includes(text)),
		first,
	);

	const second = await (await post(`${hooks}/webhook/list`, '{}')).json();
	requests = await seen();
	check(
		'running again creates and bills nothing',
		requests.every(({ method }) => method === 'GET') &&
			second.every(({ reused }) => reused === true) &&
			second[0].id === first[0].id,
		second,
	);

	const last = await (await post(`${hooks}/webhook/operations`, '{}')).json();
	requests = (await seen()).map(({ method, path }) => `${method} ${path}`);
	const id = first[1].id;
	const expected = [
		'GET /v1/flights/TK/1/2027-03-14?origin=IST',
		'GET /v1/flights/TK/1/2027-03-14/timeline',
		'GET /v1/subscriptions?status=active&limit=200&offset=0',
		`GET /v1/subscriptions/${id}`,
		`PATCH /v1/subscriptions/${id}`,
		`POST /v1/subscriptions/${id}/pause`,
		`POST /v1/subscriptions/${id}/resume`,
		`POST /v1/subscriptions/${id}/test`,
		`GET /v1/subscriptions/${id}/events?limit=10`,
		`GET /v1/subscriptions/${id}/deliveries?limit=10`,
		`DELETE /v1/subscriptions/${id}`,
	];
	check(
		'every other operation calls its endpoint',
		JSON.stringify(requests) === JSON.stringify(expected),
		requests,
	);
	check('delete returns { deleted: true }', JSON.stringify(last) === '[{"deleted":true}]', last);

	const [refused] = await (await post(`${hooks}/webhook/bad-key`, '{}')).json();
	check(
		'explains a wrong API key',
		/did not accept the API key/.test(refused?.error) &&
			!JSON.stringify(refused).includes('fb_wrong_key'),
		refused,
	);
	await seen();
}

async function webhooks() {
	const flights = ['BK-1', 'BK-2', 'BK-3'].map((bookingRef, i) =>
		event({ subscriptionId: `sub_${i}`, metadata: { bookingRef } }),
	);
	const answers = await Promise.all(flights.map((value) => deliver(value)));
	const told = await messages(3);
	check(
		'three watches reach one trigger',
		answers.every(({ status }) => status === 200) &&
			told.length === 3 &&
			['BK-1', 'BK-2', 'BK-3'].every((ref) => told.some(({ text }) => text.includes(ref))),
		[answers.map(({ status }) => status), told],
	);
	check(
		'the message says what changed',
		told[0]?.text.includes('Departure gate changed from A11 to A22'),
		told[0],
	);

	const repeated = event();
	await deliver(repeated);
	const once = await messages(1);
	const again = await deliver(repeated);
	check(
		'a repeated delivery is answered, and told once by the example',
		again.status === 200 && once.length === 1 && (await messages(0)).length === 0,
		once,
	);
	check('non-ASCII text survives', once[0]?.text.includes('İstanbul ✈'), once[0]);

	await deliver(event({ type: 'subscription.test', changes: [], flight: undefined }));
	await deliver(event({ type: 'subscription.suspended', changes: [] }));
	const others = (await messages(2)).map(({ node }) => node).sort();
	check(
		'test and suspended events take their own path',
		JSON.stringify(others) === '["Confirm the test event","Warn about the watch"]',
		others,
	);
	const ignored = await deliver(event({ type: 'subscription.completed' }));
	check('an event that is not selected gets a 204', ignored.status === 204, ignored.status);
	const old = await deliver(event(), { secret: PREVIOUS });
	check(
		'the previous secret is still accepted',
		old.status === 200 && (await messages(1)).length === 1,
		old.status,
	);

	const good = event();
	const refused = await Promise.all([
		deliver(good, { headers: {} }),
		deliver(good, { headers: { 'x-flightbyte-signature': 'nonsense' } }),
		deliver(good, { secret: 'whsec_wrong' }),
		deliver(good, { age: 600 }),
		deliver(good, { sent: JSON.stringify(good).replace('A22', 'A23') }),
		deliver(good, { sent: JSON.stringify(good, null, 1) }),
	]);
	check(
		'missing, malformed, wrong, old, changed and re-written deliveries get a 401',
		refused.every(({ status }) => status === 401),
		refused.map(({ status }) => status),
	);
	check('none of them starts the workflow', (await messages(0)).length === 0);
}

async function editor() {
	const test = (data) =>
		rest('POST', '/credentials/test', {
			credentials: { id: '', name: 'x', type: 'flightByteApi', data },
		});
	const [good, bad] = [await test({ apiKey: API_KEY }), await test({ apiKey: 'fb_wrong_key' })];
	check(
		'the credential test accepts a good key and refuses a bad one',
		good.data.status === 'OK' && bad.data.status === 'Error',
		[good, bad],
	);
	const requests = await seen();
	check(
		'the credential test only reads',
		requests.length >= 2 &&
			requests.every(({ method, path }) => `${method} ${path}` === 'GET /v1/subscriptions?limit=1'),
		requests,
	);

	const trigger = noSecret.nodes[0].webhookId;
	let reason;
	// Activated with the others at the start. n8n tries a few times, then says why it gave up.
	await until(
		'the activation error',
		async () => {
			reason = await rest('GET', `/workflows/${noSecret.id}/publication-status`);
			return JSON.stringify(reason.data ?? '').includes('Signing Secret');
		},
		45,
	).catch(() => {});
	const dead = await post(`${hooks}/webhook/${trigger}/webhook`, '{}');
	check(
		'a trigger without a signing secret does not go live, and n8n shows why',
		JSON.stringify(reason.data ?? '').includes('Signing Secret') && dead.status === 404,
		[reason, dead.status],
	);
	await rest('POST', `/workflows/${noSecret.id}/deactivate`, {});

	const { data: workflow } = await rest('GET', `/workflows/${alerts.id}`);
	const before = await deliver(event(), { base: `${api}/webhook-test` });
	const listening = await rest('POST', `/workflows/${alerts.id}/run`, {
		workflowData: workflow,
		triggerToStartFrom: { name: 'FlightByte Trigger' },
	});
	const unsigned = await deliver(event(), { base: `${api}/webhook-test`, headers: {} });
	const signed = await deliver(event(), { base: `${api}/webhook-test` });
	const after = await until(
		'the test URL to close',
		async () => (await deliver(event(), { base: `${api}/webhook-test` })).status === 404,
		15,
	).then(
		() => 404,
		() => 'still open',
	);
	check(
		'the test URL: closed, then open for one signed event, then closed',
		before.status === 404 &&
			listening.data.waitingForWebhook === true &&
			unsigned.status === 401 &&
			signed.status === 200 &&
			after === 404,
		[before.status, listening, unsigned.status, signed.status, after],
	);
	await messages(0);

	await rest('POST', `/workflows/${alerts.id}/deactivate`, {});
	const off = await until(
		'the production URL to close',
		async () => (await deliver(event())).status === 404,
		15,
	).then(
		() => 404,
		() => 'still open',
	);
	await activate(alerts);
	await until(
		'the production URL',
		async () => (await deliver(event({ type: 'subscription.completed' }))).status === 204,
		15,
	).catch(() => {});
	await seen();
	const on = await deliver(event());
	const told = await messages(1);
	check(
		'deactivated, the production URL answers 404; reactivated, the same URL works',
		off === 404 && on.status === 200 && told.length === 1,
		[off, on.status, told],
	);
}

const started = Date.now();
console.log(`${only}: ${image}${queue ? ' (queue mode)' : ''}`);
try {
	await start();
	console.log(`  started in ${Math.round((Date.now() - started) / 1000)} s`);
	await actions();
	await webhooks();
	await editor();
} catch (error) {
	failures += 1;
	console.log(`  ✗ ${error.stack}`);
	for (const name of containers) {
		console.log(
			`--- ${name}\n${await run('docker', ['logs', '--tail', '25', name]).then(({ stdout, stderr }) => stdout + stderr, String)}`,
		);
	}
} finally {
	await cleanUp();
}
console.log(
	failures
		? `  ${failures} failed`
		: `  all passed in ${Math.round((Date.now() - started) / 1000)} s`,
);
process.exit(failures ? 1 : 0);
