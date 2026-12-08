// web-push 4.x 는 타입을 싣지 않는다. 우리가 쓰는 부분만 선언한다.
declare module "web-push" {
  export type PushSubscriptionLike = {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };

  export type VapidDetails = { subject: string; publicKey: string; privateKey: string };

  export type SendOptions = {
    vapidDetails?: VapidDetails;
    TTL?: number;
    timeout?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    topic?: string;
    headers?: Record<string, string>;
  };

  export type SendResult = { statusCode: number; body: string; headers: Record<string, string> };

  export class WebPushError extends Error {
    statusCode: number;
    headers: Record<string, string>;
    body: string;
    endpoint: string;
  }

  export function sendNotification(
    subscription: PushSubscriptionLike,
    payload?: string | Buffer | null,
    options?: SendOptions,
  ): Promise<SendResult>;

  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
}
