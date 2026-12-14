import { createStorage } from './core/storage.js';
import { createStore } from './core/store.js';
import { createPlans } from './domain/plans.js';
import { createMemos } from './domain/memos.js';
import { createDecisions } from './domain/decisions.js';
import { createSettings } from './domain/settings.js';
import { createCourses } from './domain/courses.js';
import { createAiClient } from './ai/client.js';
import { createAiService } from './ai/service.js';
import { createCourseRecognizer } from './ai/course-recognizer.js';
import { createNativeTransport } from './ai/bridge.js';
import { requireTimetable } from './domain/timetable-policy.js';
import { createLedger } from './domain/ledger.js';
import { createImportantDays } from './domain/important-days.js';
import { createReceiptRecognizer } from './ai/receipt-recognizer.js';
import { createRewards } from './domain/rewards.js';
import { createRoutines } from './domain/routines.js';
import { createSmallSteps } from './domain/small-steps.js';
import { createObjectives } from './domain/objectives.js';
export function createRixu({ storage, clock = Date.now, post, host = globalThis } = {}) {
  const store = createStore(storage ?? createStorage(undefined, host));
  const native = !post && host.RixuNative?.postJson ? createNativeTransport(host) : null;
  const client = createAiClient({ post: post ?? native?.post, nativeCredentials: !!native });
  const decisions = createDecisions(store, clock);
  const ai = createAiService(store, client, decisions, clock);
  const recognizeTimetableImage = createCourseRecognizer(client, () => store.getState().settings);
  return { store, objectives: createObjectives(store, clock), plans: createPlans(store, clock), memos: createMemos(store, clock),
    rewards: createRewards(store, clock), routines: createRoutines(store, clock), steps: createSmallSteps(store, clock),
    settings: createSettings(store, host), courses: createCourses(store, clock), decisions, ai, client,
    importantDays: createImportantDays(store, clock),
    ledger: createLedger(store, clock), recognizeReceipt: createReceiptRecognizer(client, () => store.getState().settings),
    recognizeTimetable(input, options) {
      requireTimetable(store.getState());
      return recognizeTimetableImage(input, options);
    },
    dispose() { ai.cancel(); native?.dispose(); } };
}
export * from './core/date.js';
export * from './core/storage.js';
export * from './core/errors.js';
export * from './core/dom.js';
export * from './domain/memos.js';
export * from './domain/courses.js';
export * from './domain/plan-ai-policy.js';
export * from './domain/plan-conflicts.js';
export * from './domain/timetable-policy.js';
export * from './domain/course-schedule.js';
export * from './ai/client.js';
export * from './ai/context.js';
export * from './ai/parse.js';
export * from './ai/course-recognizer.js';
