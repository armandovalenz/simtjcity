# simtj-evaluation-agent

The **evaluation product agent** (Python Strands agent on Amazon Bedrock AgentCore Runtime).

- Reports **interpret** computed comparisons and cite them. They compute no numbers:
  `services/comparison` is the single producer of deltas.
- Demand is **synthetic** and every result is **simulated**, never observed traffic.
- Incomparable runs are disclosed, not compared. No causal or predictive claims.

Status: pure core only (tasks 1 to 7 of `.kiro/specs/ai-evaluation-agent/tasks.md`). Every model,
tool and AWS dependency is a port with a labelled FAKE in-memory implementation. The real-model
path is environment-dependent and has not been run.
