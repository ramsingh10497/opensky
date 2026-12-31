# Continuing a desktop request

## Architecture and acceptance plan

Keep the current request, model conversation, screen binding, approval policy and cancellation signal. Each provider owns one round budget per request. A shared policy checks progress at the existing 20-round boundary. Never submit the original request again or synthesize a click on Carry on.

The desktop guard records distinct observed screen outcomes after verified input. Retain only short-lived fingerprints in memory and reset them with the guard. Waits, corrections, model claims, repeated pictures and uncertain outcomes cannot establish progress. No new capture or provider destination is needed.

Allow another 20 rounds when at least three distinct new outcomes occurred in the current block, with progress in the last three rounds and the guard still clear. Allow at most 100 rounds per request to bound cost and runaway execution. Keep the existing pause if evidence is missing or the limit is reached. Existing repeat detection, Stop, takeover, target checks, preview and mandatory approvals take precedence throughout. The provider's terminal answer still goes through the existing final verification. No background scheduler action gains access to the desktop.

## Scroll recovery

An uncertain scroll preserves earlier progress without increasing it. At a checkpoint the provider can still inspect the current picture and choose the next step. If the usual threshold is missing, allow up to three recovery rounds within the same overall cap. Verified progress can then unlock the rest of the block. A scroll cannot renew this allowance indefinitely. The original batch stays interrupted, and the existing guard rejects repeated failed input, lost focus and takeover.

## Page changes before input

When an unsent action encounters a redraw, wait up to four seconds for a slow page in a positively identified, unchanged window. Recheck focus, user activity, cancellation and observation identity during the extra wait. Discard the old action and request a new decision using a fresh picture. At the round boundary, give that decision the same short recovery allowance as a scroll. Keep the existing limit of two replans, approval binding and all hard stops for ambiguous or changed targets.

## Temporary popups

For an unsent action interrupted by a popup in the same app, poll focus for up to three seconds without sending input. Require a known original window, unchanged input counters and pointer, the same observation and no approval. Only after the original window and any relevant field return can the normal redraw checks request a fresh decision. Never dismiss or approve an unknown dialog. Stop on takeover, app change, missing identity, persistent obstruction or cancellation.

## Repeating work

Check for repeated sequences in the shared desktop guard before sending input. Keep a short, request-scoped history of verified action and picture fingerprints. Block another pass through the same cycle and preserve the existing repeat pause. Different actions and scrolling through new pages must still work. Stop clears the history.

## Manual terminal commands

Keep the typed bar route separate from AI, voice, skills and schedules. Parse a closed list of read-only diagnostics locally. Reject unknown command lines before any provider receives them. Use the existing separate approval window, launch a fixed executable directly without a shell, pass a minimal environment and limit time and output. Stop cancels execution. Return plain text locally and keep it out of conversation history.

## Interactive execution

Extend the manual route with three explicit operations. Open a fixed terminal without passing any user text into it. Launch an application selected through the native file picker. For a one-shot run, choose a local executable and supply a JSON array of literal arguments, or give JavaScript directly to an installed Node runtime. No renderer-provided executable path, shell command string, model tool, saved consent or PATH search. Only the current typed task owns the request.

Resolve and check the local executable before review and again before spawning. Display the path, working directory and exact arguments. Reject changed targets, missing programs, hidden controls and oversized input. Cancel the review or Stop to prevent dispatch. Keep launched windows independent. Bound one-shot execution time and output, cancel via the task signal and return local text only. Programs run as the current user, not in a sandbox.

## Voice and text terminal proposals

Use the existing interactive desktop tool schema for providers that support structured calls. The model can propose one OS-specific command as a standalone step with the run effect. Resolve the executable locally. Pass literal arguments after approval without shell interpretation. Keep manual program selection and JavaScript on their independent typed route.

Validate the full batch and current capture. Refuse proposals in skills, preview, read-only, learning and single-window sessions. Close the model connection and release sharing before handing the command to a new local task. Use the separate approval window even with reduced reviews. Recheck the executable after approval. Output stays local and cancellation cannot trigger a second model attempt. A new user request starts a new session.

Test typed and audio requests using synthetic provider calls, fake process drivers and a disposable Electron profile. Check consent, invalid arguments, mixed actions, stale inputs, preview, refusal, cancellation and isolation of results.

## Visible terminal handoff

Replace the short diagnostic catalog for interactive AI requests with one executable name, literal arguments and an optional expected output fragment. Separate the display and execution phases. The launcher opens a new native terminal with the installed Node runtime and a fixed, packaged worker. Only a random session address and one-use connection ticket accompany the worker path on the launch command line. No proposed command is pasted into a live shell, no clipboard is changed and no synthetic Enter is sent.

The worker stages the exact text at an inert prompt and acknowledges it over a one-use local channel. Only then may the independent review appear. Refusal, loss of the terminal, timeout and Stop invalidate the request. Bind approval to one executable identity, argument vector, working directory and optional output check. Never fall back to an invisible process. Resolve executables against absolute installed PATH entries. Exclude command interpreters and shell syntax. Close sharing before staging.

After approval the worker launches the reviewed program directly from that terminal. Capture bounded output and the real exit code. A requested output check must also pass. An exit code alone cannot prove external effects. Leave the result visible, never give it to the provider and never retry automatically. Exercise the worker protocol with disposable fixtures, including failure, tampering and cancellation.

Run `node scripts/continuation-smoke.js` for simulated text and audio without real commands. For an interactive Windows or Linux check, run `node scripts/terminal-review-smoke.js`. Review the installed Node path before allowing its version query. No approval is simulated in this check.

## Verification

Use synthetic requests and fake drivers. Prove a long request finishes in one conversation with no duplicated input. Exercise stalled and repeated outcomes, cancellation, stale progress, the upper bound, new requests, provider corrections and approval boundaries. Run integration tests across ChatGPT, chat completions, local vision, Gemini and Realtime, followed by repository and isolated Electron checks.
