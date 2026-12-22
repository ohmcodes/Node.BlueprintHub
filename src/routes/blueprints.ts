import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  countCopy, countView, deleteBlueprint, forkSource, getBlueprint, getVersion, listVersions, report,
  updateBlueprint, VersionConflict, type BlueprintInput,
} from '../functions/blueprints.ts';
import { listWorkspaces } from '../functions/workspaces.ts';
import { nodeLinks, setDefault, setNodeLink, setReplication } from '../functions/nodes.ts';
import { myCollections } from '../functions/collections.ts';
import { createWithImages, listCollaborators, listImages, related } from '../functions/extras.ts';
import { neededEngine, summarize } from '../functions/graph.ts';
import { listCategories, listComments, isFavorite, starOf, voteOf } from '../functions/social.ts';
import { AppError, forbidden, notFound } from '../libs/errors.ts';
import { MAX_IMAGE_BYTES, MAX_IMAGES } from '../libs/images.ts';
import { renderMarkdown } from '../libs/markdown.ts';
import { body, checkCsrf, param, query, requireUser, tight, type Body, type Ctx } from '../libs/web.ts';

const toInput = (b: Body): BlueprintInput => ({
  title: b.title ?? '',
  // Browsers send CRLF from textareas; keep one form so versions compare cleanly.
  content: (b.content ?? '').replace(/\r\n/g, '\n'),
  ue_version: b.ue_version ?? '',
  class_tag: b.class_tag ?? '',
  description: (b.description ?? '').replace(/\r\n/g, '\n'),
  visibility: b.visibility ?? 'public',
  project_id: Number(b.project_id) || undefined,
  tags: b.tags ?? '',
  expiration: b.expiration,
  confirm_secrets: b.confirm_secrets === '1',
  reason: b.reason,
  video_url: (b.video_url ?? '').trim(),
  base_revision: Number(b.base_revision) || undefined,
  replicated: b.replicated ?? '',
});

