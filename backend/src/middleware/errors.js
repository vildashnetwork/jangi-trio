export class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const notFound = () => { throw new AppError(404, 'Route not found'); };

export const errorHandler = (err, req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) req.log?.error(err);
  const message = err instanceof AppError || status < 500 ? err.message : 'Server error';
  res.status(status).json({ error: message });
};
