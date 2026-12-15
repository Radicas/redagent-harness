# Agent Note: RedEDA atomic capabilities and sequential execution

Status: proposed

English | [中文](2026-12-13-rededa-skill-execution.zh.md)

## Problem

Steps 8–10 of the [minimum loop experiment](../../../../rededa_bussiness_package/redpcb/bussiness/最小闭环实验/SKILL.md) need three skills, four actions and several more editor calls. Drawing two rectangles produces A and B. Merging invalidates both, and the void must target the new object C. Asking the model to interpret every receipt, poll status and pass identifiers adds latency even when all inputs are known. A dedicated test command would make its actions hard to reuse in other engineering tasks.

The [action loader](../../../../integrations/redpcb-host/business-actions.js) expands `requires` into a deduplicated dependency set. It cannot express multiplicity, individual arguments or result references. The [tool declarations](../../../../rededa_bussiness_package/redpcb/capabilities.json) alone also cannot establish readiness. A merge needs checks, status queries and object reads listed by the [adapter](../../../../integrations/redpcb-host/adapters/pcb.js) in addition to submission.

## Proposal

Trial one shared entry in autonomous development sessions. The engineering subagent submits a short ordered sequence of actions. The host proceeds until a new decision or missing evidence requires a stop. Retain [project ownership and interaction routing](2026-12-11-rededa-project-agent-ownership-and-interaction-routing.md): the controller delegates the entire goal once and supervises; the engineering subagent owns the design, chooses actions and asks the user directly. Restricted mode does not enable sequential execution. The minimum loop supplies test inputs and acceptance criteria only, never a product capability.

### Definitions, invocations and results

| Object | Owner | Required information |
|---|---|---|
| Capability definition | Atomic skill in the domain package | One independently verifiable engineering outcome, inputs and units, required read and write tools, preconditions, evidence and stop conditions. Keep the skill ID and optionally associate a versioned implementation. |
| Invocation | Engineering subagent | A name unique within the sequence, skill ID, parameters and references to verified prior outputs. The host supplies identity, binding and permissions from the current project. The model cannot select another instance. |
| Result | Domain implementation evaluates criteria; host records facts | Invocation name, status, usable outputs, evidence references, writes made and unresolved questions. Preserve completed actions. The sequence is not a transaction that can roll back. |

Prefer a single tool when it delivers the outcome. Provide implementations only for stable, repeated sequences with automatic verification. A trusted product plugin registers them by skill ID. Domain documentation does not confer code execution rights. The model continues to follow instructions for skills without implementations. Initially allow only ordered actions, literals and references to earlier results. Reject arbitrary scripts, loops and lists of raw MCP calls.

### Four invocations for steps 8–10

The engineering subagent could submit this example given a confirmed `CONDUCTOR/TOP` layer and `dynamic_solid` fill, with all coordinates and dimensions in mm. `A`, `B`, `C` and `D` name invocations. The host resolves references; these names are not editor object identifiers.

```text
A = create-copper-rectangle(layer=TOP, net=GND, from=[20,20], to=[60,60])
B = create-copper-rectangle(layer=TOP, net=GND, from=[50,40], to=[90,80])
C = merge-copper(objects=[A.object, B.object])
D = create-copper-void(object=C.object, center=[55,50], size=[5,5])
```

1. Before writing, verify the design, units and precision from step 1, then validate arguments, references, implementations and required tools. Look up the exact net. If a successful query finds no match, the engineering subagent lists real candidates and offers a substitution for this run, skipping the group or stopping. Recheck the substitute on the original board and use it for both A and B. A query error is not a missing net. Wait for an unambiguous answer.
2. [Rectangle creation](../../../../rededa_bussiness_package/redpcb/skills/create-copper-rectangle/SKILL.md) reads each object back and checks layer, net and geometry. Stop on ambiguous identity. If A succeeds and B fails, report A, do not redraw it and do not submit C.
3. [Merge](../../../../rededa_bussiness_package/redpcb/skills/merge-copper/SKILL.md) checks layer and overlap, submits once and queries status within configured limits. A submission receipt cannot release D. Publish `C.object` only after completion, a read confirming the two targets became one and a current object identifier. Retire the old identifiers. Do not claim complete geometry without verifying the contour.
4. [Void creation](../../../../rededa_bussiness_package/redpcb/skills/create-copper-void/SKILL.md) converts the center to the lower left corner `(52.5, 47.5)` and passes explicit units. Verify the requested new void on C before reporting success. None of the four actions saves the design.

### Execution and interruption

