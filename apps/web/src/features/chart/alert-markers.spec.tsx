import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { Providers } from '../../app/providers';
import type { Interval } from '@aitrader/contracts';
import { firesByBar } from './alert-markers';
import { bar, fakeSurface, fire, t0 } from './alert-test-kit';
import { ChartAlerts } from './chart-alerts';

const asked: string[] = [];
const fires = [fire(1, t0 + 90_000, { body: 'note one' }), fire(2, t0 + 119_000), fire(3, t0 - 1)];
const server = setupServer(
  http.get('*/v1/instruments/:symbol', () => new HttpResponse(null, { status: 404 })),
  http.get('*/v1/alerts', () => HttpResponse.json({ items: [], evaluatorStale: false, tickSymbolsPerUser: 4, counts: { active: 0, paused: 0, fired: 0, expired: 0 } })),
  http.get('*/v1/alerts/fires', ({ request }) => { asked.push(new URL(request.url).search); return HttpResponse.json({ items: fires, unseen: 0 }); }),
);
beforeAll(() => { server.listen(); });
afterEach(() => { cleanup(); asked.length = 0; });
afterAll(() => { server.close(); });

const show = (surface = fakeSurface(), hoveredTime?: number) => render(<Providers><ChartAlerts surface={surface} symbol="NSE:A" interval="1" hoveredTime={hoveredTime}
  host={{ current: null }} adding={null} onAdd={() => undefined} /></Providers>);

it('places a fire on the bar holding its time and drops one older than the chart', () => {
  const byBar = firesByBar([bar(0), bar(1), bar(2)], fires, '1', false);
  expect([...byBar.keys()]).toEqual([t0 + 60_000]);
  expect(byBar.get(t0 + 60_000)?.map(f => f.title)).toEqual(['NSE:A crossed 1', 'NSE:A crossed 2']);
});

const bars = [bar(0), bar(1), bar(2)];
const at = (list: ReturnType<typeof fire>[], interval: Interval = '1', replaying = false) => [...firesByBar(bars, list, interval, replaying).keys()];

it.each([
  ['a once-per-bar-close fire on the bar that closed', fire(1, t0 + 120_100, { interval: '1', barTime: t0 + 60_000 }), t0 + 60_000],
  ['a caught-up fire on the bar it happened on', fire(1, t0 + 130_000, { barTime: t0 + 5_000, caughtUp: true }), t0],
])('marks %s', (_name, one, expected) => {
  expect(at([one])).toEqual([expected]);
});

it('keeps the fire time when the alert\'s bar is coarser than the chart\'s', () => {
  expect(at([fire(1, t0 + 130_000, { interval: '1D', barTime: t0 - 3_600_000 })])).toEqual([t0 + 120_000]);
});

it('drops fires after the last shown bar while replaying', () => {
  const later = [fire(1, t0 + 179_999), fire(2, t0 + 180_000), fire(3, t0 + 600_000)];
  expect([...firesByBar(bars, later, '1', true).values()].flat().map(f => f.title)).toEqual(['NSE:A crossed 1']);
  expect([...firesByBar(bars, later, '1', false).values()].flat()).toHaveLength(3);
});

it('marks candles where an alert fired', async () => {
  const surface = fakeSurface();
  show(surface, t0 + 60_000);
  await waitFor(() => { expect(surface.chart.setMarkers).toHaveBeenLastCalledWith([{ time: t0 / 1000 + 60, color: expect.any(String) as string }]); });
  expect(await screen.findByText('NSE:A crossed 1')).toBeDefined();
  expect(screen.getByText('note one')).toBeDefined();
  expect(screen.getByText('NSE:A crossed 2')).toBeDefined();
});

it('shows only this symbol\'s newest 200 fires', async () => {
  show();
  await waitFor(() => { expect(asked).toEqual(['?symbol=NSE%3AA&limit=200']); });
});
