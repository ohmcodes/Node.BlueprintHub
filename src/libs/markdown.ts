import MarkdownIt from 'markdown-it';

// html:false escapes raw tags; markdown-it's default link validation blocks javascript: URLs.
const md = new MarkdownIt({ html: false, linkify: true });
md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
  tokens[i].attrSet('rel', 'nofollow ugc noopener');
  return self.renderToken(tokens, i, options);
};

// Only this site's own images load inline: an outside image would tell its host the IP of every reader.
const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, i, options, env, self) => {
  const src = String(tokens[i].attrGet('src') ?? '');
  if (/^\/(?![/\\])/.test(src)) return defaultImage(tokens, i, options, env, self);
  const label = md.utils.escapeHtml(self.renderInlineAsText(tokens[i].children ?? [], options, env) || src);
  return `<a href="${md.utils.escapeHtml(src)}" rel="nofollow ugc noopener">${label}</a>`;
};

export const renderMarkdown = (source: string) => md.render(source || '');
