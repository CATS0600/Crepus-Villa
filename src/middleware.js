import { defineMiddleware } from 'astro:middleware';
import { shouldUseChinese } from './lib/geo.js';

export const onRequest = defineMiddleware((context, next) => {
  // 在 Cloudflare 环境中，将 env 绑定到中间件上下文
  if (context.locals.runtime) {
    context.locals.runtime.env = context.locals.runtime.env || {};
  }

  const { request, url, cookies, locals } = context;
  const method = request.method.toUpperCase();

  // Only geo-redirect on top-level GET/HEAD requests to '/'
  if ((method === 'GET' || method === 'HEAD') && url.pathname === '/') {
    if (shouldUseChinese(request, cookies, locals)) {
      return context.redirect(`/zh${url.search}`, 302);
    }
  }

  return next();
});
