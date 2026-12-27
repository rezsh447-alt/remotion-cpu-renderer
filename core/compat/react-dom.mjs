/** The little of react-dom that a film uses while it is drawn. */
import {createPortal} from '../react.mjs';
import {browser_} from './remotion.mjs';

const lacks = (name) => () => browser_(name), nothing = () => {};
export {createPortal};
export const flushSync = (f) => f?.(), unstable_batchedUpdates = (f, a) => f(a), version = '19.0.0';
export const createRoot = lacks('createRoot()'), hydrateRoot = lacks('hydrateRoot()'), render = lacks('ReactDOM.render()'), findDOMNode = lacks('findDOMNode()'), renderToStaticMarkup = lacks('renderToStaticMarkup()'), renderToString = lacks('renderToString()');
export const preload = nothing, preconnect = nothing, prefetchDNS = nothing, preinit = nothing, preloadModule = nothing, preinitModule = nothing;
export default {createPortal, flushSync, unstable_batchedUpdates, version, createRoot, hydrateRoot, render, findDOMNode, renderToStaticMarkup, renderToString, preload, preconnect, prefetchDNS, preinit, preloadModule, preinitModule};
