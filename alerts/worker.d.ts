// Types for tests that import the Worker (the Worker itself is plain JavaScript).
export const MAX_DEVICES: number;
export function allowedOrigin(env: { APP_ORIGINS?: string }, origin: string | null): boolean;
export function validSub(sub: unknown): boolean;
export function validRules(rules: unknown): boolean;
declare const handler: {
  fetch(req: Request, env: unknown): Promise<Response>;
  scheduled(event: unknown, env: unknown): Promise<void>;
};
export default handler;
export class Watch {
  constructor(ctx: unknown, env: unknown);
  fetch(req: Request): Promise<Response>;
  tick(): Promise<void>;
}
