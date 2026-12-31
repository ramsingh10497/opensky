# OpenSky scheduler architecture

The first local implementation supports unattended ChatGPT text, saved skill instructions and local reminders. See [Schedules](../PRODUCT.md#schedules) for implemented behavior and [verification](scheduler-verification.md) for coverage. The following design also describes future capabilities, including assisted desktop sessions, approved file sources, free-form date parsing and remote execution. These are outside the current runner.

## What a user can expect

**Primary acceptance criterion.** Once saved, an automatic task starts doing the work at each due time without a chat message, voice trigger, notification click or manual Run. For example, generate a writing exercise every two hours, prepare a checklist daily at 08:30, or run a saved planning skill every Monday at 09:00. A notification alone does not count as execution. With a fake clock and no user input, verify one execution per due slot, a stored result, and the correct next slot across restart.

Make **Automatic** the first choice for work that can run unattended. Show whether a task can finish unattended before saving. If a required capability is unavailable, identify it explicitly. Never substitute a reminder or assisted task without the user choosing that mode.

Create a task by typing, by speaking with local transcription, from Settings → Schedules, or from a saved skill. Review a plain-language summary, the next three occurrences, the time zone, the destination of any data, and what can happen without you. Save explicitly. Each occurrence has its own record. Find results and missed runs in Schedules even if notifications are off.

**First release runs on this computer.** With OpenSky running in the tray and the machine awake, local reminders and eligible text jobs can run unattended. A closed, sleeping or powered-off computer cannot execute them. Offer the existing Start at login option without changing it. Show this limitation before saving. No background service, remote credentials, automatic sign-in or new cloud storage.

## Product research and decisions

These are public behaviors, not claims about private implementations.

| Reference | Useful behavior | Decision for OpenSky |
| --- | --- | --- |
| [ChatGPT scheduled tasks](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt) | One-time and recurring work, monitoring, supported events and a management view | Start with time triggers and a single list. Keep event sources separate for later. |
| [Gemini scheduled actions](https://support.google.com/gemini/answer/16316416?hl=en) | Conversational scheduling, editable instructions, connected-app prerequisites and pause/resume | Show dependencies before saving and when blocked. Allow edits without deleting history. |
| [Claude Cowork scheduled tasks](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork) | Separate sessions, skills, on-demand runs, remote execution and approval-aware tools | Isolate each run. Keep approvals interactive. Remote execution needs a separate, opt-in service. |

## Three execution modes

| Mode | At the due time | Boundary |
| --- | --- | --- |
| Reminder | Save a local inbox entry and optionally notify. | No AI, screen capture, microphone or tools. |
| Automatic text | Send only the reviewed prompt or pinned skill instructions and occurrence time to the selected text provider. Store a text answer. | No prior conversation, live data, tools, files, screen or desktop. Only available for providers with a verified text-only adapter. Show possible usage costs and require explicit consent for recurring transmission. |
| Assisted desktop | Create a pending entry. On **Start**, show the intended window, provider and scope. Begin a fresh foreground session after the user authorizes access. | Default to enforced preview. An interactive run can use existing action controls only while attended. No time-based permission, replay of approvals or automatic retry of input. |

For a saved skill, select it once by ID during setup. At each due time the scheduler resolves that ID and starts the reviewed automatic task directly. A skill with a preview marker or flag always stays read-only. Choosing automatic text requires a separate review of exactly what leaves the computer. Unsupported providers offer a reminder or an assisted run, never a hidden fallback.

**Automatic work with data.** Extend the runner with explicit read-only sources, starting with a user-selected local text file. At setup, bind the file identity, size limit, allowed fields and provider destination. At each occurrence verify the source is unchanged in identity, reject symlinks or redirects to other files, read current content within the reviewed bounds and treat it as data. Block on access loss or scope changes. No folder scanning or implicit screen capture. For example, a weekly summary can read an approved local report and generate the result without anyone opening a window. Future connectors require equivalent revocable read scopes.

**Example.** “Every weekday at 9 AM, run @Monthly review.” The draft shows the saved skill, local time zone, next dates and “Waits for you to share a window.” At nine, the task appears even if the bar is busy. Open the synthetic attendance page and choose Start preview. The answer shows missing clock-outs, dates, recipients and a draft. The preview cannot type, click, send or submit. No approval carries into another occurrence.

**Unattended example.** “Every Monday at 8 AM, give me a writing exercise.” Choose Automatic text. A background request generates the exercise while the bar is closed. The result is available in History. If the request requires live material the adapter cannot access, explain the missing capability. Never invent a successful lookup.

## Interaction contract

1. **Create.** Intercept explicit scheduling commands before skill expansion in the bar and all final local-transcript paths. “Schedule @Weekly report” opens a draft without invoking the skill. Support a schedule-specific skill picker using the same enabled metadata as the bar. Keep ordinary mentions and existing built-in commands unchanged. Direct provider audio cannot write schedules. Offer the form when local transcription is unavailable.
2. **Clarify.** Parse common expressions locally. Require a date or recurrence, unambiguous time, time zone and task. Ask for missing AM/PM, resolve conflicting dates and list similar skills. Show the exact calendar date for “tomorrow.” Keep unrecognized text editable. Never infer a public holiday calendar from “weekdays.”
3. **Review.** Show title, task, mode, provider, data shared, next three runs, optional end date, missed-run policy and notification preference. Preview the exact prompt on demand. Save and Cancel are separate. Escape discards the draft. Saving never starts a test. Model output can propose text only.
4. **Manage.** Settings → Schedules groups Needs attention, Upcoming, Paused and History. Offer Edit, Pause, Resume, Skip next, Run now, Stop, Delete and Pause all. Show last outcome and next local date with zone. Run now is a separate occurrence with the same safeguards. It never moves the next scheduled time. Confirm deletion, cancel pending work and remove associated results. Show why a blocked task needs review.
5. **Deliver.** A private notification says a scheduled task needs attention or is ready. Opening it navigates to the matching record. It cannot start an action or approve anything. Keep a badge and inbox if notifications are denied. Never interrupt an approval window, steal focus or read sensitive output aloud.

Before UI implementation, follow DESIGN.md. Prototype the list, draft, review, run detail and blocked states, including empty, error, cancellation, keyboard navigation, RTL and reduced motion. Use existing bar sheets and Settings builders. Keep action approval in its separate window.

## Runtime and ownership

```mermaid
flowchart TD
  B[Bar, Settings, local speech] --> D[Validated draft]
  D -->|Explicit save| S[Main process schedule service]
  S <--> F[(Local schedule and run store)]
  T[Clock, startup, wake, unlock] --> S
  S --> C[Claim occurrence and advance cursor]
  C --> P[Check revision, consent and availability]
  P --> R[Reminder]
  P --> A[Isolated text adapter]
  P --> W[Wait for user]
  W -->|Start and grant scope| G[Foreground session and existing guard]
  R --> H[Local inbox and history]
  A --> H
  G --> H
  H --> N[Private notification]
```

| Proposed module | Responsibility and existing integration |
| --- | --- |
| app/scheduler/service.js | One owner after the single-instance lock and profile initialization in app/main.js. Register power events, reconcile and arm one timer. Dispose on will-quit. Inject clock, store, provider and notifier for tests. |
| app/scheduler/recurrence.js | Pure parser, validation, next occurrence and preview. Use the same code for editor and runner. |
| app/scheduler/store.js | Serialize main-process writes, validate versions and limits, commit a single snapshot using app/save-file.js. |
| app/scheduler/policy.js | Derive allowed capabilities from saved mode, current provider, skill revision, OS state and active user consent. Deny unknown combinations. |
| app/scheduler/runner.js | Claim queue, cancellation, provider timeouts, attended handoff and terminal states. Never call the raw command parser with stored or generated text. |
| app/scheduler/text.js | Narrow provider interface accepting text, deadline and AbortSignal, returning text only. No desktop callback registration. Reject tool requests. |
| app/skills.js | Add immutable local IDs and revisions. Resolve by ID and reuse prompt formatting without intent rematching. |
| app/preload.js, app/bar.js, app/settings.js | Scoped IPC, draft, list, details and inbox. No filesystem or provider credentials in the renderer. |
| app/main.js and app/controls/guard.js | Foreground session ownership, Stop, focus, takeover, per-action review and screen binding. Keep the existing review path. |

**Important integration constraint.** The current connect() reuses a live client and the interactive run() path can route local commands or capture a screen. Neither is a background job API. Extract a fresh-session factory for assisted runs and a separate text transport. Do not share live, request, lesson, previous frames, pending approvals or provider conversation IDs across jobs. The existing daily update timer remains independent.

## Persistence and identity

Use one versioned snapshot in the profile directory, scheduler.dat. Keep private payloads encrypted with the OS-backed safeStorage facility. Verify secure backend availability, including Linux fallback behavior. If unavailable, block scheduling until secure storage is restored. Keep provider keys in the existing credential store. The current skills.json remains plain text and must be disclosed as such.

| Record | Required fields |
| --- | --- |
| Schedule | Random ID, revision, enabled/paused/blocked/completed state, protected title, mode, protected prompt or skill ID plus reviewed revision, provider/account identity reference, consent scope, recurrence, zone, start/end, next due UTC, missed policy, notification preference, created/updated UTC |
| Occurrence | Unique key, schedule ID and revision, intended local date/time and zone, due UTC, manual or scheduled source, state, timestamps, execution ID, deadline, reason code, protected result and notification status |
| Store | Schema version, generation, global pause state, schedule map, bounded occurrence history, per-schedule high-water mark and pending notification IDs |

- Migrate existing skills by assigning random IDs once under the main-process writer. Preserve all fields, save atomically and verify before allowing links. Renames keep identity. A change to instructions, trigger, preview policy or provider scope invalidates prior consent. Recheck enabled state and reviewed content at dispatch, including external edits. Use a content fingerprint in addition to revisions. A recreated name never reconnects an old schedule. Disable, deletion, missing files and unreadable skills block dependent tasks. Re-enable requires reviewing affected tasks.
- Update schedules with an expected revision. Reject stale edits. Invalidate queued occurrences and cancel active work before applying an edit. Keep a tombstone until callbacks drain. Late replies cannot recreate deleted results. Never overwrite malformed or newer data. Disable scheduling and surface repair options while leaving regular chat available.
- Proposed limits for v1 are 50 active schedules, one background AI request at a time, one foreground owner, 8,000 instruction characters and 32 KiB per result. Retain up to 200 terminal records for at most 30 days, with clear-history controls. Keep active records and deduplication cursors separate from retention. Never persist raw images, microphone clips, tokens, approval responses or tool traces.

## Clock and recovery

Support one-time dates, elapsed intervals of at least 15 minutes, daily times, chosen weekdays, weekly and monthly schedules. Use structured fields, never arbitrary shell commands or user-supplied cron. Persist an IANA zone chosen at creation. Keep it fixed when travelling and offer an explicit change. Show times in both zones when different. Calendar schedules use wall time. Intervals use the original UTC anchor to prevent drift. Use Temporal if verified in the packaged Electron main process, otherwise review and pin a compatible polyfill before implementation.

| Situation | Proposed behavior |
| --- | --- |
| Spring gap or autumn repeated hour | Move a nonexistent time forward by the gap and show the adjusted preview. Choose the earlier repeated instant once. |
| Monthly day 31 | Skip shorter months. Offer “last day” as a distinct choice. |
| Sleep, shutdown or clock jump forward | Reconcile on startup and wake. Collapse missed runs into one summary. Deliver the newest reminder once. Allow only the latest automatic text run within 15 minutes of its due time. Older work needs Run now. Never replay desktop actions. |
| Clock moves backward or timer fires twice | Compare the durable cursor and occurrence key before claiming. Never repeat a claimed slot. |
| Locked computer | No screen access or foreground handoff. Hold private notifications. Defer text jobs until unlock within the grace window. Where lock state cannot be verified, require an attended start for private work. |
| Busy user or another approval | Keep assisted runs pending until opened, superseded by the next occurrence or 24 hours old, whichever comes first. Never interrupt a conversation. |
| Paused or edited task | Recompute strictly after resume or edit. No catch-up for the paused interval. Skip next advances one slot. Pause all survives restart. |

Arm one timer for the earliest due time with a one-minute maximum sleep to detect clock changes. Reconcile on resume, unlock and configuration changes. Process due items by time then ID. Bound catch-up by computing the latest due slot directly. A one-time task has no next slot after claim, but its pending entry stays actionable.

## Dispatch protocol and failure handling

1. Under a serialized write, re-read the schedule revision, validate the due slot and compute a key from schedule ID, revision and intended slot. Manual requests use a unique request ID to deduplicate double-clicks.
2. Persist the claim and advance next due in the **same replacement**. If persistence fails, do nothing externally. Release the writer before network or UI work.
3. Recheck policy and cancellation immediately before dispatch. Record running before a provider call. Store waiting-for-user before notifying. Use an execution token scoped to the occurrence. Recheck after every await and before desktop input. The renderer cannot supply a trusted execution token.
4. Persist completion and pending notification together. Send only after success. Deduplicate notifications by occurrence. A failed notification never reruns the task.
5. Recover claimed but undispatched work under policy. An interrupted running job becomes “Outcome unknown” and requires manual review. Never automatically repeat an uncertain request, partial desktop action or paid call. Exactly-once external effects cannot be guaranteed after a crash.

| State | Permitted next states |
| --- | --- |
| Claimed | Waiting for user, running, blocked, missed, cancelled |
| Waiting for user | Running after fresh authorization, missed, cancelled, blocked |
| Running | Completed, failed, cancelled, outcome unknown |
| Terminal | Immutable. A manual retry creates a new linked occurrence. |

Use a provider timeout and AbortController. Retry only local readiness checks before dispatch, with bounded backoff inside the grace window. Stop cancels the active run, releases its resources and revokes its session. Pause also suppresses future occurrences. Delete cancels and removes the schedule. If a provider already accepted text, cancellation cannot retract it. Preserve an honest outcome if an external effect may have happened.

## Trust boundaries and interfaces

- Expose named request handlers for list, preview draft, save, pause, resume, skip, run now, cancel, delete, history and result. Validate the originating bar frame, payload sizes, enums, IDs and expected revisions. Return summaries by default. Load private details only for the selected record. Use separate main-to-bar state updates. No generic execute endpoint or renderer-driven approval.
- Resolve skill and provider identity again at execution. Block on account changes, expired authorization, missing model capabilities or reduced permissions. Never silently change provider. Treat model output, page text and stored instructions as untrusted data. They cannot schedule, modify or approve other tasks. Render results as inert text.
- Enforce assisted preview from a structured capability independent of wording in the prompt. Deny model actions before batch execution for both direct and screen-bound tools. Keep the restriction through follow-ups. Never pass scheduled text to local shortcuts. An attended interactive run must use existing review mechanisms, including mandatory review for skill actions, and stop on lock, target change, takeover or cancellation. A timer never approves sending email, sharing data or recording attendance.
- Log only local reason codes, duration, lateness and aggregate counts. No prompt fragments, recipients, titles, access tokens or screen text in logs or lock-screen notifications. No new telemetry. Document storage, providers, costs, deletion and recovery in PRODUCT.md and SECURITY.md before release.

## Delivery and verification

| Stage | Deliverable | Release gate |
| --- | --- | --- |
| 1 | Validated recurrence, snapshot store, reminders, inbox, management and global pause | Fake-clock and restart tests prove no duplicate delivery. Existing chat and Skills tests remain green. |
| 2 | Typed and local-voice drafts, skill IDs, assisted preview and attended handoff | Cancel and stale drafts never save. Disabled, deleted, edited and recreated skills never run under old consent. Both model action paths are blocked in preview. |
| 3 | Automatic text for one verified provider, protected results and cost disclosure | Fake provider proves zero capture, tool registration, history leakage or fallback. Verify cancellation, timeout and account switching. |
| 4 | Automatic jobs with an explicitly approved read-only source | A synthetic file changing between runs yields updated summaries without interaction. Replacement, missing access, excessive size and embedded instructions cannot broaden access. |
| 5 | Cross-platform rollout, recovery UI and documentation | Isolated Electron smoke on Windows, macOS and Linux. Verify lock/unlock, denied notifications, tray lifecycle, startup and accessibility. Record baseline failures separately. |

**Failure injection.** Exercise the instant before claim, after claim, after dispatch and before result save. Simulate disk full, corrupted JSON, missing encryption keys, two timers, simultaneous edit and wake, duplicate notification clicks, leap day, half-hour DST, travel, prolonged sleep, offline providers and an active approval. Verify zero unintended input with fake drivers. Include synthetic attendance and unrelated writing tasks. Never use a real mailbox or employee account.

**Rollout.** Ship reminders first behind a disabled-by-default development flag. Enable additional capabilities only after their gates pass. Provide Pause all and an emergency runtime disable that stops dispatch without deleting definitions. Older builds must leave unknown schemas untouched. Design cloud execution, event triggers and multi-device ownership separately if later required. A cloud worker would need explicit data consent, revocable credentials and a single authoritative claim service before it could run while this computer is off.
