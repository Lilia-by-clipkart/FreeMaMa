import { getStore } from '@netlify/blobs';
export const db = () => getStore({ name: 'none-data', consistency: 'strong' });
export const get = k => db().get(k, { type: 'json' });
export const keys = async prefix => (await db().list({ prefix })).blobs.map(b => b.key);
