# Prompts and process

The brief says: *"Don't hide your process — show us the prompts you used to unblock logic."* This file records how AI was used.

## 1. Build-time: prompts given to the AI assistant (Claude)

The assignment page was photographed and attached; the requests were:

1. *(attached photo of the assignment page)* "Give full code"
2. "Give full code after reading every line minutely"

From the assignment text the assistant derived the requirements (see README table). The decisions below were the "logic-unblocking" parts of that work:

| Problem | Decision made |
|---|---|
| How to express order **and** dependencies **and** branching in one JSON | Ordered `steps[]`; each step has `dependsOn: [{id, label}]`; Decision branches are labelled edges (`Yes`/`No`) |
| LLM output can be messy | A single `normalize()` repairs types, ids, dangling deps, cycles and ordering before anything is rendered |
| Making edits safe | Deleting a step re-wires its followers to its dependencies; adding inserts in-line; UI forbids dependencies that would create a loop |
| "Regenerate after modifications" | Live re-render from JSON on every edit, plus *Regenerate from my edits* which sends the edited JSON back to the LLM with the text box as an instruction |
| Works without an API key | Same `workflow-core.js` runs a basic rule-based generator in Node and in the browser |
| Don't over-engineer | Zero dependencies, no database/auth/Docker; `node server.js` |

> Add your own prompts here if you used other tools (Cursor, Copilot, ChatGPT, v0…) while changing the project — the brief asks for them.

## 2. Run-time: the prompt the app sends to the LLM

The full text lives in [`prompts/workflow-system-prompt.txt`](prompts/workflow-system-prompt.txt) and is loaded by `server.js`.

Summary of what it enforces:

* Return **only** a JSON object: `{ title, steps: [{ id, name, type, actor, description, dependsOn: [{id, label}] }] }`.
* `type` is exactly one of Input, Approval, Notification, Decision, Action, End, with a definition of each.
* Steps in execution order; `dependsOn` for dependencies; parallel steps share dependencies; joins list all parents.
* Decisions need at least two labelled branches; time limits (e.g. "48 hours") must show up in a Decision or step text.
* At least one End step, no cycles, no dead ends.
* If `CURRENT_WORKFLOW` is supplied (the *Regenerate from my edits* button), keep the user's edits and apply the new instruction on top.

User message sent with it:

```
Business process description:
<the text typed in the box>
```

or, when regenerating:

```
Instruction (may be empty):
<the text in the box>

CURRENT_WORKFLOW:
<the edited workflow JSON>
```
