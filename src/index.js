import '~/styles/Global.scss';
import onceInit from '~/hooks/OnceInit.js';
import onceSetup from '~/hooks/OnceSetup.js';
import onceReady from '~/hooks/OnceReady.js';

Hooks.once('init', onceInit);
Hooks.once('setup', onceSetup);
Hooks.once('ready', onceReady);
