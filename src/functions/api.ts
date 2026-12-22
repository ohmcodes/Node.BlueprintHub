// What the REST API and the MCP server can do. Both call these, so input rules, limits and the
// shape of the answers are the same for each. The rules themselves stay in the other function files.
import type { Config } from '../config.ts';
import type { Db, Row } from '../libs/db.ts';
import { AppError, forbidden, notFound } from '../libs/errors.ts';
import { MAX_IMAGE_BYTES } from '../libs/images.ts';
import { failureLimiter } from '../libs/limiter.ts';
import type { Actor } from './api-keys.ts';
import {
  createBlueprint, deleteBlueprint, forkBlueprint, getBlueprint, getVersion, listVersions, myBlueprints,
  search, SecretsFound, updateBlueprint, VersionConflict, type BlueprintInput,
} from './blueprints.ts';
import { VISIBILITIES } from './constants.ts';
import { addImage, listImages, removeImage } from './extras.ts';
import { star, unstar } from './social.ts';
import { listWorkspaces } from './workspaces.ts';

/** Fields as they arrived from a client, not yet trusted to have any particular type. */
export type Fields = Record<string, unknown>;

const WRITES_PER_10_MIN = 30;
/** Room for the largest image as base64 in a JSON body, whatever the paste limit is set to. */
export const imageBodyLimit = (config: Config) =>
  Math.max(config.maxPasteBytes * 3, Math.ceil(MAX_IMAGE_BYTES * 4 / 3)) + 200_000;

function text(input: Fields, name: string): string | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') throw new AppError(`"${name}" must be text.`);
  return String(value);
}

const lines = (value: string | undefined) => value?.replace(/\r\n/g, '\n');

