import { Controller, Get, Injectable } from "@nestjs/common";

@Injectable()
export class WorkerService {
  run() { return "ok"; }
  log() { return "caught"; }
}

@Controller("jobs")
export class JobsController {
  constructor(private readonly worker: WorkerService) {}

  @Get()
  list() {
    this.worker.run();
    const ignored = "process.env.NOT_A_SETTING";
    this.worker.run();
    return process.env["REAL_SETTING"];
  }

  @Get("retry")
  retry() {
    try { return this.worker.run(); }
    catch { this.worker.log(); }
  }

  @Get("parallel")
  parallel() {
    return Promise.all([this.worker.run(), this.worker.run()]);
  }

  @Get("queue")
  queue() {
    return setTimeout(() => this.worker.run(), 0);
  }

  @Get("cycle")
  cycle() { return this.cycle(); }

  @Get("unknown")
  unknown() { if (process.env.ENABLED) return this.worker.run(); }
}

import type { UnknownDto } from "missing-dependency";
export class ExampleDto {
  label = "item";
  code!: number;
}

@Injectable()
export class CheckService {
  ping() { return "up"; }
  explicit(): string { return "test"; }
  absent(input: UnknownDto): UnknownDto { return input; }
  handle(dto: ExampleDto) { return dto.label; }
}

export function status() { return "ok"; }
