import {handleMotmRequest} from '../../server/motmHandler';

interface PagesContext {
  request: Request;
  env: Record<string, string | undefined>;
}

export function onRequest({request, env}: PagesContext): Promise<Response> {
  return handleMotmRequest(request, env);
}
