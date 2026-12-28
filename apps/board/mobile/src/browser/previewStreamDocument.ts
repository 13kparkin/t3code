import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import { PreviewStreamHostSetup } from "@t3tools/contracts/preview";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface PreviewStreamConfig {
  readonly access: DeviceHubAccess;
  readonly threadId: string;
  readonly tabId: string;
  readonly background: string;
}

const PreviewStreamDialogSchema = Schema.Struct({
  dialogId: Schema.optionalKey(Schema.String),
  type: Schema.String,
  message: Schema.String,
  defaultValue: Schema.String,
  authChallengeId: Schema.optionalKey(Schema.String),
});

export const PreviewStreamMessageSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("control"),
    canOperate: Schema.Boolean,
    controller: Schema.Literals(["agent", "you", "another-viewer", "unclaimed"]),
    generation: Schema.Number,
    dialog: Schema.NullOr(PreviewStreamDialogSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("status"),
    status: Schema.Literals(["connecting", "streaming", "error"]),
    detail: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("unauthorized") }),
  Schema.Struct({ type: Schema.Literal("gone") }),
  Schema.Struct({
    type: Schema.Literal("hostSetup"),
    need: PreviewStreamHostSetup.fields.need,
    command: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("unavailable"),
    reason: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("viewport"),
    width: Schema.Number,
    height: Schema.Number,
  }),
]);

export type PreviewStreamMessage = typeof PreviewStreamMessageSchema.Type;

const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(PreviewStreamMessageSchema));

export function parsePreviewStreamMessage(data: string): PreviewStreamMessage | null {
  return Option.getOrNull(decodeMessage(data));
}

const SAFE_WS_ORIGIN = /^wss?:\/\/(?:\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::\d{1,5})?$/;

export function wsOriginFromBase(wsBase: string): string | null {
  try {
    const parsed = new URL(wsBase);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;
    return SAFE_WS_ORIGIN.test(parsed.origin) ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function buildPreviewStreamDocument(
  config: PreviewStreamConfig,
  script: string,
  stoppedDetail: string,
): string {
  const wsOrigin = wsOriginFromBase(config.access.wsBase);
  const connectSrc = wsOrigin ?? "'none'";
  const safeConfig = JSON.stringify(config).replace(/</g, "\\u003c");
  const safeScript = script.replace(/<\/script/gi, "<\\/script");
  const safeStoppedDetail = JSON.stringify(stoppedDetail).replace(/</g, "\\u003c");
  const failure = `window.ReactNativeWebView.postMessage(JSON.stringify({type:"status",status:"error",detail:${safeStoppedDetail}}));`;
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src blob:; connect-src ${connectSrc};"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>html,body{height:100%;margin:0;overflow:hidden}body>div{position:fixed;inset:0;overflow:hidden}canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}</style></head><body><script>window.addEventListener("error",function(){${failure}});window.addEventListener("unhandledrejection",function(){${failure}});\n${safeScript}\ntry{BoardPreviewStream.start(${safeConfig});}catch{${failure}}</script></body></html>`;
}
