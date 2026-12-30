import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  SymbolId, UserAlertBulkSchema, UserAlertCreateSchema, UserAlertUpdateSchema,
  type UserAlert, type UserAlertFires, type UserAlertList,
} from '@aitrader/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { BadRequestValidationError } from '../../../shared/errors';
import { CsrfHeaderGuard, SessionGuard } from '../../auth/api/index';
import { UserAlerts } from '../application/index';

type AuthRequest = Request & { authUser?: { id: string } };
const userId = (req: AuthRequest): string => {
  if (!req.authUser) throw new UnauthorizedException();
  return req.authUser.id;
};
const FiresQuerySchema = z.strictObject({ alertId: z.uuid().exactOptional(), symbol: SymbolId.exactOptional(), limit: z.coerce.number().int().min(1).max(200).default(50) });

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message }));
  throw new BadRequestValidationError('Invalid alert request', { fields });
}

@Controller('v1/alerts')
@UseGuards(SessionGuard)
export class UserAlertsController {
  constructor(@Inject(UserAlerts) private readonly alerts: UserAlerts) {}

  @Get()
  list(@Req() req: AuthRequest): Promise<UserAlertList> { return this.alerts.list(userId(req)); }

  @Get('fires')
  fires(@Req() req: AuthRequest, @Query() query: unknown): Promise<UserAlertFires> {
    return this.alerts.fires(userId(req), parse(FiresQuerySchema, query));
  }

  @Post('fires/seen') @HttpCode(204) @UseGuards(CsrfHeaderGuard)
  markSeen(@Req() req: AuthRequest): Promise<void> { return this.alerts.markSeen(userId(req)); }

  @Post() @UseGuards(CsrfHeaderGuard)
  create(@Req() req: AuthRequest, @Body() body: unknown): Promise<UserAlert> {
    return this.alerts.create(userId(req), parse(UserAlertCreateSchema, body));
  }

  @Post('bulk') @HttpCode(204) @UseGuards(CsrfHeaderGuard)
  bulk(@Req() req: AuthRequest, @Body() body: unknown): Promise<void> {
    return this.alerts.bulk(userId(req), parse(UserAlertBulkSchema, body));
  }

  @Put(':id') @UseGuards(CsrfHeaderGuard)
  update(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown): Promise<UserAlert> {
    return this.alerts.update(userId(req), id, parse(UserAlertUpdateSchema, body));
  }

  @Post(':id/pause') @HttpCode(200) @UseGuards(CsrfHeaderGuard)
  pause(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string): Promise<UserAlert> {
    return this.alerts.setState(userId(req), id, 'paused');
  }

  @Post(':id/resume') @HttpCode(200) @UseGuards(CsrfHeaderGuard)
  resume(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string): Promise<UserAlert> {
    return this.alerts.setState(userId(req), id, 'active');
  }

  @Post(':id/copy') @HttpCode(200) @UseGuards(CsrfHeaderGuard)
  copy(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string): Promise<UserAlert> { return this.alerts.copy(userId(req), id); }

  @Delete(':id') @HttpCode(204) @UseGuards(CsrfHeaderGuard)
  remove(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string): Promise<void> { return this.alerts.remove(userId(req), [id]); }
}
