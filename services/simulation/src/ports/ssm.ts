// Ssm port: read a limits parameter (cached by the caller for at most 60 s).
export interface Ssm {
  getParameter(name: string): Promise<string | undefined>;
}
