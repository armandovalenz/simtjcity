// Ecs port: stop a Fargate task of a run.
export interface Ecs {
  stopTask(args: { taskArn: string; reason: string }): Promise<void>;
}
