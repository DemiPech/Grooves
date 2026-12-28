/** Synchronisation : de vrais ecrans, face a un faux GitHub en memoire. */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { cell, close, library, line, openApp, saveAs } from '../helpers/app.mjs';

after(close);

const TOKEN = 'github_pat_test';
/** Un depot prive, avec les reponses de l'API que l'app utilise. */
class FakeGitHub {
  files = new Map(); // chemin -> { text, sha }
  private = true;
  writable = true;
  offline = false;
  big = false; // comme au-dela de 1 Mo : contenu absent de la reponse
  commits = 0;
  beforePut = null;

  handle(request) {
    if (this.offline) return null;
    const reply = (status, body) => ({ status, body: JSON.stringify(body), contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } });
    if (request.headers().authorization !== `Bearer ${TOKEN}`) return reply(401, {});
    const path = new URL(request.url()).pathname.replace('/repos/moi/app-data', '');
    if (path.startsWith('/repos/')) return reply(404, {});
    if (!path) return reply(200, { private: this.private });
    if (path.startsWith('/git/blobs/')) {
      const file = [...this.files.values()].find((f) => path.endsWith(f.sha));
      return reply(200, { content: Buffer.from(file.text).toString('base64'), encoding: 'base64' });
    }
    const name = path.replace('/contents/', '');
    const file = this.files.get(name);
    if (request.method() === 'GET') {
      if (!file) return reply(404, {});
      // GitHub coupe le base64 en lignes.
      const content = Buffer.from(file.text).toString('base64').replace(/(.{60})/g, '$1\n');
      return reply(200, this.big ? { sha: file.sha, content: '', encoding: 'none' } : { sha: file.sha, content, encoding: 'base64' });
    }
    if (!this.writable) return reply(403, {});
    this.beforePut?.();
    const { sha, content } = request.postDataJSON();
    if (this.files.get(name)?.sha !== sha) return reply(409, {});
    this.write(name, Buffer.from(content, 'base64').toString());
    return reply(200, {});
  }

  write(name, text) {
    this.files.set(name, { text, sha: `sha${++this.commits}` });
  }
}

const FILE = 'grooves/library.json';
const titles = async (page) => (await library(page)).map((g) => g.title).sort();

async function device(github) {
  const app = await openApp();
  await app.context.route('https://api.github.com/**', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,PUT' } });
    const reply = github.handle(route.request());
    return reply ? route.fulfill(reply) : route.abort('internetdisconnected');
  });
  return app;
}

async function openSync(page) {
  if (await page.isVisible('#sheet-close')) await page.click('#sheet-close');
  if (!(await page.isVisible('#library'))) await page.click('#library-btn');
  await page.click('#library-more');
  await page.click('#lib-sync');
}
async function connect(page, { repo = 'moi/app-data', token = TOKEN } = {}) {
  await openSync(page);
  await page.fill('#sync-repo', repo);
  await page.fill('#sync-token', token);
  await page.click('#sync-connect');
}
async function connected(page) {
  await connect(page);
  await page.waitForSelector('#sync-now');
}
async function syncNow(page) {
  await openSync(page);
  await page.click('#sync-now');
  await page.waitForFunction(() => /^À jour/.test(document.querySelector('#sync-status')?.textContent));
  await page.click('#sheet-close');
}

const scenario = (name, run) =>
  test(name, async () => {
    const github = new FakeGitHub();
    const opened = [];
    try {
      await run(github, async () => {
        opened.push(await device(github));
        return opened.at(-1).page;
      });
      for (const { errors } of opened) assert.deepEqual(errors, []);
    } finally {
      for (const { context } of opened) await context.close();
    }
  });

