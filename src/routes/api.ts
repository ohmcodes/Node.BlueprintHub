// The REST API. HTTP only: the work is in functions/api.ts. Errors become JSON in app.ts.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { imageBodyLimit, type ApiService, type Fields } from '../functions/api.ts';
import { param, query, type Ctx } from '../libs/web.ts';
import { openApi } from './openapi.ts';

const fields = (req: FastifyRequest): Fields => {
  const { body } = req;
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Fields : {};
};

export default function apiRoutes(app: FastifyInstance, { config }: Ctx, api: ApiService) {
  const spec = openApi(config);
  const slug = (req: FastifyRequest) => param(req, 'slug');

  // Answers depend on the key, so nothing in between may keep them.
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.get('/api', (_req, reply) => reply.page('pages/api', { title: 'API and MCP', spec }));
  app.get('/api/openapi.json', async () => spec);

  const v1 = '/api/v1';
  app.get(`${v1}/blueprints`, (req) => api.search(req.actor!, query(req)));
  app.get(`${v1}/blueprints/:slug`, (req) => api.get(req.actor!, slug(req), query(req).version));
  app.get(`${v1}/blueprints/:slug/versions`, (req) => api.versions(req.actor!, slug(req)));
  app.get(`${v1}/me/blueprints`, (req) => api.mine(req.actor!));
  app.get(`${v1}/me/projects`, (req) => api.projects(req.actor!));

  app.post(`${v1}/blueprints`, async (req, reply) => reply.code(201).send(await api.create(req.actor!, fields(req))));
  app.patch(`${v1}/blueprints/:slug`, (req) => api.update(req.actor!, slug(req), fields(req)));
  app.delete(`${v1}/blueprints/:slug`, async (req, reply) => {
    await api.remove(req.actor!, slug(req));
    return reply.code(204).send();
  });
  app.post(`${v1}/blueprints/:slug/fork`, async (req, reply) => reply.code(201).send(await api.fork(req.actor!, slug(req))));
  app.put(`${v1}/blueprints/:slug/star`, (req) => api.star(req.actor!, slug(req), true));
  app.delete(`${v1}/blueprints/:slug/star`, (req) => api.star(req.actor!, slug(req), false));

  app.get(`${v1}/blueprints/:slug/images`, (req) => api.images(req.actor!, slug(req)));
  app.post(`${v1}/blueprints/:slug/images`, { bodyLimit: imageBodyLimit(config) },
    async (req, reply) => reply.code(201).send(await api.addImage(req.actor!, slug(req), fields(req))));
  app.delete(`${v1}/blueprints/:slug/images/:id`, async (req, reply) => {
    await api.removeImage(req.actor!, slug(req), param(req, 'id'));
    return reply.code(204).send();
  });
}
