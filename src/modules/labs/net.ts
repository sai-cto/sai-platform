/**
 * The monitors' only door to the internet. Read-only: a GET of a page, a TLS handshake to read a
 * certificate, DNS questions over https (dns.google) and the registries' public RDAP. No
 * credentials are sent anywhere and nothing is ever changed.
 *
 * Hostnames are typed by people, and the console runs inside SAI's cloud network, so every
 * connection goes through safeLookup(): it refuses any address that is not on the public
 * internet (private ranges, loopback, link-local, the cloud's instance-metadata address
 * 169.254.169.254, …), checked at the moment of connecting so a DNS answer cannot change in
 * between. Only ports 80 and 443 are ever used.
 *
 * Everything here is behind the Probe type, so tests replace it with a fake.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { DnsType } from './types';

const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 512 * 1024;

export type HttpResult = { status?: number; ms?: number; error?: string; body?: string; finalUrl?: string };
export type TlsResult = { validTo?: string; authorized?: boolean; error?: string };
export type DnsResult = { values: string[]; error?: string };
export type RdapResult = { expiresOn?: string | null; error?: string };

/** What the monitors need from the network. The real one is `liveProbe`; tests pass a fake. */
export type Probe = {
  http(url: string): Promise<HttpResult>;
  tls(hostname: string): Promise<TlsResult>;
  dns(name: string, type: DnsType): Promise<DnsResult>;
  rdap(domain: string): Promise<RdapResult>;
};

// ---- which addresses may be reached ---------------------------------------------------------------

function ipv4Public(ip: string): boolean {
  const [a, b, c] = ip.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127) return false; // "this", private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local, cloud instance metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF, documentation
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // documentation
  if (a === 203 && b === 0 && c === 113) return false; // documentation
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

/** True only for an address on the public internet. Anything unparseable is refused. */
export function isPublicAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return ipv4Public(ip);
  if (kind !== 6) return false;
  const lower = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return ipv4Public(mapped[1]);
  if (lower === '::' || lower === '::1') return false;
  if (/^(fc|fd)/.test(lower)) return false; // unique local
  if (/^fe[89ab]/.test(lower)) return false; // link-local
  if (/^ff/.test(lower)) return false; // multicast
  if (/^2001:db8/.test(lower) || /^2001:0?:/.test(lower) || /^2002:/.test(lower) || /^64:ff9b/.test(lower)) return false; // documentation, Teredo, 6to4, NAT64
  if (/^fd00:ec2::254$/.test(lower)) return false; // cloud instance metadata over IPv6
  return true;
}

/** A dns.lookup that only ever hands back public addresses. Used for every connection. */
export const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 4);
    const list = (addresses as unknown as dns.LookupAddress[]).filter((a) => isPublicAddress(a.address));
    if (!list.length) return callback(Object.assign(new Error(`${hostname} does not point at a public address`), { code: 'ENOTPUBLIC' }), '', 4);
    if ((options as dns.LookupOptions).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

function allowedUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only http and https addresses are checked');
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('Only ports 80 and 443 are checked');
  if (url.username || url.password) throw new Error('Addresses with a login in them are not checked');
  if (net.isIP(url.hostname.replace(/^\[|\]$/g, '')) && !isPublicAddress(url.hostname.replace(/^\[|\]$/g, ''))) throw new Error('That address is not on the public internet');
  return url;
}

const reason = (error: unknown): string => {
  const e = error as { code?: string; message?: string };
  if (e?.code === 'ENOTFOUND') return 'Hostname not found in DNS';
  if (e?.code === 'ECONNREFUSED') return 'Connection refused';
  if (e?.code === 'ETIMEDOUT' || e?.message === 'timeout') return `No answer within ${TIMEOUT_MS / 1000} s`;
  if (e?.code === 'ENOTPUBLIC') return e.message ?? 'Not a public address';
  if (e?.code && /CERT|SSL|TLS/.test(e.code)) return `Certificate problem (${e.code})`;
  return e?.message ?? 'Check failed';
};

// ---- the real probe ---------------------------------------------------------------------------------

function getOnce(url: URL): Promise<{ status: number; location?: string; body: string }> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const request = lib.request(
      url,
      { method: 'GET', lookup: safeLookup, timeout: TIMEOUT_MS, headers: { 'user-agent': 'SAI-Labs-Monitor/1.0', accept: 'text/html,*/*' } },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_BODY_BYTES) chunks.push(chunk);
          else response.destroy();
        });
        const done = () => resolve({ status: response.statusCode ?? 0, location: response.headers.location, body: Buffer.concat(chunks).toString('utf8') });
        response.on('end', done);
        response.on('close', done);
      },
    );
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.end();
  });
}

async function httpCheck(raw: string): Promise<HttpResult> {
  const started = Date.now();
  try {
    let url = allowedUrl(raw);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const answer = await getOnce(url);
      if (answer.status >= 300 && answer.status < 400 && answer.location) {
        url = allowedUrl(new URL(answer.location, url).toString());
        continue;
      }
      return { status: answer.status, ms: Date.now() - started, body: answer.body, finalUrl: url.toString() };
    }
    return { error: `More than ${MAX_REDIRECTS} redirects`, ms: Date.now() - started };
  } catch (error) {
    return { error: reason(error), ms: Date.now() - started };
  }
}

function tlsCheck(hostname: string): Promise<TlsResult> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: hostname, port: 443, servername: hostname, lookup: safeLookup, timeout: TIMEOUT_MS, rejectUnauthorized: false });
    const finish = (result: TlsResult) => {
      socket.destroy();
      resolve(result);
    };
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const validTo = cert?.valid_to ? new Date(cert.valid_to).toISOString().slice(0, 10) : undefined;
      finish({ validTo, authorized: socket.authorized, error: socket.authorized ? undefined : `Certificate not trusted (${String(socket.authorizationError)})` });
    });
    socket.once('timeout', () => finish({ error: `No answer within ${TIMEOUT_MS / 1000} s` }));
    socket.once('error', (error) => finish({ error: reason(error) }));
  });
}

const DNS_CODES: Record<string, number> = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28 };

/** DNS over https through Google Public DNS: the same answer the world sees, from anywhere. */
async function dnsQuery(name: string, type: DnsType): Promise<DnsResult> {
  try {
    const response = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/dns-json' } });
    if (!response.ok) return { values: [], error: `DNS lookup failed (${response.status})` };
    const body = (await response.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
    if (body.Status === 3) return { values: [] }; // no such name
    if (body.Status && body.Status !== 0) return { values: [], error: `DNS lookup failed (code ${body.Status})` };
    return { values: (body.Answer ?? []).filter((a) => a.type === DNS_CODES[type]).map((a) => a.data) };
  } catch (error) {
    return { values: [], error: reason(error) };
  }
}

/** The registration's expiry from the registry's public RDAP (rdap.org finds the right registry). */
async function rdapLookup(domain: string): Promise<RdapResult> {
  try {
    const response = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/rdap+json' }, redirect: 'follow' });
    if (response.status === 404) return { error: 'The registry does not know this domain' };
    if (!response.ok) return { error: `Registry lookup failed (${response.status})` };
    const body = (await response.json()) as { events?: { eventAction?: string; eventDate?: string }[] };
    const expiry = body.events?.find((e) => e.eventAction === 'expiration')?.eventDate;
    return { expiresOn: expiry ? new Date(expiry).toISOString().slice(0, 10) : null };
  } catch (error) {
    return { error: reason(error) };
  }
}

export const liveProbe: Probe = { http: httpCheck, tls: tlsCheck, dns: dnsQuery, rdap: rdapLookup };
