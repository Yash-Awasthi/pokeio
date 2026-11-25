// The join link wording and the copy fallback, without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { joinLink, copyText } from '../public/js/join.js';

test('a host on localhost hands out a LAN address, a page already on the LAN hands out its own', () => {
  assert.equal(joinLink({ origin: 'http://localhost:3000', urls: ['http://192.168.1.5:3000'] }), 'http://192.168.1.5:3000/');
  assert.equal(joinLink({ origin: 'http://127.0.0.1:3000', urls: ['http://10.0.0.4:3000/'] }), 'http://10.0.0.4:3000/');
  assert.equal(joinLink({ origin: 'http://192.168.1.5:3000', urls: [] }), 'http://192.168.1.5:3000/');
  assert.equal(joinLink({ origin: 'http://desk.local:3000', urls: [] }), 'http://desk.local:3000/');
});

test('the site-local address wins over a tunnel address and an empty list falls back to the page origin', () => {
  assert.equal(joinLink({ origin: 'http://localhost:3000', urls: ['http://100.64.0.2:3000', 'http://172.20.1.2:3000'] }), 'http://172.20.1.2:3000/');
  assert.equal(joinLink({ origin: 'http://localhost:3000', urls: ['http://100.64.0.2:3000'] }), 'http://100.64.0.2:3000/');
  assert.equal(joinLink({ origin: 'http://localhost:3000', urls: [] }), 'http://localhost:3000/');
  assert.equal(joinLink({}), '');
});

test('copy prefers the clipboard and falls back to a selection copy when it is refused', async () => {
  let copied = null;
  const nav = { clipboard: { writeText: async t => (copied = t) } };
  assert.equal(await copyText('http://10.0.0.4:3000/', { nav }), true);
  assert.equal(copied, 'http://10.0.0.4:3000/');

  // A plain http:// LAN page has no clipboard permission: writeText rejects, so the textarea path must run.
  const made = [];
  const doc = {
    createElement: () => {
      const e = { value: '', style: {}, setAttribute() {}, select() {}, remove: () => made.splice(made.indexOf(e), 1) };
      made.push(e);
      return e;
    },
    body: { appendChild() {} },
    execCommand: cmd => cmd === 'copy',
  };
  const denied = { clipboard: { writeText: async () => Promise.reject(new Error('denied')) } };
  assert.equal(await copyText('http://10.0.0.4:3000/', { nav: denied, doc }), true);
  assert.equal(made.length, 0, 'the temp textarea is removed again');
  assert.equal(await copyText('x', { nav: denied, doc: { ...doc, execCommand: () => false } }), false);
});