scenario('deux appareils se retrouvent : ajouts, changements, suppressions', async (github, open) => {
  const phone = await open();
  const pc = await open();
  await saveAs(phone, 'Écrit au téléphone');
  await saveAs(pc, 'Écrit au PC');
  await connected(phone);
  await connected(pc);
  await syncNow(phone);
  assert.deepEqual(await titles(phone), ['Écrit au PC', 'Écrit au téléphone']);
  assert.deepEqual(await titles(pc), await titles(phone));
  const { commits } = github;
  await syncNow(pc);
  assert.equal(github.commits, commits, 'rien de nouveau : rien a envoyer');

  // Le groove est ouvert sans changement sur le PC : il suit celui du telephone.
  await phone.click('.item:has-text("Écrit au PC") .open');
  await phone.click(cell('k', 3));
  await phone.click('#save-btn');
  await phone.waitForFunction(() => !document.querySelector('#toast').hidden);
  for (let i = 0; i < 60 && github.commits === commits; i++) await phone.waitForTimeout(100);
  assert.equal(github.commits, commits + 1, 'envoi tout seul apres un enregistrement');
  await syncNow(pc);
  await pc.click('#library-back');
  assert.equal((await line(pc, 'k'))[3], 'o');
  assert.equal(await pc.textContent('#subtitle'), 'Enregistré');

  // Suppression au PC : elle arrive au telephone, sans perdre le groove ouvert.
  await pc.click('#library-btn');
  await pc.click('.item:has-text("Écrit au PC") .icon-btn:last-child');
  await pc.click('#item-delete');
  await syncNow(pc);
  await syncNow(phone);
  assert.deepEqual(await titles(phone), ['Écrit au téléphone']);
  await phone.click('#library-back');
  assert.equal(await phone.textContent('#title'), 'Écrit au PC');
  assert.equal(await phone.textContent('#subtitle'), 'Pas encore enregistré');
});

scenario('envoi croise : le fichier change entre lecture et ecriture', async (github, open) => {
  const page = await open();
  await saveAs(page, 'Ici');
  github.beforePut = () => {
    github.beforePut = null;
    const other = { ...JSON.parse('{"id":"autre","title":"Ailleurs","tempo":90,"beats":4,"unit":4,"div":16,"updated":5}'), measures: [{}] };
    github.write(FILE, JSON.stringify({ app: 'grooves', version: 1, grooves: [other], deleted: {} }));
  };
  await connected(page);
  assert.deepEqual(await titles(page), ['Ailleurs', 'Ici']);
  assert.match(github.files.get(FILE).text, /Ailleurs[^]*Ici|Ici[^]*Ailleurs/);
});

scenario('gros fichier, puis hors ligne : rien ne se perd', async (github, open) => {
  const page = await open();
  await saveAs(page, 'Un');
  await connected(page);
  github.big = true;
  await syncNow(page);
  github.offline = true;
  await page.click('#library-back');
  await page.click(cell('k', 5));
  await page.click('#save-btn');
  await openSync(page);
  await page.click('#sync-now');
  await page.waitForFunction(() => document.querySelector('#sync-status').textContent === 'Pas de connexion.');
  github.offline = false;
  await page.reload();
  await page.waitForSelector('.cell');
  for (let i = 0; i < 50 && github.commits < 2; i++) await page.waitForTimeout(100);
  assert.equal(JSON.parse(github.files.get(FILE).text).grooves[0].measures[0].k[5], 'o');
});

scenario('refus expliques, et depot illisible jamais ecrase', async (github, open) => {
  const page = await open();
  await saveAs(page, 'Un');
  const refused = async (pattern, options) => {
    await connect(page, options);
    await page.waitForFunction(() => document.querySelector('#sync-problem').textContent);
    assert.match(await page.textContent('#sync-problem'), pattern);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('sync.json') ?? 'null')), null, 'cle non retenue');
  };
  await refused(/compte\/nom/, { repo: 'app-data' });
  await refused(/refusée/, { token: 'faux' });
  await refused(/introuvable/, { repo: 'moi/rien' });
  github.private = false;
  await refused(/public/);
  github.private = true;
  github.writable = false;
  await refused(/Read and write/);
  github.writable = true;
  github.write(FILE, 'abîmé');
  await refused(/illisible/);
  assert.equal(github.files.get(FILE).text, 'abîmé');
  github.files.clear();
  await connected(page);
  await page.click('#sync-off');
  assert.equal(await page.evaluate(() => localStorage.getItem('sync.json')), 'null');
  assert.deepEqual(await titles(page), ['Un']);
});
