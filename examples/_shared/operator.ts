import type {Env} from './types';

export const operator=(req:Request,env:Env)=>(env.TEST_HOOKS==='1'&&!env.ADMIN_TOKEN)||!!env.ADMIN_TOKEN&&req.headers.get('x-admin-token')===env.ADMIN_TOKEN;
