# Conversation memory

## Scope and boundaries

Interactive bar sessions own memory. One main-process service binds each session to the active provider and, for a custom service, its endpoint. Each scope has independent opt-ins for local text history and sending context. Changing connections must never transfer history. A profile is the local trust boundary. Changing accounts at the same service requires clearing or turning off recall first.

1. Resolve local commands, settings, skills and transcription first. Record only eligible final text turns from interactive providers. Never read the screen, audio buffer, approval answer, task arguments or tool output to build a memory. Skip sensitive-looking turns. Model replies are untrusted and may still describe private data.
2. Keep a bounded, versioned encrypted snapshot per connection using the scheduler’s OS key store and atomic replacement pattern. No new native dependency. Keep storage behind an interface so a larger indexed store can replace it later. Fail closed on a missing key store, malformed file or failed write. Never silently replace a damaged file.
3. Retrieve bounded, relevant user context locally. Treat all recalled text as quoted background. Only an explicit Continue loads prior answers. Direct audio without text can use saved notes and selected conversation context where the protocol supports instructions. Never transcribe secretly or route elsewhere.
4. Use the desktop guard’s independent observations to distinguish failure, uncertainty and visible progress. Remember failed strategies as cautions and user corrections as preferences. Never learn instructions from generated replies. A previous action or approval cannot authorize new input. Stop, preview, the target checks, and fresh approval remain authoritative.
5. Use bar-only IPC for search, detail, edits and deletion. Keep history local when recall is off. Invalidate stale sessions on edits, disabling, clearing and switching chats. Continue opens a fresh request, with no automatic work or replay. Schedules, CLI, setup, skill and workflow editing, and local commands stay outside memory.

## Lifecycle and compatibility

The main process resolves the destination before creating a session. A bar settings change needs the current archive revision. Successful edits replace the encrypted snapshot before changing the in-memory state, invalidate existing sessions and close the live conversation. If saving fails, that archive stops participating in requests. An explicit successful settings change can restore it. The previous file stays intact. Unknown versions are rejected. Future migrations should validate the original, transform a copy, validate the result, and use the same atomic replacement.

| Connection | Context sent | Eligible history |
| --- | --- | --- |
| ChatGPT, OpenAI, Google, OpenRouter, TrustedRouter, Vercel, DeepSeek and custom gateways | Text requests and, for supported audio inputs, a separate text part | Typed or transcribed turns |
| OpenAI Realtime | Text in the initial request for a turn | Typed turns |
| Gemini Live and OpenRouter Live | Text request or background context at the start of streaming | Typed turns and turns with an input transcript |
| On-device vision, Ollama and LM Studio | Initial model prompt | Typed or transcribed turns |
| MiniCPM Live | None. The existing adapter sends audio and video only. | None. Its captions are model answers. |

The archive keeps up to 60 chats, 40 turns per chat and 40 notes, with a combined 768 KiB budget. Search is local. A request can use up to six preferences and two earlier matching questions. Continue adds excerpts of at most four exchanges once per selection, even when saving is off. For a new provider, bind a distinct destination, add context only on the first model round, and test what actually leaves the app. Never add an implicit transcription service.

The app recognizes explicit English correction patterns in user text. It can relate “I meant the desktop app” to a preceding simple launch request. A user-edited note takes precedence over an automatic correction. A provider transcript can populate history but cannot teach a preference. An interruption never creates a preference. No model is trained. A task that changed targets, stalled, stopped or could not be verified can supply a caution on a related future request. This does not establish what action succeeded.

Continue expires on the first attempted input, including an input excluded by the text filter. A later turn can still use ordinary recall. It cannot receive selected answers or join a chat whose selection expired unused.

New notes and edits use the same normalized comparison. On loading a legacy archive, exact duplicates collapse in memory after validation, with manual ownership taking precedence. The next successful write persists the result. At the 40-note limit a new preference returns a nonfatal warning after the chat commits. The bar displays it with the answer. Saved memories still lets you edit or delete notes.

Launch matching compares the whole app name before filtering short search terms. Exact corrections rank ahead of unrelated notes. Automatic preferences require a concrete statement in supported English patterns. Generated titles and quoted excerpts stop at grapheme boundaries within the existing length limits.

## Release checks

Exercise a cold restart, capture and recall separately, cross-connection isolation, correction replacement and deletion, user-controlled continuation, failed and uncertain tasks, disabled storage, invalid IPC, corruption, capacity and failed writes. Check actual provider request shapes using synthetic transports, then exercise the real Electron settings and bar in an isolated profile. Run the project checks and compare unrelated smoke failures to baseline. Never use live account credentials or real desktop input for these tests.

Run `node --test test/memory.test.js test/intelligence.test.js`, `npm run check`, `node scripts/memory-smoke.js`, `node scripts/continuation-smoke.js` and `npm run smoke`. The memory smoke test requires working OS encryption. It launches three processes with the same disposable profile and checks what reaches a synthetic ChatGPT connection before and after erasure.

Both switches default to off. For a local rollback, turn off context and saving for each enabled connection. Use Erase all memory before downgrading if you want to remove the saved content. Local erasure cannot retract data already shared with a service.
