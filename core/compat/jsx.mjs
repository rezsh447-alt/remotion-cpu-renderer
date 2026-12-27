/** JSX runtime for bundled programs: plain elements without React's development checks, which cost a third of a frame. */
const TYPE = Symbol.for('react.transitional.element');
export const Fragment = Symbol.for('react.fragment');
export const jsx = (type, props, key) => ({$$typeof: TYPE, type, key: key === undefined ? null : String(key), props, _store: {}});
export {jsx as jsxs, jsx as jsxDEV};
