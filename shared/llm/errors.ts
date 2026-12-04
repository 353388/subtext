export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function providerErrorMessage(error: unknown): string {
  if (error instanceof ProviderError) return error.message;
  return "连接超时或网络不可达，请检查网络后重试。 / Connection failed or timed out.";
}

const REASONS: Record<number, string> = {
  400: "请求未被接受，请检查模型是否可用或缩小聊天范围 / Invalid request",
  401: "Key 无效或已过期，请运行 npm run setup 重新配置 / Invalid API key",
  402: "额度不足，请在该平台检查余额或计费设置 / Insufficient credits",
  403: "没有模型调用权限，请检查 Key 权限和模型访问权限 / Access denied",
  404: "模型或接口暂不可用，请检查平台公告 / Model or endpoint unavailable",
  413: "聊天过长，请缩小范围 / Request too large",
  422: "无法处理当前输入，请缩小聊天范围 / Invalid input",
  429: "请求受限，请稍后重试并检查账号限额 / Rate limit reached",
};

export function httpError(status: number, name: string) {
  return new ProviderError(
    status,
    `${name}：${REASONS[status] || "服务暂不可用，请稍后重试 / Service unavailable"}`,
  );
}