/** An uploaded file sent as base64, with or without a "data:...;base64," prefix. */
function fileBytes(input: Fields) {
  const value = (text(input, 'data') ?? '').replace(/^data:[^,]*;base64,/, '').replace(/\s/g, '');
  if (!value) throw new AppError('Send "data": the image file as base64.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new AppError('"data" is not valid base64.');
  return Buffer.from(value, 'base64');
}

function tagText(input: Fields) {
  const { tags } = input;
  if (Array.isArray(tags) && tags.every((t) => typeof t === 'string')) return tags.join(',');
  return text(input, 'tags');
}

export function apiService(db: Db, config: Config) {
  // Counted per account, so making more keys buys nothing.
  const writes = failureLimiter(WRITES_PER_10_MIN, 10 * 60_000, 'Too many changes. Try again in a few minutes.');

  function reader(actor: Actor) {
    if (!actor.user) throw new AppError('This needs an API key.', 401);
    return actor.user;
  }

  function writer(actor: Actor) {
    const user = reader(actor);
    if (!actor.canWrite) throw forbidden('This key can only read. Create one that can write.');
    if (config.rateLimit) {
      writes.check(String(user.id));
      writes.fail(String(user.id));
    }
    return user;
  }

  const summary = (bp: Row) => ({
    slug: bp.slug as string,
    url: `${config.baseUrl}/blueprint/${bp.slug}`,
    title: bp.title,
    type: bp.type,
    ue_version: bp.ue_version,
    class_tag: bp.class_tag,
    author: bp.author,
    visibility: VISIBILITIES[bp.effective_rank],
    tags: bp.tags ? String(bp.tags).split(',') : [],
    version: bp.current_version,
    stars: bp.stars,
    score: bp.score,
    comments: bp.comments,
    forks: bp.forks,
    views: bp.views,
    created_at: new Date(bp.created_at).toISOString(),
    updated_at: new Date(bp.updated_at).toISOString(),
  });

  /** One blueprint with its graph text. `version` picks an older text. */
  async function get(actor: Actor, slug: string, version?: unknown) {
    const bp = await getBlueprint(db, slug, actor.user);
    const wanted = version === undefined || version === '' ? bp.current_version : Number(version);
    const stored = Number.isInteger(wanted) ? await getVersion(db, bp.id, wanted) : undefined;
    if (!stored) throw notFound();
    return {
      ...summary(bp),
      description: bp.description,
      video_url: bp.video_url,
      // Send these back when saving, so nobody else's change is overwritten.
      revision: bp.revision,
      can_edit: !!actor.user && actor.canWrite && bp.canEdit,
      ...(bp.isOwner && { project_id: bp.project_id, own_visibility: bp.visibility }),
      content_version: stored.version,
      content: stored.content,
    };
  }

  /** Turns a refusal meant for the web form into one a program can act on. */
  async function explain<T>(run: () => Promise<T>) {
    try {
      return await run();
    } catch (error) {
      if (error instanceof VersionConflict) {
        error.message = `Someone else saved first (the blueprint is at version ${error.currentVersion}). `
          + 'Read it again, then send your change with the new version as base_version.';
      }
      if (!(error instanceof SecretsFound)) throw error;
      throw new AppError(error.message.replace('tick the box', 'send confirm_secrets'), 422);
    }
  }

  async function images(actor: Actor, slug: string) {
    const bp = await getBlueprint(db, slug, actor.user);
    return {
      images: (await listImages(db, bp.id)).map(({ id }) => {
        const path = `/blueprint/${bp.slug}/images/${id}`;
        // `markdown` shows the image inside the description.
        return { id, url: config.baseUrl + path, markdown: `![screenshot](${path})` };
      }),
    };
  }

  return {
    get,
    images,

    async addImage(actor: Actor, slug: string, input: Fields) {
      const user = writer(actor);
      const bp = await getBlueprint(db, slug, user);
      if (user.is_guest) throw new AppError('Create an account to add images.', 403);
      await addImage(db, config, bp, fileBytes(input));
      return images(actor, slug);
    },

    async removeImage(actor: Actor, slug: string, id: unknown) {
      const bp = await getBlueprint(db, slug, writer(actor));
      await removeImage(db, config, bp, Number(id));
    },

    async search(_actor: Actor, input: Fields) {
      const found = await search(db, {
        q: text(input, 'q'), type: text(input, 'type'), engine: text(input, 'engine'), class_tag: text(input, 'class_tag'),
        tag: text(input, 'tag'), author: text(input, 'author'), sort: text(input, 'sort'), page: Number(input.page) || 1,
      });
      return { results: found.rows.map(summary), page: found.page, has_next: found.hasNext };
    },

    async mine(actor: Actor) {
      return { results: (await myBlueprints(db, reader(actor).id)).map(summary) };
    },

    async projects(actor: Actor) {
      const workspaces = await listWorkspaces(db, reader(actor).id);
      return {
        projects: workspaces.flatMap((w) => w.projects.map((p: Row) => ({
          id: p.id, name: p.name, workspace: w.name, visibility: p.visibility,
        }))),
      };
    },

    async versions(actor: Actor, slug: string) {
      const bp = await getBlueprint(db, slug, actor.user);
      return {
        versions: (await listVersions(db, bp.id)).map((v) => ({
          version: v.version, author: v.author, reason: v.reason, created_at: new Date(v.created_at).toISOString(),
        })),
      };
    },

    async create(actor: Actor, input: Fields) {
      const user = writer(actor);
      const slug = await explain(() => createBlueprint(db, user, {
        title: text(input, 'title') ?? '',
        content: lines(text(input, 'content')) ?? '',
        ue_version: text(input, 'ue_version') ?? '',
        class_tag: text(input, 'class_tag') ?? '',
        description: lines(text(input, 'description')) ?? '',
        // Publishing is a choice: a program that says nothing posts privately.
        visibility: text(input, 'visibility') ?? 'private',
        project_id: Number(input.project_id) || undefined,
        tags: tagText(input) ?? '',
        expiration: text(input, 'expiration'),
        video_url: text(input, 'video_url')?.trim() ?? '',
        confirm_secrets: input.confirm_secrets === true,
      }, config.maxPasteBytes));
      return get(actor, slug);
    },

    /** Only the fields sent are changed. `base_version` is the version the caller worked from. */
    async update(actor: Actor, slug: string, input: Fields) {
      const user = writer(actor);
      const bp = await getBlueprint(db, slug, user);
      if (!bp.canEdit) throw forbidden();
      if (!Number(input.base_version)) throw new AppError('Send "base_version": the version you are changing.');
      const current = (await getVersion(db, bp.id, bp.current_version))!;
      const next: BlueprintInput = {
        title: text(input, 'title') ?? bp.title,
        content: lines(text(input, 'content')) ?? current.content,
        ue_version: text(input, 'ue_version') ?? bp.ue_version,
        class_tag: text(input, 'class_tag') ?? bp.class_tag,
        description: lines(text(input, 'description')) ?? bp.description,
        visibility: text(input, 'visibility') ?? bp.visibility,
        project_id: Number(input.project_id) || bp.project_id,
        tags: tagText(input) ?? bp.tags ?? '',
        video_url: text(input, 'video_url')?.trim() ?? bp.video_url,
        replicated: bp.replicated,
        reason: text(input, 'reason') ?? 'Edited through the API',
        confirm_secrets: input.confirm_secrets === true,
        // Fields left out were read just now, so a save in between must not be undone by them.
        base_revision: Number(input.base_revision) || bp.revision,
      };
      await explain(() => updateBlueprint(db, user, slug, Number(input.base_version), next, config.maxPasteBytes));
      return get(actor, slug);
    },

    async remove(actor: Actor, slug: string) {
      await deleteBlueprint(db, writer(actor), slug);
    },

    async fork(actor: Actor, slug: string) {
      return get(actor, await forkBlueprint(db, writer(actor), slug));
    },

    async star(actor: Actor, slug: string, on: boolean) {
      const user = writer(actor);
      const bp = await getBlueprint(db, slug, user);
      if (on) await star(db, user, bp);
      else await unstar(db, user, bp.id);
      return { starred: on };
    },
  };
}

export type ApiService = ReturnType<typeof apiService>;
