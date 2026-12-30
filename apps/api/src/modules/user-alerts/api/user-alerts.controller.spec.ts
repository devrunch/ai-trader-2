import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ErrorBodySchema } from '@aitrader/contracts';
import type { Server } from 'node:http';
import { PinoLogger } from 'nestjs-pino';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../../../app.setup';
import { GlobalExceptionFilter } from '../../../shared/errors';
import { CsrfHeaderGuard, SessionGuard } from '../../auth/api/index';
import { CurrentUser } from '../../auth/application/index';
import { UserAlerts } from '../application/index';
import { UserAlertsController } from './user-alerts.controller';

const userId = '00000000-0000-4000-8000-000000000007';
const id = '00000000-0000-4000-8000-0000000000aa';
const condition = { kind: 'price-cross', symbol: 'NSE:RELIANCE', direction: 'up', level: 1400 };

describe('user alerts API', () => {
  let app: INestApplication<Server>;
  const alerts = { list: vi.fn(), create: vi.fn(), update: vi.fn(), setState: vi.fn(), copy: vi.fn(), remove: vi.fn(), bulk: vi.fn(), fires: vi.fn(), markSeen: vi.fn() };
  const http = () => request(app.getHttpServer());
  const signedIn = (r: request.Test) => r.set('Cookie', 'aitrader_session=s1');
  const write = (r: request.Test) => signedIn(r).set('X-Requested-With', 'aitrader');

  beforeEach(async () => {
    for (const mock of Object.values(alerts)) mock.mockReset().mockResolvedValue({});
    const current = { execute: (session: string | undefined) => Promise.resolve(session === 's1' ? { id: userId, username: 'trader', role: 'user' } : null) };
    const module = await Test.createTestingModule({ controllers: [UserAlertsController], providers: [
      GlobalExceptionFilter, SessionGuard, CsrfHeaderGuard, { provide: CurrentUser, useValue: current }, { provide: UserAlerts, useValue: alerts },
      { provide: PinoLogger, useValue: new PinoLogger({ pinoHttp: { level: 'silent' } }) },
    ] }).compile();
    app = module.createNestApplication(); configureApp(app); await app.init();
  });
  afterEach(async () => { await app.close(); });

  it('requires a session', async () => {
    await http().get('/api/v1/alerts').expect(401);
    await http().get('/api/v1/alerts/fires').expect(401);
  });

  it('requires the CSRF header on create', async () => {
    await signedIn(http().post('/api/v1/alerts')).send({ condition }).expect(400);
    expect(alerts.create).not.toHaveBeenCalled();
  });

  it('requires the CSRF header on every other write', async () => {
    for (const call of [http().put(`/api/v1/alerts/${id}`), http().post(`/api/v1/alerts/${id}/pause`), http().post(`/api/v1/alerts/${id}/resume`),
      http().post(`/api/v1/alerts/${id}/copy`), http().delete(`/api/v1/alerts/${id}`), http().post('/api/v1/alerts/bulk'), http().post('/api/v1/alerts/fires/seen')]) {
      await signedIn(call).expect(400);
    }
    for (const mock of Object.values(alerts)) expect(mock).not.toHaveBeenCalled();
  });

  it('rejects an invalid condition with 400', async () => {
    const response = await write(http().post('/api/v1/alerts')).send({ condition: { ...condition, level: -1 } }).expect(400);
    expect(ErrorBodySchema.parse(response.body).code).toBe('VALIDATION_FAILED');
    await write(http().put(`/api/v1/alerts/${id}`)).send({ condition: { kind: 'nope' } }).expect(400);
    await write(http().post('/api/v1/alerts/bulk')).send({ ids: [], action: 'pause' }).expect(400);
    expect(alerts.create).not.toHaveBeenCalled();
    expect(alerts.update).not.toHaveBeenCalled();
    expect(alerts.bulk).not.toHaveBeenCalled();
  });

  it('passes each action to the service for the signed-in user', async () => {
    const parsed = { condition, frequency: 'once', expiry: '30d', channels: { sound: true, email: false } };
    await signedIn(http().get('/api/v1/alerts')).expect(200);
    await write(http().post('/api/v1/alerts')).send({ condition }).expect(201);
    await write(http().put(`/api/v1/alerts/${id}`)).send({ condition }).expect(200);
    await write(http().post(`/api/v1/alerts/${id}/pause`)).expect(200);
    await write(http().post(`/api/v1/alerts/${id}/resume`)).expect(200);
    await write(http().post(`/api/v1/alerts/${id}/copy`)).expect(200);
    await write(http().delete(`/api/v1/alerts/${id}`)).expect(204);
    await write(http().post('/api/v1/alerts/bulk')).send({ ids: [id], action: 'delete' }).expect(204);
    await write(http().post('/api/v1/alerts/fires/seen')).expect(204);
    expect(alerts.list).toHaveBeenCalledWith(userId);
    expect(alerts.create).toHaveBeenCalledWith(userId, parsed);
    expect(alerts.update).toHaveBeenCalledWith(userId, id, parsed);
    expect(alerts.setState.mock.calls).toEqual([[userId, id, 'paused'], [userId, id, 'active']]);
    expect(alerts.copy).toHaveBeenCalledWith(userId, id);
    expect(alerts.remove).toHaveBeenCalledWith(userId, [id]);
    expect(alerts.bulk).toHaveBeenCalledWith(userId, { ids: [id], action: 'delete' });
    expect(alerts.markSeen).toHaveBeenCalledWith(userId);
  });

  it('reads the fire log with a capped limit', async () => {
    await signedIn(http().get('/api/v1/alerts/fires')).expect(200);
    await signedIn(http().get(`/api/v1/alerts/fires?alertId=${id}&limit=200`)).expect(200);
    await signedIn(http().get('/api/v1/alerts/fires?symbol=NSE%3AA&limit=200')).expect(200);
    await signedIn(http().get('/api/v1/alerts/fires?symbol=nope')).expect(400);
    await signedIn(http().get('/api/v1/alerts/fires?limit=201')).expect(400);
    expect(alerts.fires.mock.calls).toEqual([[userId, { limit: 50 }], [userId, { alertId: id, limit: 200 }], [userId, { symbol: 'NSE:A', limit: 200 }]]);
  });
});
