// Used by source-level tests. The shipping build embeds the packed strings.
import messages from './messages.json' with { type: 'json' };
import { pack } from './pack.js';

export default pack(messages);
