import type { Queue } from 'bullmq';
import type { Response } from 'express';

import { InjectQueue } from '@nestjs/bullmq';
import {
  Controller,
  DefaultValuePipe,
  Get,
  ParseIntPipe,
  Query,
  type OnModuleDestroy,
  type OnApplicationBootstrap,
  Res,
  HttpStatus,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

import { AppService } from './app.service.js';
import { IsPublic } from './auth/public.decorator.js';

const DRAIN_DELAY = 15000;

@Controller()
export class AppController implements OnModuleDestroy, OnApplicationBootstrap {
  constructor(
    private readonly appService: AppService,
    @InjectQueue('demo') private readonly demoQueue: Queue,
  ) {
    this.startTime = Date.now();
  }

  ready = false;
  startTime?: number;

  onApplicationBootstrap() {
    this.ready = true;
  }

  async onModuleDestroy() {
    this.ready = false;
    return await setTimeout(DRAIN_DELAY); // must be less than k8s terminationGracePeriodSeconds
  }

  // TODO: remove this in future
  @IsPublic()
  @Get()
  getHello() {
    return this.appService.getHello();
  }

  @IsPublic()
  @Get('health')
  health() {
    return { ok: true, uptimeSec: (Date.now() - (this.startTime ?? 0)) / 1000 };
  }

  @IsPublic()
  @Get('healthz')
  healthZ() {
    return { ok: true };
  }

  @IsPublic()
  @Get('readyz')
  readyZ(@Res({ passthrough: true }) res: Response) {
    if (this.ready) {
      res.status(HttpStatus.OK);
      return { ok: true };
    }
    res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { ok: false, message: 'not ready' };
  }

  @IsPublic()
  @Get('demo-queue')
  async addDemoJob(
    @Query('jobId') jobId: string,
    @Query('failedAttempts', new DefaultValuePipe(0), ParseIntPipe)
    failedAttempts: number,
  ) {
    const job = await this.demoQueue.add(
      'demo-job',
      { createdAt: new Date().toISOString(), failedAttempts },
      {
        jobId: jobId || randomUUID(),
        attempts: 4,
        backoff: {
          type: 'exponential',
          delay: 1000,
          jitter: 0,
        },
        delay: 1000,
        removeOnComplete: false,
      },
    );
    return { id: job.id, data: job.data };
  }
}
