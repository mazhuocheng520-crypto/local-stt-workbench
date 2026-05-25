export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export function notFound(message = "资源不存在") {
  return new HttpError(404, "NOT_FOUND", message);
}

export function badRequest(message = "请求参数错误") {
  return new HttpError(400, "BAD_REQUEST", message);
}

export function unsupportedMediaType(message = "不支持的文件类型") {
  return new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", message);
}
