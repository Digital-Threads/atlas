// Every relevant action has a distinct source line. Unreachable code and
// alternative branches must never be presented as unconditional succession.
export const branching = {
  "src/main.ts": `import {Controller, Get, Injectable} from "@nestjs/common";
@Injectable() class WorkerService {
  async verify() {}
  async save() {}
  async refresh() {}
  async retry() {}
}
@Controller("work") class JobsController {
  constructor(private readonly worker: WorkerService) {}
  @Get("submit")
  async submit(skip:boolean, retry:boolean) {
    await this.worker.verify();
    if (skip) return;
    await this.worker.save();
    if (retry) {
      await this.worker.retry();
    } else {
      await this.worker.refresh();
    }
    return this.worker.verify();
    this.worker.save();
  }
  @Get("parallel")
  async parallel() {
    await Promise.all([this.worker.save(), this.worker.refresh()]);
    return this.worker.verify();
  }
  @Get("loop")
  loop(jobs:string[]) {
    for (const item of jobs) this.worker.save();
    return this.worker.refresh();
  }
  @Get("failure")
  failure(ok:boolean) {
    if (!ok) throw new Error("stop");
    return this.worker.save();
  }
  @Get("caught")
  async caught() {
    try { await this.worker.verify(); }
    catch { await this.worker.retry(); }
    return this.worker.save();
  }
}`,
};
export const controls = [
  ["submit", [12,14,16,18,20], [21]],
  ["parallel", [25,25,26], []],
  ["loop", [30,31], []],
  ["failure", [36], []],
  ["caught", [40,42], [41]],
];
