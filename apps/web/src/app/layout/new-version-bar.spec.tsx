import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { Providers } from '../providers';
import { NewVersionBar } from './new-version-bar';

let served = 'build-b';
const server = setupServer(http.get('/version.json', () => HttpResponse.json({ id: served })));
beforeAll(() => { server.listen(); });
afterEach(() => { cleanup(); server.resetHandlers(); });
afterAll(() => { server.close(); });

it('offers a reload once the server has a newer build than the page', async () => {
  served = 'build-b';
  const reload = vi.fn();
  render(<Providers><NewVersionBar current="build-a" reload={reload} /></Providers>);
  expect(await screen.findByText('A new version is available.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(reload).toHaveBeenCalledOnce();
});

it('shows nothing while the page is current, or in development', async () => {
  served = 'build-a';
  render(<Providers><NewVersionBar current="build-a" reload={vi.fn()} /><NewVersionBar current="dev" reload={vi.fn()} /></Providers>);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(screen.queryByText('A new version is available.')).toBeNull();
});
