import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { TrackRecordSchema, type TrackRecordDto } from '@aitrader/contracts';
import { Roles, RolesGuard, SessionGuard } from '../../auth/api/index.js';
import { OpsTokenGuard } from '../../../shared/ops/index.js';
import { PlanTrackRecord } from '../application/plan-track-record';

/** Admin: how the assistant's graded trade plans have done. */
@Controller('v1/admin/track-record')
@UseGuards(SessionGuard, RolesGuard)
@Roles('admin')
export class TrackRecordController {
  constructor(@Inject(PlanTrackRecord) private readonly record: PlanTrackRecord) {}

  @Get()
  async get(): Promise<TrackRecordDto> { return TrackRecordSchema.parse(await this.record.summary()); }
}

/** The same record for the operator's tooling, behind OPS_READ_TOKEN. */
@Controller('v1/ops/track-record')
@UseGuards(OpsTokenGuard)
export class OpsTrackRecordController {
  constructor(@Inject(PlanTrackRecord) private readonly record: PlanTrackRecord) {}

  @Get()
  async get(): Promise<TrackRecordDto> { return TrackRecordSchema.parse(await this.record.summary()); }
}
