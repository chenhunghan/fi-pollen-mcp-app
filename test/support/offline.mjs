/**
 * Loaded into every test and into the built command (NODE_OPTIONS): nothing goes
 * past this computer. With the imitated hosts' address in FAKE_HOSTS, every
 * request is led to them, with the name it was meant for; without it, it fails.
 * FAKE_SHIFT moves the clock.
 */
import net from "node:net";

const local = (host) => host === undefined || ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);
const refuse = (host) => new Error(`The tests keep this program off the internet (${host})`);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" ? options?.host : typeof args[1] === "string" ? args[1] : undefined;
  if (!local(host)) {
    process.nextTick(() => this.destroy(refuse(host)));
    return this;
  }
  return connect.apply(this, args);
};

const fetch = globalThis.fetch;
globalThis.fetch = (what, init) => {
  const url = new URL(what instanceof Request ? what.url : what);
  if (local(url.hostname)) return fetch(what, init);
  if (!process.env.FAKE_HOSTS) return Promise.reject(refuse(url.host));
  return fetch(new URL(url.pathname + url.search, process.env.FAKE_HOSTS), { ...init, headers: { ...init?.headers, "X-Meant-For": url.host } });
};

const [clock, shift] = [Date.now, Number(process.env.FAKE_SHIFT ?? 0)];
if (shift) Date.now = () => clock() + shift;
