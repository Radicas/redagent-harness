# Business execution performance

English | [中文](README.zh.md)

The goal is to handle design, simulation and manufacturing from a single request. Use a PCB editing smoke test to locate elapsed time and identify decisions that code could handle without losing verification evidence. The [initial observation](实验记录/首次观察.md) of more than ten minutes has no breakdown and cannot establish a bottleneck.

These developer notes are not actions, controller prompts or Skill dependencies. See the [host](../../../integrations/redpcb-host/README.md) and [business package](../../redpcb/README.md) for available functionality.

## Work sequence

The selected direction is [F: layered hybrid execution](02-执行架构优化.md). Review the [first measured run](实验记录/首轮实机采集.md), then start with CAP-01 in the [development plan](07-分层混合开发路径.md). The decision does not make Runner available.

1. P0: Check event coverage against the [metrics](01-性能基线与度量.md). Implement pure aggregation before connecting the host. Establish a reproducible [pilot](05-最小闭环优化试点.md) baseline.
2. P1: Choose one bottleneck by exclusive time and frequency. Evaluate [architecture](02-执行架构优化.md), [deterministic execution](03-确定性执行器.md) and [context](04-上下文与Token优化.md) separately, changing one variable per trial.
3. P2: Compare configurations and models after [regression checks](06-性能回归与验收.md). Update the [backlog](开发任务清单.md) and copy the [experiment template](实验记录/模板.md) for individual runs, controls, conclusions and limitations.
