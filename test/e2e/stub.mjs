/**
 * Stands in for api.flightbyte.dev inside the test network, and for Slack.
 * It keeps the watches it is given, so paging, reuse and deletion are real.
 * Runs in a container; the test reads what arrived from the control port.
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const snapshot = JSON.parse(readFileSync('/work/snapshot.json', 'utf8'));
const API_KEY = process.env.API_KEY;
const seen = [];
let watches = [];
let counter = 0;

const view = ({ secret, ...watch }) => ({
	...watch,
	secretHint: `${secret.slice(0, 11)}...${secret.slice(-4)}`,
});

function answer(method, url, headers, body) {
	const path = url.pathname.replace(/^\/v1/, '');
	if (path === '/capture') return [200, {}];
	if (headers['x-api-key'] !== API_KEY) {
		return [
			401,
			{ statusCode: 401, error: 'Unauthorized', message: 'Invalid, revoked or expired API key.' },
		];
	}
	if (path.startsWith('/flights/')) {
		if (path.includes('/9999/'))
			return [404, { statusCode: 404, message: 'TK9999 did not operate.' }];
		if (path.endsWith('/timeline')) {
			return [
				200,
				{
					flightKey: snapshot.flightKey,
					count: 1,
					data: [{ occurredAt: 'now', title: 'Gate', events: [] }],
				},
			];
		}
		return [200, { ...snapshot, cached: false }];
	}
	if (path === '/subscriptions' && method === 'POST') {
		const { origin, ...rest } = body;
		const watch = {
			id: `sub_e2e${String(++counter).padStart(4, '0')}`,
			status: 'active',
			flightKey: `${body.carrier}${body.flightNumber}:${body.date}@${origin ?? 'IST'}-JFK`,
			createdAt: new Date().toISOString(),
			deliveredCount: 0,
			failedCount: 0,
			...rest,
		};
		watches.unshift(watch);
		return [201, { ...watch, reused: false, flight: snapshot }];
	}
	if (path === '/subscriptions') {
		const query = Object.fromEntries(url.searchParams);
		const [limit, offset] = [Number(query.limit ?? 25), Number(query.offset ?? 0)];
		const found = watches.filter((watch) =>
			['carrier', 'flightNumber', 'date', 'status'].every(
				(key) => !query[key] || watch[key] === query[key],
			),
		);
		return [
			200,
			{ total: found.length, limit, offset, data: found.slice(offset, offset + limit).map(view) },
		];
	}
	const [, , id, action] = path.split('/');
	const watch = watches.find((candidate) => candidate.id === id);
	if (!watch) return [404, { statusCode: 404, message: `Subscription "${id}" not found.` }];
	if (method === 'DELETE') {
		watches = watches.filter((candidate) => candidate !== watch);
		return [204];
	}
	if (method === 'PATCH') Object.assign(watch, body);
	if (action === 'pause') watch.status = 'paused';
	if (action === 'resume') watch.status = 'active';
	if (action === 'test') return [200, { eventId: 'evt_test' }];
	if (action === 'events' || action === 'deliveries')
		return [200, { count: 1, data: [{ id: `evt_${action}` }] }];
	return [method === 'POST' ? 201 : 200, view(watch)];
}

https
	.createServer(
		{ key: readFileSync('/work/api.key'), cert: readFileSync('/work/api.crt') },
		(req, res) => {
			let raw = '';
			req.on('data', (chunk) => (raw += chunk));
			req.on('end', () => {
				const url = new URL(req.url, 'https://api.flightbyte.dev');
				const body = raw ? JSON.parse(raw) : undefined;
				seen.push({ method: req.method, path: req.url, headers: req.headers, body });
				const [status, json] = answer(req.method, url, req.headers, body);
				res.writeHead(status, { 'content-type': 'application/json' });
				res.end(json === undefined ? undefined : JSON.stringify(json));
			});
		},
	)
	.listen(443);

// GET /: everything received since the last time it was asked.
http.createServer((_req, res) => res.end(JSON.stringify(seen.splice(0)))).listen(8080);
