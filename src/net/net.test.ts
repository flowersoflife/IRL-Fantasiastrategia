import { describe, expect, it } from 'vitest';
import type { Tower } from '../game/tower';
import { newGameCode, normalizeGameCode, gameLink } from './gameCode';
import { GameSync, PRESENCE_TIMEOUT_MS } from './gameSync';
import { MqttTowerRepository } from './mqttTowerRepository';
import { MemoryBroker, topicMatches } from './pubsub';
import { Topics } from './topics';
import { asTower } from './validate';
import { deriveGameKeys, EncryptedPubSub } from './encryptedPubSub';

const tower = (team: 'red' | 'blue' = 'red'): Omit<Tower, 'id'> => ({
  ownerId: 'p1', team, pos: { lat: 60.45, lon: 22.26 }, radius: 75, health: 100, createdAt: 1,
});

describe('topicMatches', () => {
  it('käsittelee jokerit', () => {
    expect(topicMatches('a/+/c', 'a/b/c')).toBe(true);
    expect(topicMatches('a/+/c', 'a/b/d')).toBe(false);
    expect(topicMatches('a/#', 'a/b/c')).toBe(true);
    expect(topicMatches('a/+', 'a/b/c')).toBe(false);
    expect(topicMatches('a/b', 'a/b')).toBe(true);
  });
});

describe('MqttTowerRepository', () => {
  it('toinen pelaaja näkee tornit, myös myöhemmin liittyessään', async () => {
    const broker = new MemoryBroker();
    const a = new MqttTowerRepository(broker.client());
    let seenByB: Tower[] = [];
    const b = new MqttTowerRepository(broker.client());
    b.subscribe('peli1', (t) => (seenByB = t));

    const t = await a.add('peli1', tower());
    expect(seenByB.map((x) => x.id)).toEqual([t.id]);

    // Myöhemmin liittyvä saa muistetut tornit heti.
    let lateSeen: Tower[] = [];
    new MqttTowerRepository(broker.client()).subscribe('peli1', (l) => (lateSeen = l));
    expect(lateSeen).toHaveLength(1);
    expect(lateSeen[0].pos).toEqual({ lat: 60.45, lon: 22.26 });

    await a.update('peli1', { ...t, health: 40 });
    expect(seenByB[0].health).toBe(40);

    await a.remove('peli1', t.id);
    expect(seenByB).toHaveLength(0);
    let afterRemove: Tower[] = [new Object() as Tower];
    new MqttTowerRepository(broker.client()).subscribe('peli1', (l) => (afterRemove = l));
    expect(afterRemove).toHaveLength(0);
  });

  it('eri pelikoodit eivät näe toisiaan', async () => {
    const broker = new MemoryBroker();
    const repo = new MqttTowerRepository(broker.client());
    let other: Tower[] = [];
    repo.subscribe('peli2', (l) => (other = l));
    await repo.add('peli1', tower());
    expect(other).toHaveLength(0);
  });

  it('jättää kelvottomat viestit huomiotta', () => {
    const broker = new MemoryBroker();
    const c = broker.client();
    let seen: Tower[] = [];
    new MqttTowerRepository(c).subscribe('g', (l) => (seen = l));
    c.publish(Topics.tower('g', 'x'), 'ei jsonia', true);
    c.publish(Topics.tower('g', 'y'), JSON.stringify({ ...tower(), team: 'green' }), true);
    c.publish(Topics.tower('g', 'z'), JSON.stringify({ ...tower(), pos: { lat: 200, lon: 0 } }), true);
    expect(seen).toHaveLength(0);
    expect(asTower({ ...tower() }, 'ok')?.id).toBe('ok');
  });
});

describe('GameSync', () => {
  it('jakaa pelialueen ja sijainnit', () => {
    const broker = new MemoryBroker();
    const a = new GameSync(broker.client(), 'g', 'pa');
    a.publishArea({ lat: 60.4, lon: 22.2 }, 1000);

    const b = new GameSync(broker.client(), 'g', 'pb');
    let area: unknown = null;
    let synced = false;
    b.onArea((x) => (area = x.center), () => (synced = true));
    expect(area).toEqual({ lat: 60.4, lon: 22.2 });
    expect(synced).toBe(true);

    b.listenPlayers();
    a.publishPresence('blue', { lat: 60.41, lon: 22.21 });
    const others = b.otherPlayers();
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({ id: 'pa', team: 'blue' });
    expect(b.otherPlayers(Date.now() + PRESENCE_TIMEOUT_MS + 1)).toHaveLength(0);
  });

  it('ei näytä omaa sijaintia muina pelaajina', () => {
    const broker = new MemoryBroker();
    const a = new GameSync(broker.client(), 'g', 'pa');
    a.listenPlayers();
    a.publishPresence('red', { lat: 60, lon: 22 });
    expect(a.otherPlayers()).toHaveLength(0);
  });
});

describe('pelikoodi', () => {
  it('luo ja siistii koodit', () => {
    expect(newGameCode()).toMatch(/^[a-z2-9]{8}$/);
    expect(normalizeGameCode(' AbC-12 ')).toBe('abc-12');
    expect(normalizeGameCode('a/#')).toBeNull();
    expect(normalizeGameCode(null)).toBeNull();
    expect(gameLink('abc123', 'https://x.fi/peli/?sim=1#k')).toBe('https://x.fi/peli/?tila=moni&peli=abc123');
  });
});

describe('salaus', () => {
  it('saman pelikoodin pelaajat lukevat toisiaan, muut ja palvelin eivät', async () => {
    const broker = new MemoryBroker();
    const k1 = await deriveGameKeys('abc23xyz');
    const k1b = await deriveGameKeys('abc23xyz');
    const k2 = await deriveGameKeys('toinen99');
    expect(k1.roomId).toBe(k1b.roomId);
    expect(k1.roomId).not.toContain('abc23xyz');

    const raw: string[] = [];
    broker.client().subscribe('#', (_t, p) => raw.push(p));
    const got: string[] = [];
    const wrong: string[] = [];
    new EncryptedPubSub(broker.client(), k1b.key).subscribe('t', (_t, p) => got.push(p));
    new EncryptedPubSub(broker.client(), k2.key).subscribe('t', (_t, p) => wrong.push(p));

    new EncryptedPubSub(broker.client(), k1.key).publish('t', '{"salainen":1}', true);
    await new Promise((r) => setTimeout(r, 50));
    expect(got).toEqual(['{"salainen":1}']);
    expect(wrong).toEqual([]);
    expect(raw[0]).not.toContain('salainen');
  });
});
