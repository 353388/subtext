// Public cloud-service config for this app: provisioned by the WorkBuddy cloud
// service (`wbapp_m6h2kQWG0ucmdLOrk6lOWr`) and safe to ship in the bundle —
// `publishableKey` only identifies the app, and the server enforces an exact
// Origin match. No model key ever reaches the browser.
import { createWorkBuddyCloud } from "@tencent-ai/workbuddy-cloud-sdk";

export const publicConfig = {
  endpoint: "https://subtext.app.workbuddy.host",
  oauthRelayBaseUrl: "https://www.workbuddy.cn/v2/as/genie-baas/oauth",
  publishableKey: "wbpk_m6h2kQWG0ucmdLOrk6lOWr_rKvxbwrofuPwjl6TY72ay1Q293zxCUIe",
};

export const cloud = createWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
  publishableKey: publicConfig.publishableKey,
});
