# Subagents

Use subagents whenever they help. This list only decides which model runs them.

What I say in chat comes first. Otherwise, for any subagent work, such as implementation, review or research, use the first of these that is available, always at the latest version of the model:

1. DeepSeek Flash on OpenCode Go.
2. DeepSeek Flash on DeepInfra.
3. OpenAI terra, effort high or xhigh.
4. Claude Sonnet, effort xhigh.

The stronger models are OpenAI sol (effort high or xhigh), OpenAI astra (effort high) and Claude Opus (effort medium or high). Use them only when I ask, or when a task is really tough and needs a smarter model. That should be rare, and mostly for review and analysis, not implementation.

Run Claude models in Claude Code and every other model in OMP, with `omp -p --model <provider/model> --thinking <effort> "<prompt>"`.