Prefer the existing [tool pipeline](../../../../packages/core/tools/README.md) and [nested program calls](../../../../packages/core/tool-registry-ptc/README.md). Every inner call must retain project policy, [binding checks](../../../../integrations/redpcb-host/binding.js), argument validation, cancellation and logging. Disable the implementation if these checks cannot be preserved. Bind only the definitions the implementation needs without narrowing other engineering subagent permissions by skill. Measure fewer model requests separately from any experiment with on-demand catalog presentation.

| Outcome | Continuation |
|---|---|
| `verified` | Publish only outputs that meet their criteria. Continue to the next invocation. |
| `needs_input` | Retain verified results and question identity. Apply the answer only to this task. Revalidate design and preconditions before continuing at the blocked action. |
| `skipped` | Require both scenario permission and explicit user consent. Mark steps 8–10 as unverified and allow step 11, never a full pass. |
| `blocked` or `failed` | Distinguish refusal before dispatch from known failure. Report cause and prior effects, stop the sequence and never switch tools to bypass refusal. |
| `unverified` | Execution is confirmed but evidence is incomplete. Withhold dependent outputs and seek only the missing evidence without repeating the action. |
| `unknown` | The write outcome is uncertain. Stop subsequent writes, including direct tool calls. Check only the original operation. Ask for manual verification if evidence is insufficient and never resend automatically. |

Before sending a write, the host persists the project, task, invocation, resolved arguments and pending state. It attaches the receipt and readback evidence after dispatch. If recording fails, do not send. The host recovers from project state, the session logs model-visible tool results, and controller monitoring receives only phases and failure codes for these actions. After cancellation, disconnect or restart, treat uncertainty about dispatch as `unknown`. Revalidate the same design and resolve objects again after rebinding. Never carry old identifiers across bindings. Remain paused if the evidence cannot uniquely identify the original operation. Recovery records do not authorize automatic writes.

### Reuse across other steps

| Experiment steps | Another constraint on the same model |
|---|---|
| 0–2: preflight, readiness and outline | Reads can establish preconditions. Missing units or a design mismatch blocks writes. Verify both outline layers separately. |
| 3–7: import, placement and editing | Compare placement with the current import count. Show effective settings and await confirmation at step 4. Zero remaining components cannot replace the placement receipt. Resolve the moved object again before rotation. |
| 11–12: inspection and view | Record inspection completion separately from violation count. Zoom does not modify the design. |
| 13–17: export, save and exit | Do not guess a Film selection. Defer exports only as the scenario permits. Exit requires a successful save receipt and verification of deferred outputs. An editor receipt is not independent disk verification. |

## Alternatives considered

**Write a minimum loop executor.** A fixed sequence can reduce latency, but embeds test coordinates, net selection and exit rules in product code and prevents independent reuse of merge.

**Generate a whole program on every run.** Useful for exploration, but generated code alone cannot guarantee consistent confirmation, verification and interruption handling for writes.

**Implement check, execute, verify and recover for every MCP tool.** A query alone can be a complete capability, while one asynchronous merge requires several tools for verification. Defining capabilities by engineering outcome avoids redundant implementations in both cases.

## Acceptance criteria

- Provide an implementation only for `merge-copper` in the first experiment. Given two existing target objects, one model tool call must cover checking, submission, status queries and readback without an inner model request. A failed check produces zero submissions. A timeout after submission leaves exactly one submission. Standalone merge requires no minimum loop.
- Then compose A–D. Run the original path and proposed path three times each on separate disposable boards with the same netlist, model, editor version and explicitly chosen valid net. From requesting A to receiving D's verification, compare median model request count, model wait, tool time and elapsed time. Report human wait separately and list every failure. Target at most three model requests on the normal path and at least a 50% reduction in median elapsed time without losing evidence.
- Simulate a missing net, substitution, skipping the group, failure of B, restart after merge timeout, changed binding, stale object and cancellation. Check actual write counts, targets and resume points. Replay recorded sessions to check reporting, questions and unverified outcomes.
- Test dependency stops with a count mismatch at steps 3–4 and a missing save receipt at step 16. Removing `pcb-min-loop` from the release configuration leaves atomic capabilities usable. Shared execution code contains no test step numbers, default net names or PCB tool names.

## Risks

The editor may not provide correlatable receipts or stable object identifiers. Retain manual verification in that case and do not promise automatic recovery after crashes. Establish what evidence the editor can provide in the first experiment before expanding execution.

An implementation can diverge from its skill instructions. Verify both against the same success and failure examples. Report incompatible implementation versions or tool parameters before writing. Never restart from the beginning through the model once writes have started.
