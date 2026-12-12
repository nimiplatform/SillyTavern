import { jest } from '@jest/globals';
import { invokeIntegrationCall } from '../public/scripts/nimi/integration-call.js';
import { bindMobileWorkspace } from '../public/scripts/nimi/mobile-bridge.js';

/* global globalThis */

const pending = { callId: 'original-call', status: 'accepted', targetRef: 'service', operation: 'read' };
const request = { targetRef: 'service', operation: 'read', inputJson: '{}' };
function fixture(overrides = {}, controller = new AbortController()) {
    const work = { signal: controller.signal, guard: () => controller.signal.throwIfAborted(), end: jest.fn() };
    const integration = { invoke: jest.fn(async () => pending), getCall: jest.fn(async () => pending),
        cancelCall: jest.fn(async () => ({ ...pending, status: 'unconfirmed' })), ...overrides };
    const issued = jest.fn();
    const outcome = invokeIntegrationCall(integration, request, work, issued).catch(error => error);
    return { controller, work, integration, issued, outcome };
}
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('deadline requests consumer cancellation and retains an unconfirmed external outcome', async () => {
    const f = fixture({ getCall: jest.fn(() => new Promise(() => {})) });
    await jest.advanceTimersByTimeAsync(120000);
    const error = await f.outcome;
    expect(f.integration.invoke).toHaveBeenCalledTimes(1);
    expect(f.integration.cancelCall).toHaveBeenCalledWith({ callId: pending.callId });
    expect(error.call.status).toBe('unconfirmed');
    expect(error.unconfirmed).toBe(true);
    expect(f.work.end).toHaveBeenCalledTimes(1);
});
test('stop during a pending read cancels without a provider supportsCancel gate', async () => {
    const f = fixture({ getCall: jest.fn(() => new Promise(() => {})), cancelCall: jest.fn(async () => ({ ...pending, status: 'canceled' })) });
    await jest.advanceTimersByTimeAsync(300);
    f.controller.abort(new DOMException('Chat changed', 'AbortError'));
    const error = await f.outcome;
    expect(f.integration.cancelCall).toHaveBeenCalledTimes(1);
    expect(error.call.status).toBe('canceled');
    expect(error.confirmedFailure).toBe(true);
    expect(error.unconfirmed).toBe(false);
});
test('an acceptance that arrives after stop is recorded and canceled without replay', async () => {
    const accepted = Promise.withResolvers();
    const f = fixture({ invoke: jest.fn(() => accepted.promise),
        cancelCall: jest.fn(async () => ({ ...pending, status: 'canceled' })) });
    f.controller.abort(new DOMException('Stopped', 'AbortError'));
    expect((await f.outcome).unconfirmed).toBe(true);
    accepted.resolve(pending);
    await jest.advanceTimersByTimeAsync(0);
    expect(f.integration.invoke).toHaveBeenCalledTimes(1);
    expect(f.integration.cancelCall).toHaveBeenCalledWith({ callId: pending.callId });
    expect(f.issued).toHaveBeenLastCalledWith({ ...pending, status: 'canceled' });
});
test('a completed effect observed during stop is retained without advancing the App turn', async () => {
    const complete = { ...pending, status: 'completed', resultJson: '{"text":"actual result"}' };
    const f = fixture({ cancelCall: jest.fn(async () => complete) });
    await jest.advanceTimersByTimeAsync(0);
    f.controller.abort(new DOMException('Stopped', 'AbortError'));
    const error = await f.outcome;
    expect(error.name).toBe('AbortError');
    expect(error.call).toEqual(complete);
    expect(error.integrationResult.result).toEqual({ text: 'actual result' });
    expect(f.integration.getCall).not.toHaveBeenCalled();
});
test('cancellation failure does not become a confirmed canceled effect', async () => {
    const failed = new Error('connection lost');
    const f = fixture({ cancelCall: jest.fn(async () => { throw failed; }) });
    await jest.advanceTimersByTimeAsync(0);
    f.controller.abort(new DOMException('Stopped', 'AbortError'));
    const error = await f.outcome;
    expect(error.call).toEqual(pending);
    expect(error.unconfirmed).toBe(true);
    expect(error.cancellationError).toBe(failed);
});

test('a synchronous cancellation failure preserves the original stop and is attempted only once', async () => {
    const failed = new Error('cancellation transport is no longer available');
    const stopped = new DOMException('Original stop reason', 'AbortError');
    const f = fixture({ cancelCall: jest.fn(() => { throw failed; }) });
    await jest.advanceTimersByTimeAsync(0);
    f.controller.abort(stopped);
    const error = await f.outcome;
    expect(error).toBe(stopped);
    expect(error.call).toEqual(pending);
    expect(error.unconfirmed).toBe(true);
    expect(error.confirmedFailure).toBe(false);
    expect(error.cancellationError).toBe(failed);
    expect(f.integration.invoke).toHaveBeenCalledTimes(1);
    expect(f.integration.cancelCall).toHaveBeenCalledTimes(1);
    expect(f.work.end).toHaveBeenCalledTimes(1);
});

test('ending the captured mobile scope keeps the original accepted call and conversion failure', async () => {
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const scope = new AbortController();
    Object.defineProperty(globalThis, 'document', { configurable: true,
        value: { getElementById: id => id === 'nimi-mobile-workspace' ? {} : null } });
    try {
        bindMobileWorkspace({ sdkInput: value => structuredClone(value) }, scope.signal);
        const stopped = new DOMException('Mobile scope ended', 'AbortError');
        const f = fixture({}, scope);
        await jest.advanceTimersByTimeAsync(0);
        scope.abort(stopped);
        const error = await f.outcome;
        expect(error).toBe(stopped);
        expect(error.call).toEqual(pending);
        expect(error.unconfirmed).toBe(true);
        expect(error.confirmedFailure).toBe(false);
        expect(error.cancellationError?.message).toMatch(/connection ended/);
        expect(f.integration.invoke).toHaveBeenCalledTimes(1);
        expect(f.integration.cancelCall).not.toHaveBeenCalled();
        expect(f.integration.getCall).not.toHaveBeenCalled();
        expect(f.work.end).toHaveBeenCalledTimes(1);
        expect(() => bindMobileWorkspace({}, new AbortController().signal)).toThrow('cannot be rebound');
    } finally {
        if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
        else Reflect.deleteProperty(globalThis, 'document');
    }
});
