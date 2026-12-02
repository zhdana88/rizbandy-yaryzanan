import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {handleMotmRequest} from './server/motmHandler';
import {defineConfig, loadEnv, type Plugin} from 'vite';

function localMotmApiPlugin(env: Record<string, string>): Plugin {
  const serverEnv = {...env, ...process.env};

  return {
    name: 'rizbandy-local-motm-api',
    configureServer(server) {
      server.middlewares.use((request, nodeResponse, next) => {
        const method = request.method ?? 'GET';
        const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
        if (url.pathname !== '/api/motm') return next();

        void (async () => {
          if (method !== 'GET' && method !== 'POST') {
            nodeResponse.statusCode = 405;
            nodeResponse.setHeader('Content-Type', 'application/json; charset=utf-8');
            nodeResponse.end(JSON.stringify({error: 'method_not_allowed'}));
            return;
          }

          const headers = new Headers();
          for (const name of ['accept', 'authorization', 'content-type']) {
            const value = request.headers[name];
            if (typeof value === 'string') headers.set(name, value);
          }

          let body: string | undefined;
          if (method === 'POST') {
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of request) {
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              size += buffer.byteLength;
              if (size > 8_192) {
                nodeResponse.statusCode = 413;
                nodeResponse.setHeader('Content-Type', 'application/json; charset=utf-8');
                nodeResponse.end(JSON.stringify({error: 'request_too_large'}));
                return;
              }
              chunks.push(buffer);
            }
            body = Buffer.concat(chunks).toString('utf8');
          }

          const webRequest = new Request(url, {
            method,
            headers,
            ...(body === undefined ? {} : {body}),
          });
          const webResponse = await handleMotmRequest(webRequest, serverEnv);
          nodeResponse.statusCode = webResponse.status;
          webResponse.headers.forEach((value, name) => nodeResponse.setHeader(name, value));
          nodeResponse.end(Buffer.from(await webResponse.arrayBuffer()));
        })().catch((error: unknown) => {
          console.error('[Local MOTM API] Request failed.', error);
          if (nodeResponse.headersSent) return;
          nodeResponse.statusCode = 500;
          nodeResponse.setHeader('Content-Type', 'application/json; charset=utf-8');
          nodeResponse.end(JSON.stringify({
            error: 'dev_api_error',
            detail: error instanceof Error ? error.message : String(error),
          }));
        });
      });
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  const disableHmr = process.env.DISABLE_HMR ?? env.DISABLE_HMR;

  return {
    plugins: [react(), tailwindcss(), localMotmApiPlugin(env)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: disableHmr !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: disableHmr === 'true' ? null : {},
    },
  };
});
