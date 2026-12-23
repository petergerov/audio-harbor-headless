import { TypeBoxValidatorCompiler } from '@fastify/type-provider-typebox';
import type { FastifyInstance } from 'fastify';
import { HarborError } from '../errors.js';

/** What the file system says when a path is not there, not allowed or in use. */
const FILE_ERRORS = new Set(['EACCES', 'EPERM', 'ENOENT', 'ENOTEMPTY', 'EBUSY']);

/**
 * Schemas and errors for all routes. Every refusal reads `{ "error": "…" }`.
 * Bodies must have the types they say; query and path values, always text, are converted.
 */
export function setUpHttp(app: FastifyInstance): void {
  app.setValidatorCompiler(TypeBoxValidatorCompiler);

  // No body is an empty one: a route whose fields are all optional works without.
  app.addHook('preValidation', async (req) => {
    if (req.body == null && req.routeOptions.schema?.body) req.body = {};
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HarborError) return reply.code(err.status).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.code(status).send({ error: (err as Error).message });
    return reply.send(err); // Fastify logs it and answers 500
  });
}

/** For plugins that work on files the user names: a path that cannot be used is a 400. */
export function fileErrorsAre400(app: FastifyInstance): void {
  app.setErrorHandler((err, _req, reply) => {
    const { code, message } = err as NodeJS.ErrnoException;
    if (code && FILE_ERRORS.has(code)) return reply.code(400).send({ error: message });
    throw err; // on to the handler for all routes
  });
}
