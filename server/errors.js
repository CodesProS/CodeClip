export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
    this.expose = true;
  }
}

export function sendError(res, error) {
  if (error?.type === "entity.parse.failed") {
    res.status(400).json({
      error: "invalid_request",
      message: "The request was not valid JSON.",
    });
    return;
  }
  const tooLarge = error?.type === "entity.too.large" || error?.status === 413;
  if (tooLarge && !error?.code) {
    res.status(413).json({
      error: "image_too_large",
      message: "That upload is larger than 12 MB. Use a screenshot under 8 MB.",
    });
    return;
  }
  const status = Number(error?.status) || 500;
  const code = error?.expose ? error.code : "server_error";
  const message = error?.expose
    ? error.message
    : "The companion could not complete that request.";
  res.status(status).json({ error: code || "server_error", message });
}
