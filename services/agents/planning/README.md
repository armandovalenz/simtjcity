# simtj-planning-agent

The planning **product agent** of SimTJ City: a Python Strands agent on Amazon Bedrock
AgentCore Runtime that proposes candidate patch sets for a study area.

- A proposal changes **nothing** until a human approves it and the Approval_Endpoint
  (`services/api`) validates it mechanically. The agent never writes scenario versions.
- Baseline demand is **synthetic**; every proposal states that assumption.
- Proposals carry no predicted numbers: a number in candidate text must trace to an
  operation or to a tool result.

Status: pure core (limits, logging, access, validation, tool shaping, Output_Guard, retry
policy, status view). Real Bedrock/AgentCore paths are environment-dependent and not run.
