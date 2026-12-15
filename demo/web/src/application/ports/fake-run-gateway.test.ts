import { describe, expect, it } from 'vitest';
import {
  fakeRunGateway,
  sampleBuildSteps,
  sampleDayRun,
  sampleRunningBuild,
  sampleSlotRerun,
} from './fake-run-gateway';

describe('the fake run gateway', () => {
  it('answers a run by its id and rejects an unknown one', async () => {
    const gateway = fakeRunGateway([sampleRunningBuild]);

    expect(await gateway.get('run-2')).toBe(sampleRunningBuild);
    await expect(gateway.get('nope')).rejects.toThrow('No run nope.');
    expect(gateway.calls).toEqual(['get run-2', 'get nope']);
  });

  it('lists the active runs, the running one first', async () => {
    const queued = {
      ...sampleRunningBuild,
      id: 'run-3',
      state: 'queued' as const,
      queuePosition: 1,
    };
    const done = { ...sampleRunningBuild, id: 'run-1', state: 'succeeded' as const };
    const gateway = fakeRunGateway([queued, done, sampleRunningBuild]);

    expect((await gateway.listActive()).map((run) => run.id)).toEqual(['run-2', 'run-3']);
  });

  it('removes a queued run at once and leaves a running one running', async () => {
    const queued = {
      ...sampleRunningBuild,
      id: 'run-3',
      state: 'queued' as const,
      queuePosition: 1,
    };
    const gateway = fakeRunGateway([queued, sampleRunningBuild]);

    expect((await gateway.cancel('run-3')).state).toBe('cancelled');
    expect((await gateway.cancel('run-2')).state).toBe('running');
    await expect(gateway.cancel('nope')).rejects.toThrow('No run nope.');
    gateway.put({ ...sampleRunningBuild, state: 'failed' });
    expect((await gateway.get('run-2')).state).toBe('failed');
  });

  it('builds the steps of a build up to the running one', () => {
    expect(sampleBuildSteps(2).map((step) => step.state)).toEqual(['done', 'running']);
    expect(sampleBuildSteps(1).map((step) => step.state)).toEqual(['running', 'pending']);
    expect(sampleBuildSteps(3).map((step) => step.state)).toEqual(['done', 'done']);
  });

  it('builds the two steps of a build, area and hubs, the running build at its hubs step', () => {
    expect(sampleBuildSteps(3).map((step) => step.step)).toEqual(['area', 'hubs']);
    expect(sampleRunningBuild.steps.map((step) => [step.step, step.state])).toEqual([
      ['area', 'done'],
      ['hubs', 'running'],
    ]);
    expect(sampleRunningBuild.steps.every((step) => step.progress === null)).toBe(true);
  });

  it("builds a day run of four steps per slot, with its slots and each step's slot", () => {
    const run = sampleDayRun([
      { slot: '0800', state: 'done' },
      {
        slot: '0900',
        state: 'failed',
        failure: { step: 'pricing_model', code: 'solver_no_solution', reason: 'x', hubPairs: null },
      },
      { slot: '1000', state: 'running', step: 'pricing_model' },
      { slot: '1100', state: 'waiting' },
    ]);

    expect(run).toMatchObject({ kind: 'pricing', scope: 'day', slot: null, state: 'running' });
    expect(run.steps).toHaveLength(16);
    expect(run.steps.map((step) => step.slot)).toEqual(
      ['0800', '0900', '1000', '1100'].flatMap((slot) => [slot, slot, slot, slot]),
    );
    expect(run.steps.slice(4, 8).map((step) => [step.state, step.failureCode ?? null])).toEqual([
      ['done', null],
      ['done', null],
      ['failed', 'solver_no_solution'],
      ['cancelled', null],
    ]);
    expect(run.steps.slice(8, 12).map((step) => step.state)).toEqual([
      'done',
      'done',
      'running',
      'pending',
    ]);
    expect(run.slots?.map((slot) => [slot.slot, slot.state, slot.currentStep])).toEqual([
      ['0800', 'done', null],
      ['0900', 'failed', null],
      ['1000', 'running', 'pricing_model'],
      ['1100', 'waiting', null],
    ]);
    expect(run.slots?.[1]?.failure?.code).toBe('solver_no_solution');
  });

  it('builds a slot re-run of one slot, queued or running', () => {
    const running = sampleSlotRerun('0900', 'running', 'routes');
    const queued = sampleSlotRerun('0900', 'queued');

    expect(running).toMatchObject({ scope: 'slot', slot: '0900', state: 'running' });
    expect(running.steps.map((step) => step.state)).toEqual([
      'running',
      'pending',
      'pending',
      'pending',
    ]);
    expect(queued).toMatchObject({ state: 'queued', startedAt: null, queuePosition: 1 });
    expect(queued.slots?.map((slot) => slot.state)).toEqual(['waiting']);
  });
});
