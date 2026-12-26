import test from 'node:test';
import assert from 'node:assert/strict';
import { Gateway } from '../src/gateway.js';

class FakeSocket extends EventTarget {
    static all = [];
    readyState = 1;
    sent = [];
    constructor(url) { super(); this.url = url; FakeSocket.all.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() {}
    receive(payload) { this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(payload) })); }
}

test('gateway identifies, then resumes after a reconnect request', t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const gateway = new Gateway({ token: 't', intents: 1, WebSocket: FakeSocket, onDispatch() {}, onFatal() {}, logger: { warn() {}, error() {} } });
    gateway.connect();
    const [first] = FakeSocket.all;
    first.receive({ op: 10, d: { heartbeat_interval: 40000 } });
    assert.equal(first.sent[0].op, 2);
    first.receive({ op: 0, t: 'READY', s: 7, d: { session_id: 'abc', resume_gateway_url: 'wss://resume.test' } });
    first.receive({ op: 7 });
    t.mock.timers.tick(1000);
    const second = FakeSocket.all[1];
    assert.match(second.url, /resume\.test/);
    second.receive({ op: 10, d: { heartbeat_interval: 40000 } });
    assert.deepEqual(second.sent[0], { op: 6, d: { token: 't', session_id: 'abc', seq: 7 } });
    gateway.destroy();
});
