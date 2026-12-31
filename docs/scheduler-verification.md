# Scheduler release verification

Implementation branch is `feature/scheduler` on fork revision `9499d53`. See [architecture](scheduler-architecture.md) and [current product behavior](../PRODUCT.md#schedules).

## Windows verification

The tests use disposable profiles, local fixtures and synthetic text. No real desktop task, mailbox, employee record or microphone is needed.

| Check | Result |
| --- | --- |
| `node scripts/check-lockfile.js` | Passed on Node 24. |
| `node --test test/scheduler-*.test.js test/voice-goes-on.test.js test/skills.test.js test/design.test.js test/i18n.test.js` | 70 passed. Includes injected speech transcripts, clock changes, provider isolation, deletion during dispatch, calendar rules, failed persistence, stale skill identity and pause across restart. |
| `node scripts/scheduler-smoke.js` | Passed. One Electron process opened a typed schedule draft, cancelled, saved an ordinary task and picked a saved skill. A second process opened the same encrypted profile and both tasks fired automatically once. The test opened the rendered result, confirmed deletion, then created a local reminder, paused it, resumed it and ran it manually. The synthetic provider received exactly the two reviewed text inputs. |
| Isolated text adapter | A separate synthetic ChatGPT request returned the expected marker with the account guard enabled. This was separate from the timed two-process smoke. |
| `npm run check` | Formatting passed. 2,110 passed, 13 skipped, 5 failed in Windows helper tests. Those same failures occurred without the scheduler. A timing-sensitive covered-click test failed in a concurrent run, passed alone on both trees and passed on the full rerun. |
| `npm run smoke` | The general desktop flow reached Skills and screenshot clipboard, then timed out waiting for a bar click at the same point as the baseline. |
| Design | Generated the four scheduler screens. The generator reported zero layout problems, then Windows denied removal of its temporary Electron profile. The design tests passed. |

Release checks still open include macOS and Linux, actual power transitions and tray startup, live microphone input, screen reader verification and a timed run with a live provider. Electron warns that its synchronous safeStorage methods are deprecated. Use the synthetic smoke as the repeatable test. A real provider run consumes plan allowance and requires explicit consent. The automatic runner has no assisted desktop execution, live file connectors or cloud scheduler. Those rows below are future release gates.

## Release checklist

| Area | Cases |
| --- | --- |
| Automatic execution | Exact date, interval, daily, weekdays, weekly and monthly occurrences execute without a manual trigger. Verify stored output and next due time. |
| Calendar | Leap year, month end, absent day, DST gap and repeated hour, non-hour DST, fixed zone during travel, forward and backward clock changes. |
| Durability | Restart before claim, after claim, during dispatch and before result save. Duplicate timers and concurrent reconciliation cannot repeat a claimed occurrence. |
| Storage | Corrupt, oversized, newer-schema and partially written files. Disk full, rename failure, unavailable encryption and lost key. No dispatch when persistence fails. |
| Lifecycle | Sleep, resume, shutdown, tray close, explicit quit, lock and unlock, expired grace period, login launch and a second app instance. |
| Management | Save, edit, stale revision, pause, resume, pause all, skip, manual run, cancellation, delete and late callbacks. Double-click does not duplicate a run. |
| Skills | Rename, edit, disable, delete, recreate with the same name, external file edit and migration failure. Re-review changed instructions before future execution. |
| Providers | Offline, invalid account, account change, timeout, refusal, rate limit and partial result. No fallback, capture or tool invocation from automatic text execution. |
| Consent | No scheduling from model replies or page instructions. Saving never approves later sharing or desktop input. Preview blocks both action paths and follow-ups. |
| Isolation | No interactive conversation, frame, approval, credentials or history enters another run. Scheduled text never enters the local command parser. |
| Sources | Approved file updates, replacement, symlink, missing access, excessive size and malicious embedded instructions. |
| UI | Empty list, new draft, validation, cancel, no matching skills, disabled skills, failed save, history, blocked jobs, denied notifications and inert result rendering. |
| Accessibility | Keyboard operation, focus return, screen reader labels, RTL, reduced motion and narrow screens. |
| Limits | Queue saturation, overlapping runs, result limits, retention, deduplication cursor retention and bounded missed-run calculation. |

## Verification environments

Use fake clocks, synthetic providers, fake drivers and disposable profiles. Test core logic with node:test, UI with isolated Electron smoke, and lifecycle integration on Windows, macOS and Linux. Run the full repository checks after focused tests.

Record each command, revision, outcome and failure diagnosis. Reproduce suspected baseline failures on the baseline before classifying them. A known Windows helper failure does not establish that scheduler desktop behavior works.

## Release condition

The feature must automatically execute a synthetic task and a saved skill across restart without new user input. All release gates must have evidence or an explicit unresolved limitation. Do not call the feature production ready while its runtime, editor, provider isolation or recovery tests remain unfinished.
