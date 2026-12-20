import { Keycard } from '@snapshot-labs/keycard';
import { APP_NAME } from '../constants';
import { rpcError } from '../utils';

const keycard = new Keycard({
  app: APP_NAME,
  secret: process.env.KEYCARD_SECRET || '',
  URL: process.env.KEYCARD_URL || 'https://keycard.snapshot.org'
});
// Our `public` key in Keycard: requests without a key are counted under it
const PUBLIC_API_KEY = process.env.PUBLIC_API_KEY ?? '';

const checkKeycard = async (req, res, next) => {
  const { id = null } = req.body;
  const apiKey = req.headers['x-api-key'] || req.query.apiKey;
  // Count only: the per-IP rate limit still applies to them
  if (!apiKey) keycard.logReq(PUBLIC_API_KEY);
  if (apiKey && keycard.configured) {
    const keycardData = keycard.logReq(apiKey);
    if (!keycardData.valid) return rpcError(res, 400, 'invalid api key', id);

    res.locals.keycardData = keycardData;
    res.set('X-Api-Key-Limit', keycardData.limit);
    res.set('X-Api-Key-Remaining', keycardData.remaining);
    res.set('X-Api-Key-Reset', keycardData.reset);
  }
  return next();
};

export { keycard, checkKeycard };
