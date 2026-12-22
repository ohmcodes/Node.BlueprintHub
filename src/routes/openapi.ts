// The description of the REST API served at /api/openapi.json and shown at /api. test/api.test.ts
// compares its paths with the routes, so add both together.
import type { Config } from '../config.ts';
import { BLUEPRINT_TYPES, CLASS_TAGS, ENGINE_VERSIONS, EXPIRATIONS, VISIBILITIES } from '../functions/constants.ts';
import { MAX_IMAGE_BYTES, MAX_IMAGES } from '../libs/images.ts';

const string = { type: 'string' };
const integer = { type: 'integer' };

const fields = {
  title: { ...string, maxLength: 120 },
  content: { ...string, description: 'Graph text as copied in the Unreal editor ("Begin Object" blocks).' },
  ue_version: { ...string, enum: ENGINE_VERSIONS },
  class_tag: { ...string, enum: ['', ...CLASS_TAGS] },
  description: { ...string, description: 'Markdown.' },
  visibility: { ...string, enum: [...VISIBILITIES] },
  project_id: { ...integer, description: 'One of your projects, from /api/v1/me/projects.' },
  tags: { type: 'array', items: string, maxItems: 10 },
  video_url: { ...string, description: 'An https:// address.' },
  confirm_secrets: { type: 'boolean', description: 'Save even though the text looks like it holds a secret.' },
};

const body = (required: string[], extra: Record<string, unknown>) => ({
  required: true,
  content: { 'application/json': { schema: { type: 'object', required, properties: { ...fields, ...extra } } } },
});

const slug = { name: 'slug', in: 'path', required: true, schema: string };
const inQuery = (name: string, schema: object = string) => ({ name, in: 'query', required: false, schema });
const locked = [{ apiKey: [] }];
const answers = (status: number, description: string) => ({ [status]: { description }, 'default': { description: 'Error: {"error": "what went wrong"}' } });

export const openApi = (config: Config) => ({
  openapi: '3.1.0',
  info: {
    title: 'BlueprintHub API',
    version: '1',
    description: 'Send your key as "Authorization: Bearer bph_...". Reading public blueprints needs no key.',
  },
  servers: [{ url: config.baseUrl }],
  components: { securitySchemes: { apiKey: { type: 'http', scheme: 'bearer' } } },
  paths: {
    '/api/v1/blueprints': {
      get: {
        summary: 'Search public blueprints',
        parameters: [
          inQuery('q'), inQuery('type', { ...string, enum: [...BLUEPRINT_TYPES] }), inQuery('engine'), inQuery('class_tag'),
          inQuery('tag'), inQuery('author'), inQuery('sort', { ...string, enum: ['new', 'views', 'stars', 'score', 'discussed'] }),
          inQuery('page', integer),
        ],
        responses: answers(200, 'results (20 a page), page, has_next'),
      },
      post: {
        summary: 'Create a blueprint (private unless you say otherwise)', security: locked,
        requestBody: body(['title', 'content', 'ue_version'], { expiration: { ...string, enum: Object.keys(EXPIRATIONS) } }),
        responses: answers(201, 'The new blueprint'),
      },
    },
    '/api/v1/blueprints/{slug}': {
      get: {
        summary: 'Read one blueprint with its graph text',
        parameters: [slug, inQuery('version', integer)],
        responses: answers(200, 'The blueprint; content holds the graph text'),
      },
      patch: {
        summary: 'Change a blueprint: only the fields sent', security: locked, parameters: [slug],
        requestBody: body(['base_version'], {
          base_version: { ...integer, description: 'The version you are changing. A newer one gives 409.' },
          base_revision: { ...integer, description: 'Also refuses if the title, tags and the like changed since you read them.' },
          reason: { ...string, maxLength: 200 },
        }),
        responses: answers(200, 'The saved blueprint'),
      },
      delete: { summary: 'Delete your blueprint', security: locked, parameters: [slug], responses: answers(204, 'Deleted') },
    },
    '/api/v1/blueprints/{slug}/versions': {
      get: { summary: 'List the versions', parameters: [slug], responses: answers(200, 'versions, newest first') },
    },
    '/api/v1/blueprints/{slug}/fork': {
      post: { summary: 'Copy a blueprint into your account', security: locked, parameters: [slug], responses: answers(201, 'Your copy') },
    },
    '/api/v1/blueprints/{slug}/star': {
      put: { summary: 'Star', security: locked, parameters: [slug], responses: answers(200, 'starred: true') },
      delete: { summary: 'Remove your star', security: locked, parameters: [slug], responses: answers(200, 'starred: false') },
    },
    '/api/v1/blueprints/{slug}/images': {
      get: {
        summary: 'List the images', parameters: [slug],
        responses: answers(200, 'images, oldest first: id, url, markdown. A private image opens only in a signed-in browser.'),
      },
      post: {
        summary: `Upload an image (${MAX_IMAGES} per blueprint)`, security: locked, parameters: [slug],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: {
            ...string, contentEncoding: 'base64',
            description: `A PNG, JPEG or WebP file up to ${MAX_IMAGE_BYTES / 1_000_000} MB.`,
          } } } } },
        },
        responses: answers(201, 'images, the new one last'),
      },
    },
    '/api/v1/blueprints/{slug}/images/{id}': {
      delete: {
        summary: 'Remove an image', security: locked,
        parameters: [slug, { name: 'id', in: 'path', required: true, schema: integer }],
        responses: answers(204, 'Removed'),
      },
    },
    '/api/v1/me/blueprints': {
      get: { summary: 'List your blueprints', security: locked, responses: answers(200, 'results, up to 500') },
    },
    '/api/v1/me/projects': {
      get: { summary: 'List your projects', security: locked, responses: answers(200, 'projects') },
    },
  },
});