export default function blueprintRoutes(app: FastifyInstance, { db, config }: Ctx) {
  async function editor(req: FastifyRequest, reply: FastifyReply, data: Record<string, unknown>, status = 200) {
    return reply.page('pages/editor', {
      workspaces: req.user ? await listWorkspaces(db, req.user.id) : [],
      maxImages: MAX_IMAGES, maxImageBytes: MAX_IMAGE_BYTES,
      ...data,
    }, status);
  }

  /** The create form arrives as multipart when it can carry screenshots. */
  async function createForm(req: FastifyRequest) {
    if (!req.isMultipart()) return { form: body(req), images: [] as Buffer[] };
    const form: Body = {};
    const images: Buffer[] = [];
    // An oversized file is cut off one byte past the limit, so createWithImages refuses it with the form kept.
    // A variable, because the plugin's types leave out throwFileSizeLimit.
    const options = {
      throwFileSizeLimit: false,
      limits: { fileSize: MAX_IMAGE_BYTES + 1, files: MAX_IMAGES * 2, fields: 30, fieldSize: config.maxPasteBytes * 3 },
    };
    for await (const part of req.parts(options)) {
      if (part.type === 'field') form[part.fieldname] = String(part.value);
      else {
        const data = await part.toBuffer();
        // A file box left empty still sends a nameless, empty part.
        if (part.filename || data.length) images.push(data);
      }
    }
    checkCsrf(req, form._csrf);
    return { form, images };
  }

  app.get('/create', (req, reply) => editor(req, reply, {
    title: 'New blueprint', mode: 'create', values: { visibility: 'public', ue_version: '5.9', project_id: query(req).project },
  }));

  app.post('/create', { config: { multipart: true, rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const user = requireUser(req);
    const { form, images } = await createForm(req);
    try {
      return reply.redirect(`/blueprint/${await createWithImages(db, config, user, toInput(form), images)}`, 303);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return editor(req, reply, {
        title: 'New blueprint', mode: 'create', values: form, error: error.message,
        askSecrets: error.status === 422, lostImages: images.length > 0,
      }, error.status);
    }
  });

  app.get('/blueprint/:slug', async (req, reply) => {
    const bp = await getBlueprint(db, param(req, 'slug'), req.user);
    const wanted = Number(query(req).v) || bp.current_version;
    const version = await getVersion(db, bp.id, wanted);
    if (!version) throw notFound();
    if (!bp.isOwner) await countView(db, bp.id);
    const user = req.user;
    const listed = bp.effective_rank < 2 && !bp.hidden_at && !bp.author_banned;
    return reply.page('pages/blueprint', {
      title: bp.title, bp, version, forkedFrom: await forkSource(db, bp, user),
      versions: await listVersions(db, bp.id),
      description: renderMarkdown(bp.description),
      reported: query(req).reported === '1',
      summary: summarize(version.content),
      nodeLinks: await nodeLinks(db, bp, user),
      engine: neededEngine(version.content, bp.ue_version),
      collaborators: await listCollaborators(db, bp.id),
      images: await listImages(db, bp.id),
      links: await related(db, bp, user),
      comments: (await listComments(db, bp.id)).map((c) => ({ ...c, html: renderMarkdown(c.body) })),
      starred: user ? await starOf(db, user.id, bp.id) : undefined,
      favorite: user ? await isFavorite(db, user.id, bp.id) : false,
      vote: user ? await voteOf(db, user.id, bp.id) : 0,
      categories: user ? await listCategories(db, user.id) : [],
      collections: user && !user.is_guest ? await myCollections(db, user.id) : [],
      // Link preview cards, for blueprints a signed-out visitor can open.
      og: listed ? {
        title: bp.title,
        description: `UE ${bp.ue_version} ${bp.type} by ${bp.author}. ${bp.description}`.replace(/[#*`>\s]+/g, ' ').trim().slice(0, 200),
        image: `${config.baseUrl}/blueprint/${bp.slug}/thumb.png?v=${bp.current_version}`,
        url: `${config.baseUrl}/blueprint/${bp.slug}`,
      } : undefined,
    });
  });

  // Sent by the copy buttons. An embed has no cookies, so it posts without a token and as a signed-out visitor.
  for (const path of ['/blueprint/:slug/copy', '/embed/:slug/copy']) {
    app.post(path, tight(30, '1 minute'), async (req, reply) => {
      const bp = await getBlueprint(db, param(req, 'slug'), req.user);
      return reply.send({ copies: await countCopy(db, bp, req.ip) });
    });
  }

  app.get('/blueprint/:slug/edit', async (req, reply) => {
    const user = requireUser(req);
    const bp = await getBlueprint(db, param(req, 'slug'), user);
    if (!bp.canEdit) throw forbidden();
    const version = await getVersion(db, bp.id, bp.current_version);
    return editor(req, reply, {
      title: `Edit ${bp.title}`, mode: 'edit', slug: bp.slug, shared: !bp.isOwner,
      images: await listImages(db, bp.id),
      values: {
        ...bp, content: version!.content, tags: bp.tags ?? '',
        base_version: bp.current_version, base_revision: bp.revision,
      },
    });
  });

  app.post('/blueprint/:slug/edit', tight(20, '10 minutes'), async (req, reply) => {
    const user = requireUser(req);
    const slug = param(req, 'slug');
    const values = body(req);
    try {
      await updateBlueprint(db, user, slug, Number(values.base_version), toInput(values), config.maxPasteBytes);
      return reply.redirect(`/blueprint/${slug}`, 303);
    } catch (error) {
      if (!(error instanceof AppError) || error.status === 404 || error.status === 403) throw error;
      // After a conflict the next save is based on what is there now, once the user has seen the notice.
      const stale = error instanceof VersionConflict ? error : undefined;
      return editor(req, reply, {
        title: 'Edit blueprint', mode: 'edit', slug, error: error.message, askSecrets: error.status === 422,
        images: await listImages(db, (await getBlueprint(db, slug, user)).id),
        shared: !(await getBlueprint(db, slug, user)).isOwner, conflict: stale?.currentVersion,
        values: {
          ...values, base_version: stale?.currentVersion ?? values.base_version,
          base_revision: stale?.currentRevision ?? values.base_revision,
        },
      }, error.status);
    }
  });

  // One node's setting, saved from the popup on the graph.
  app.post('/blueprint/:slug/node', async (req, reply) => {
    const user = requireUser(req);
    const slug = param(req, 'slug');
    const form = body(req);
    if (form.variable !== undefined && form.value !== undefined) await setDefault(db, user, slug, form.variable, form.value);
    else if (form.variable !== undefined) await setReplication(db, user, slug, form.variable, form.mode ?? '', form.target);
    else await setNodeLink(db, user, slug, form.key ?? '', form.target ?? '');
    return reply.redirect(`/blueprint/${slug}#graph`, 303);
  });

  // The graph editor saves only the text; everything else about the blueprint stays as it is.
  app.post('/blueprint/:slug/graph', tight(30, '10 minutes'), async (req, reply) => {
    try {
      const user = requireUser(req);
      const slug = param(req, 'slug');
      const bp = await getBlueprint(db, slug, user);
      const form = body(req);
      await updateBlueprint(db, user, slug, Number(form.base_version), {
        title: bp.title, content: (form.content ?? '').replace(/\r\n/g, '\n'), ue_version: bp.ue_version,
        class_tag: bp.class_tag, description: bp.description, visibility: bp.visibility, project_id: bp.project_id,
        tags: bp.tags ?? '', video_url: bp.video_url, replicated: bp.replicated, reason: 'Edited in the graph editor',
      }, config.maxPasteBytes);
      return reply.send({ saved: true });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const message = error.status === 422 ? 'It looks like it holds secrets. Save it from the Edit page.' : error.message;
      return reply.code(error.status).send({ error: message });
    }
  });

  app.post('/blueprint/:slug/delete', async (req, reply) => {
    await deleteBlueprint(db, requireUser(req), param(req, 'slug'));
    return reply.redirect('/portal', 303);
  });

  app.post('/blueprint/:slug/report', tight(5, '10 minutes'), async (req, reply) => {
    const bp = await getBlueprint(db, param(req, 'slug'), req.user);
    await report(db, bp.id, req.user?.id ?? null, body(req).reason ?? '');
    return reply.redirect(`/blueprint/${bp.slug}?reported=1`, 303);
  });
}
