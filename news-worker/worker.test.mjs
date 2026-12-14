// node --test news-worker/
import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, dedupe, unwrap, keyTokens, km, nearbyTowns, parseParams, parseRss, relevant } from './worker.js';

const RSS = `<rss><channel>
<item><title>Fire breaks out at Bina refinery, two injured - Dainik Bhaskar</title><link>https://news.google.com/rss/articles/a</link>
<pubDate>Tue, 17 Nov 2026 08:00:00 GMT</pubDate><source url="https://x">Dainik Bhaskar</source></item>
<item><title><![CDATA[Bina refinery &amp; the city budget]]></title><link>https://news.google.com/rss/articles/b</link>
<pubDate>Tue, 17 Nov 2026 09:00:00 GMT</pubDate><source url="https://y">Patrika</source></item>
</channel></rss>`;
const day = s => Date.parse(`${s}T00:00:00Z`);

test('parses Google News RSS and strips the outlet from the title', () => {
  const items = parseRss(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Fire breaks out at Bina refinery, two injured');
  assert.equal(items[0].source, 'Dainik Bhaskar');
  assert.equal(items[1].title, 'Bina refinery & the city budget');
  assert.equal(decode('&#2310;&quot;'), 'आ"');
});

test('a hit needs an event word, the place and a date inside the window', () => {
  const [fire, budget] = parseRss(RSS);
  assert.ok(relevant(fire, 'Bina Refinery', day('2026-11-15'), day('2026-11-17')));
  assert.ok(!relevant(budget, 'Bina Refinery', day('2026-11-15'), day('2026-11-17')));          // no event word
  assert.ok(!relevant(fire, 'Panipat Refinery', day('2026-11-15'), day('2026-11-17')));         // another place
  assert.ok(!relevant(fire, 'Bina Refinery', day('2026-10-01'), day('2026-10-05')));            // outside the window
  assert.ok(relevant({ title: 'बीना में भीषण आग', date: 'Tue, 17 Nov 2026 08:00:00 GMT' }, 'बीना', day('2026-11-17'), day('2026-11-17')));
});

test('district hits must be about industry', () => {
  const car = { title: 'Ahmedabad man sets car on fire', date: 'Tue, 17 Nov 2026 08:00:00 GMT' };
  const plant = { title: 'Major blaze at chemical company in Ahmedabad', date: 'Tue, 17 Nov 2026 08:00:00 GMT' };
  assert.ok(!relevant(car, 'Ahmedabad', day('2026-11-17'), day('2026-11-17'), true));
  assert.ok(relevant(plant, 'Ahmedabad', day('2026-11-17'), day('2026-11-17'), true));
  assert.ok(relevant(car, 'Ahmedabad', day('2026-11-17'), day('2026-11-17')));
});

test('a place must be named in full; colony and nagar do not identify it', () => {
  const other = { title: 'Five rescued from building fire in Sunrise Home Colony', date: 'Tue, 17 Nov 2026 08:00:00 GMT' };
  assert.ok(!relevant(other, 'Rabari Colony', day('2026-11-17'), day('2026-11-17'), false, true));
  assert.deepEqual(keyTokens('Rabari Colony'), ['rabari']);
});

test('event words stand alone: a German Kostenexplosion is not an explosion', () => {
  const de = { title: 'Barmer beklagt Kostenexplosion in Bayern', date: 'Tue, 17 Nov 2026 08:00:00 GMT' };
  assert.ok(!relevant(de, 'Barmer Refinery', day('2026-11-17'), day('2026-11-17')));
  assert.ok(relevant({ ...de, title: 'Explosion at Barmer refinery unit' }, 'Barmer Refinery', day('2026-11-17'), day('2026-11-17')));
  assert.ok(relevant({ ...de, title: 'Fires at Barmer refinery' }, 'Barmer Refinery', day('2026-11-17'), day('2026-11-17')));
});

// a small labelled set of real-style headlines: what the matcher must keep and what it must drop
const H = (title) => ({ title, date: 'Tue, 17 Nov 2026 08:00:00 GMT' });
const IN = [day('2026-11-17'), day('2026-11-17')];
test('labelled headlines: kept', () => {
  for (const [t, place, ind] of [
    ['Massive fire at Sumiro Textile Factory in Sachin GIDC, Surat', 'Surat', true],
    ['Boiler blast at Vatva GIDC chemical unit, 3 injured', 'Vatva', false],
    ['Gas leak at Ankleshwar pharma plant, workers evacuated', 'Ankleshwar', true],
    ['Ahmedabad: Fire breaks out in two scrap godowns near Pirana', 'Ahmedabad', true],
    ['पानीपत रिफाइनरी में भीषण आग', 'पानीपत', false],
    ['Fire at coal-fired power plant in Korba', 'Korba', false],
  ]) assert.ok(relevant(H(t), place, ...IN, ind, true), t);
});
test('labelled headlines: dropped', () => {
  for (const [t, place, ind] of [
    ['Fire safety audit at Surat factories after recent blazes', 'Surat', true],
    ['Mock drill at Hazira plant tests fire response', 'Hazira', false],
    ['Surat traders sell fireworks ahead of Diwali', 'Surat', false],
    ['Police opens fire at Surat protest', 'Surat', false],
    ['Ahmedabad man sets car on fire', 'Ahmedabad', true],
    ['Barmer beklagt Kostenexplosion in Bayern', 'Barmer Refinery', false],
    ['Five rescued from building fire in Sunrise Home Colony', 'Rabari Colony', false],
  ]) assert.ok(!relevant(H(t), place, ...IN, ind, true), t);
});

test('identifying words skip generic ones', () => {
  assert.deepEqual(keyTokens('Bina Refinery Limited'), ['bina']);
  assert.deepEqual(keyTokens('Unnamed factory generic'), []);
});

test('dedupe drops repeats and non-https links', () => {
  const a = { title: 'Fire at plant', link: 'https://a' };
  assert.equal(dedupe([a, { ...a, link: 'https://b' }, { title: 'Other fire', link: 'javascript:alert(1)' }]).length, 1);
});

test('nearby towns: within 40 km, nearest first, skipping the ones already searched', () => {
  const towns = [['Far', 25.0, 78.18], ['Bina Etawa', 24.17, 78.2], ['Khurai', 24.04, 78.33], ['Kaorja', 24.13, 78.181]];
  assert.deepEqual(nearbyTowns(24.13, 78.18, new Set(['khurai']), towns).map(t => t.name), ['Bina Etawa']);
  assert.ok(nearbyTowns(24.13, 78.18, new Set()).length > 0);       // the bundled list covers central India
});

test('Bing RSS: real article URL and News:Source', () => {
  const xml = '<rss><channel><item><title>Fire at Sachin GIDC unit</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2ftimesofindia.indiatimes.com%2fcity%2fsurat%2fx.cms&amp;c=1</link>'
    + '<pubDate>Mon, 07 Dec 2026 23:29:00 GMT</pubDate><News:Source>The Times of India</News:Source></item></channel></rss>';
  const [i] = parseRss(xml);
  assert.equal(i.link, 'https://timesofindia.indiatimes.com/city/surat/x.cms');
  assert.equal(i.source, 'The Times of India');
  assert.equal(unwrap('https://example.org/a'), 'https://example.org/a');
});

test('distance', () => assert.ok(Math.abs(km(28.6, 77.2, 28.6, 78.2) - 97.6) < 1));

test('parameters are validated', () => {
  const u = s => new URL(`https://w/search?${s}`);
  const p = parseParams(u('lat=24.1&lon=78.2&from=2026-11-15&to=2026-11-17&name=Bina%20Refinery&start=9'));
  assert.equal(p.start, 5);
  assert.equal(p.name, 'Bina Refinery');
  assert.equal(parseParams(u('lat=24&lon=78&from=2026-11-15&to=2026-11-17&name=Unnamed%20factory')).name, '');
  assert.throws(() => parseParams(u('lat=51&lon=0&from=2026-11-15&to=2026-11-17')), /India/);
  assert.throws(() => parseParams(u('lat=24&lon=78&from=2026-01-01&to=2026-11-17')), /45 days/);
  assert.throws(() => parseParams(u('lat=24&lon=78&from=x&to=2026-11-17')), /YYYY/);
});
