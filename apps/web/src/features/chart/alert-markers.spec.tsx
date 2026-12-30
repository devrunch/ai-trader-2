import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { Providers } from '../../app/providers';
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
  const byBar = firesByBar([bar(0), bar(1), bar(2)], fires);
  expect([...byBar.keys()]).toEqual([t0 + 60_000]);
  expect(byBar.get(t0 + 60_000)?.map(f => f.title)).toEqual(['NSE:A crossed 1', 'NSE:A crossed 2']);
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
