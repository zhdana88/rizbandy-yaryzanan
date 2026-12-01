import {handleMotmRequest} from '../server/motmHandler';

export default {
  fetch(request: Request): Promise<Response> {
    return handleMotmRequest(request, process.env);
  },
};
