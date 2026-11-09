// Sfn port: Step Functions execution control.
export interface Sfn {
  startExecution(args: { name: string; input: string }): Promise<{ executionArn: string }>;
  stopExecution(args: { executionArn: string; cause: string }): Promise<void>;
}
