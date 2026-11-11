// Module-private registry of running controllers (RT-18). The panel reaches `reconnect` and
// `retryLoad` through it; the shell only ever sees `{ start, stop }`.
export interface ControllerCommands {
  reconnect(): void;
  retryLoad(): void;
}

const activeControllers = new Map<string, ControllerCommands>();

export function registerController(runId: string, commands: ControllerCommands): void {
  activeControllers.set(runId, commands);
}

export function unregisterController(runId: string, commands: ControllerCommands): void {
  if (activeControllers.get(runId) === commands) activeControllers.delete(runId);
}

export function commandsFor(runId: string): ControllerCommands | undefined {
  return activeControllers.get(runId);
}
