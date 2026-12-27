/** The stand-in for @remotion/cli/config while a remotion.config file is read: it notes what is set. */
export const settings = {};
const GROUPS = ['Bundling', 'Log', 'Output', 'Preview', 'Puppeteer', 'Rendering', 'default', 'Config'];
export const Config = new Proxy({}, {get: (_, name) => (GROUPS.includes(name) ? Config : typeof name === 'string' ? (v) => void (settings[name] = v) : undefined)});
export default {Config};
