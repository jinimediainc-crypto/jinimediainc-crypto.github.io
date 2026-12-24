import { go, refresh } from '../../core/router.js';

export const reopen = (sec) => { const h = `settings?open=${sec}`; if (location.hash === `#/${h}`) refresh(); else go(h, { replace: true }); };
